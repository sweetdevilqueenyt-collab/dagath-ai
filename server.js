// Dagath AI — standalone server.
//
// On ai.dagath.cc this same code runs inside the Dagath bot's web server. This file lets anyone run it on
// its own: `npm install && npm start`, then open http://localhost:3000. See README.md.

require('dotenv').config();
const http = require('http');
const fs = require('fs');
const path = require('path');

if (!process.env.AI_URL) process.env.AI_URL = `http://localhost:${process.env.PORT || 3000}`;
const aiSite = require('./src/dashboard/aiSite');
const plans = require('./src/ai/plans');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MAX_BODY = 256 * 1024;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon' };

const CSP = [
  "default-src 'self'", "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https://cdn.discordapp.com", "connect-src 'self'",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

const json = (res, status, body, headers = {}) => {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), 'cache-control': 'no-store', ...headers });
  res.end(payload);
};

function serveStatic(res, name) {
  const file = path.resolve(PUBLIC, '.' + path.posix.normalize('/' + name));
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { error: 'not found' });
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': file.endsWith('.html') ? 'no-store' : 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// Tiny in-memory rate limiter: name+who -> hits in the window.
const hits = new Map();
function limiter(req, res) {
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
  return (name, max, windowMs, who = ip) => {
    const k = `${name}:${who}`; const now = Date.now();
    const h = hits.get(k);
    if (!h || now - h.t > windowMs) { hits.set(k, { t: now, n: 1 }); return false; }
    if (++h.n > max) { json(res, 429, { error: 'too many requests — slow down and try again shortly' }, { 'retry-after': String(Math.ceil((windowMs - (now - h.t)) / 1000)) }); return true; }
    return false;
  };
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (now - h.t > 3_600_000) hits.delete(k); }, 600_000).unref();

const server = http.createServer(async (req, res) => {
  res.setHeader('content-security-policy', CSP);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
  try {
    const url = new URL(req.url, process.env.AI_URL);
    const route = url.pathname.replace(/\/+$/, '') || '/';
    const readObject = async () => { try { const j = JSON.parse(await readBody(req)); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } };
    const handled = await aiSite.handle({ req, res, url, route, client: null, limit: limiter(req, res), readObject, readBody, json, serveStatic });
    if (!handled && !res.headersSent) serveStatic(res, route);
  } catch (err) {
    console.error('[ai] request failed:', err.message);
    if (!res.headersSent) json(res, 500, { error: 'internal error' });
  }
});
server.headersTimeout = 15_000;

const missing = ['CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DASHBOARD_SECRET'].filter((k) => !process.env[k]);
if (missing.length) console.warn(`[ai] Missing ${missing.join(', ')} in .env — Discord login won't work until you add them (see .env.example).`);
server.listen(PORT, () => {
  console.log(`[ai] Dagath AI running on ${process.env.AI_URL} — ${plans.available().length} model(s) ready`);
  console.log(`[ai] Discord OAuth2 redirect to add: ${process.env.AI_URL}/callback`);
});
