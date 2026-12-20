// src/dashboard/aiSite.js — ai.dagath.cc, Dagath AI.
//
// Served by the same web server as dagath.cc (like shop.dagath.cc and vc.dagath.cc), picked by the Host
// header. Fully separate site: its own pages, its own login cookie, not linked into dagath.cc's nav.
//
//   GET  /                         landing page
//   GET  /chat                     the chat app (signed in)
//   GET  /login /callback /logout  Discord sign-in (identify only)
//   GET  /api/ai/config            plans, models, providers (public)
//   GET  /api/ai/me                you: plan, today's usage, chats, projects, saved provider keys
//   GET  /api/ai/chats/<id>        one chat with its messages
//   POST /api/ai/chats/<id>        { title?, projectId?, mode?, model? }
//   POST /api/ai/chats/<id>/delete
//   POST /api/ai/chat              { chatId?, message, model, mode, attachments?, regenerate? } → event stream
//   POST /api/ai/projects          { name }         POST /api/ai/projects/<id>/delete
//   POST /api/ai/redeem            { key }          DM-AI-PLUS-… / DM-AI-PRO-…
//   POST /api/ai/byok              { provider, key, model }     POST /api/ai/byok/delete { provider }
//   GET  /api/ai/studio            Studio info + your gallery   POST /api/ai/studio  { mode: text|ai, kind, … }
//   GET  /api/ai/images/<id>.png   one of your pictures         POST /api/ai/images/<id>/delete
//   POST /api/ai/erase             delete everything Dagath AI holds about you
//   POST /store/<sellapp|sellauth>/ai-<plus|pro>   store delivery (signed), see AI-SETUP.md
//
// Discord Developer Portal → OAuth2 → Redirects must list  https://ai.dagath.cc/callback

const crypto = require('crypto');
const config = require('./config');
const sessions = require('./sessions');
const oauth = require('./oauth');
const plans = require('../ai/plans');
const store = require('../ai/store');
const access = require('../ai/access');
const providers = require('../ai/providers');
const helper = require('../ai/helper');
const images = require('../ai/images');

const AI_URL = (process.env.AI_URL || 'https://ai.dagath.cc').replace(/\/$/, '');
const AI_HOST = new URL(AI_URL).hostname.toLowerCase();
const REDIRECT = `${AI_URL}/callback`;
const SITE = (process.env.DASHBOARD_URL || 'https://dagath.cc').replace(/\/$/, '');
const SHOP = (process.env.SHOP_URL || 'https://shop.dagath.cc').replace(/\/$/, '');
const ID = /^[a-f0-9]{16}$/;

const CONTEXT_MESSAGES = 24;      // how many earlier messages the model sees
const CONTEXT_CHARS = { free: 10_000, plus: 24_000, pro: 48_000 }; // …and at most this much text (free model tiers have small per-minute limits)
const MAX_MESSAGE = 16_000;       // one typed message
const MAX_FILE = 60_000;          // one attached text file (3 fit under the server's 256 KB body limit)
const MAX_FILES = 3;

const inflight = new Set();       // one answer at a time per person

const isAiHost = (req) => String(req.headers.host || '').toLowerCase().split(':')[0] === AI_HOST;
const cookie = (name, value, maxAge) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${maxAge}`;

function storeLinks() {
  let base = null;
  try { base = require('../store/links').storeUrl(); } catch { /* no store set */ }
  return {
    plus: process.env.AI_PLUS_URL || (base ? `${base}/product/dagath-ai-plus` : null),
    pro: process.env.AI_PRO_URL || (base ? `${base}/product/dagath-ai-pro` : null),
    shop: SHOP,
  };
}

function publicConfig() {
  return {
    plans: Object.values(plans.PLANS).map((p) => ({ id: p.id, name: p.name, daily: p.daily, files: p.files, projects: p.projects })),
    models: plans.available().map((m) => ({ id: m.id, label: m.label, plan: m.plan, note: m.note, provider: plans.PROVIDERS[m.provider].name })),
    providers: Object.entries(plans.PROVIDERS).map(([id, p]) => ({ id, name: p.name, keyUrl: p.keyUrl })),
    store: storeLinks(),
    prices: { plus: process.env.AI_PLUS_PRICE || '$5', pro: process.env.AI_PRO_PRICE || '$12' },
    site: SITE,
    github: process.env.AI_GITHUB_URL || null,
    support: (() => { try { return require('../config').supportInvite || null; } catch { return null; } })(),
  };
}

function looks(userId) {
  try { return require('../shop/wallet').looksOf(userId); } catch { return { theme: null, name: null }; }
}

function meView(session) {
  const st = access.status(session.id);
  return {
    user: { id: session.id, name: session.name, avatar: session.avatar || null },
    status: st,
    looks: looks(session.id),
    byok: store.byokList(session.id),
    projects: st.projects ? store.listProjects(session.id) : [],
    chats: store.listChats(session.id),
    defaultModel: plans.defaultModel(st.plan)?.id || (store.byokList(session.id)[0] ? `byok:${store.byokList(session.id)[0].provider}` : null),
  };
}

/* ------------------------------------------------------------- the chat stream */

function contentOf(m) {
  if (!m.files?.length) return m.content;
  const files = m.files.map((f) => `\n\n<file name="${f.name.replace(/"/g, '')}">\n${f.text}\n</file>`).join('');
  return `${m.content}${files}`;
}

function contextFor(chat, systemPrompt, maxChars = 24_000) {
  const out = [];
  let chars = 0;
  for (let i = chat.messages.length - 1; i >= 0 && out.length < CONTEXT_MESSAGES; i--) {
    const m = chat.messages[i];
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const c = contentOf(m);
    if (chars + c.length > maxChars && out.length) break;
    chars += c.length;
    out.unshift({ role: m.role, content: c });
  }
  return [{ role: 'system', content: systemPrompt }, ...out];
}

function cleanFiles(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_FILES).map((f) => ({
    name: String(f?.name || 'file.txt').replace(/[^\w.\- ]/g, '_').slice(0, 80),
    text: String(f?.text || '').slice(0, MAX_FILE),
  })).filter((f) => f.text.trim());
}

async function chatStream({ req, res, session, body, client, json }) {
  const st = access.status(session.id);
  const modelRef = String(body.model || '');
  let run; // { provider, key, model, label, counts }

  if (modelRef.startsWith('byok:')) {
    const provider = modelRef.slice(5);
    const saved = store.byokList(session.id).find((b) => b.provider === provider);
    const key = saved && store.byokKey(session.id, provider);
    if (!key) return json(res, 400, { error: 'Add your API key for that provider first (Keys page).' });
    run = { provider, key, model: saved.model, label: `${saved.model} · your key`, counts: false };
  } else {
    const m = plans.model(modelRef);
    if (!m) return json(res, 400, { error: 'That model isn’t available. Pick another one.' });
    if (!plans.allows(st.plan, m)) return json(res, 403, { error: `${m.label} needs ${plans.planOf(m.plan).name}. Upgrade on the Plans page.`, upgrade: true });
    if (st.left <= 0) return json(res, 429, { error: `You’ve used all ${st.daily} messages for today on ${st.name}. They reset at midnight UTC — or upgrade, or add your own key for no limit.`, upgrade: true, limit: true });
    run = { provider: m.provider, key: process.env[plans.PROVIDERS[m.provider].env], model: m.model, label: m.label, counts: true, id: m.id };
  }

  const files = cleanFiles(body.attachments);
  if (files.length && !st.files) return json(res, 403, { error: 'Attaching files needs Plus or Pro.', upgrade: true });

  const regenerate = body.regenerate === true;
  const text = String(body.message || '').trim().slice(0, MAX_MESSAGE);
  if (!regenerate && !text && !files.length) return json(res, 400, { error: 'Type a message first.' });

  let chat = body.chatId && ID.test(String(body.chatId)) ? store.getChat(session.id, body.chatId) : null;
  if (body.chatId && !chat) return json(res, 404, { error: 'That chat was deleted.' });
  if (regenerate) {
    if (!chat) return json(res, 400, { error: 'Nothing to redo.' });
    store.popAssistant(session.id, chat.id);
    if (!chat.messages.length || chat.messages[chat.messages.length - 1].role !== 'user') return json(res, 400, { error: 'Nothing to redo.' });
  } else {
    if (!chat) {
      const projectId = st.projects && body.projectId && ID.test(String(body.projectId)) ? body.projectId : null;
      chat = store.createChat(session.id, { title: (text || files[0]?.name || 'New chat').replace(/[*_`#>~]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'New chat', mode: body.mode, modelId: modelRef, projectId });
    }
    store.addMessage(session.id, chat.id, 'user', text, files.length ? { files } : {});
  }
  store.updateChat(session.id, chat.id, { mode: body.mode, model: modelRef });

  if (inflight.has(session.id)) return json(res, 409, { error: 'Dagath AI is still answering your last message.' });
  inflight.add(session.id);
  if (run.counts) store.countMessage(session.id);

  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no', connection: 'keep-alive' });
  const send = (event, data) => { try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* gone */ } };
  send('meta', { chatId: chat.id, title: chat.title, model: run.label });

  const ac = new AbortController();
  let closed = false;
  res.on('close', () => { closed = true; ac.abort(); });
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* gone */ } }, 15_000);

  const current = store.getChat(session.id, chat.id);
  const recent = current.messages.filter((m) => m.role === 'user').slice(-2).map((m) => m.content).join(' ');
  const prompt = chat.mode === 'general' ? helper.generalPrompt() : helper.helperPrompt(client, recent);
  let got = '';
  try {
    const r = await providers.stream({
      provider: run.provider, key: run.key, model: run.model, maxTokens: st.maxOut,
      messages: contextFor(current, prompt, run.counts ? (CONTEXT_CHARS[st.plan] || CONTEXT_CHARS.free) : CONTEXT_CHARS.pro),
      signal: AbortSignal.any ? AbortSignal.any([ac.signal, AbortSignal.timeout(180_000)]) : ac.signal,
      onDelta: (d) => { got += d; send('delta', { d }); },
    });
    if (!r.text.trim()) throw Object.assign(new Error('empty'), { friendly: 'The model sent back an empty answer. Try again or pick another model.' });
    store.addMessage(session.id, chat.id, 'assistant', r.text, { model: run.label });
    send('done', { status: access.status(session.id), cut: r.finish === 'length' });
  } catch (err) {
    if (got.trim()) store.addMessage(session.id, chat.id, 'assistant', got + (closed ? '' : '\n\n_(answer cut off)_'), { model: run.label, partial: true });
    else if (run.counts) { const u = store.usage(session.id); u.count = Math.max(0, u.count - 1); store.users.save(); } // no answer, no charge
    if (!closed) {
      if (err.name !== 'AbortError') console.warn(`[ai] ${run.provider}/${run.model} failed: ${err.message}`);
      send('fail', { error: err.friendly || 'Something went wrong. Try again.', status: access.status(session.id) });
    }
  } finally {
    clearInterval(ping);
    inflight.delete(session.id);
    try { res.end(); } catch { /* gone */ }
  }
  return true;
}

/* ------------------------------------------------------------- store delivery */

const aiOrders = new (require('../database/jsonStore'))('aiStoreOrders.json', {});

async function storeDelivery({ req, res, provider, plan, readBody, limit, json }) {
  const d = require('../store/delivery');
  if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
  if (limit('store', 120, 60_000)) return;
  if (!d.secretOf(provider)) return json(res, 503, { error: `${d.PROVIDERS[provider].label} delivery is not set up` });
  let raw;
  try { raw = await readBody(req); } catch { return json(res, 413, { error: 'body too large' }); }
  const v = d.verify(provider, Buffer.from(raw, 'utf8'), req.headers);
  if (!v.ok) return json(res, v.status || 401, { error: 'unauthorized' });
  const text = (t) => { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end(t); };
  if (v.test) return text('Test OK — your Dagath AI key delivery is connected. (No key was made.)');

  const body = d.parseBody(raw);
  const id = d.orderIdOf(body);
  const ref = `${provider}:${plan}:${id || `req:${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16)}`}`;
  let keys = aiOrders.data[ref]?.keys;
  if (!keys) {
    keys = store.mintKeys({ plan, days: 30, amount: d.quantityOf(body), by: `store:${provider}:${id || 'unknown'}` }).map((k) => k.key);
    aiOrders.data[ref] = { provider, plan, orderId: id, keys, at: new Date().toISOString() };
    aiOrders.save();
    console.log(`[ai] ${d.PROVIDERS[provider].label}: delivered ${keys.length} Dagath AI ${plan} key(s) for order ${id || '(no id)'}`);
  }
  const name = plans.planOf(plan).name;
  return text([
    `Thank you for buying Dagath AI ${name} — 30 days!`, '',
    keys.length === 1 ? 'Your key:' : `Your ${keys.length} keys:`, '', ...keys, '',
    'How to use it:',
    `1. Open ${AI_URL} and log in with Discord.`,
    '2. Go to Plans → Redeem a key, and paste it.',
    'Your 30 days start the moment you redeem it. Keep the key private.',
  ].join('\n'));
}

/* ------------------------------------------------------------- Studio (pictures) */

function studioInfo(session) {
  const st = access.status(session.id);
  const own = store.byokList(session.id).filter((b) => b.provider === 'together' || b.provider === 'openai').map((b) => b.provider);
  return {
    kinds: Object.entries(images.KINDS).map(([id, k]) => ({ id, label: k.label, w: k.w, h: k.h })),
    styles: Object.keys(images.STYLES),
    fonts: images.fontList(),
    ai: Boolean(images.houseProvider()) && st.images.daily > 0,
    ownKeys: own,
    images: st.images, art: st.art, plan: st.plan,
    gallery: images.list(session.id).slice(0, 60).map((m) => ({ ...m, url: `/api/ai/images/${m.id}.png` })),
  };
}

async function studioMake({ res, session, body, json }) {
  const kind = String(body.kind || '');
  if (!images.KINDS[kind]) return json(res, 400, { error: 'Pick what to make.' });
  const st = access.status(session.id);

  if (body.mode === 'text') {
    const text = String(body.text || '').trim().slice(0, 24);
    if (!text) return json(res, 400, { error: 'Type the name or word to draw.' });
    const bad = images.localCheck(text);
    if (bad) return json(res, 400, { error: bad });
    if (st.art.left <= 0) return json(res, 429, { error: `You’ve made ${st.art.daily} text-art pictures today. More tomorrow, or upgrade.`, upgrade: true });
    const color = /^#?[0-9a-f]{6}$/i.test(String(body.color || '')) ? `#${String(body.color).replace('#', '')}` : '#4584FF';
    const png = await images.textArt({ kind, text, color, font: String(body.font || '') });
    store.countUse(session.id, 'art');
    const id = images.save(session.id, png, { kind, mode: 'text', prompt: text });
    return json(res, 200, { ok: true, image: { id, kind, mode: 'text', prompt: text, url: `/api/ai/images/${id}.png` }, studio: studioInfo(session) });
  }

  // AI picture
  const prompt = String(body.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 600);
  if (prompt.length < 3) return json(res, 400, { error: 'Describe the picture you want.' });
  const style = images.STYLES[body.style] != null ? body.style : 'none';
  const ownProvider = body.useKey === 'together' || body.useKey === 'openai' ? body.useKey : null;
  let provider; let key; let counts = true;
  if (ownProvider) {
    key = store.byokKey(session.id, ownProvider);
    if (!key) return json(res, 400, { error: 'Save your own key for that provider first (Keys page).' });
    provider = ownProvider; counts = false;
  } else {
    provider = images.houseProvider();
    if (!provider) return json(res, 503, { error: 'AI pictures aren’t switched on yet. Text art works, or add your own Together/OpenAI key.' });
    if (st.images.daily <= 0) return json(res, 403, { error: 'AI pictures are on Plus and Pro. Text art is free — or add your own Together/OpenAI key.', upgrade: true });
    if (st.images.left <= 0) return json(res, 429, { error: `You’ve made all ${st.images.daily} AI pictures for today. More tomorrow.`, upgrade: true });
    key = process.env[provider === 'together' ? 'TOGETHER_API_KEY' : 'OPENAI_API_KEY'];
  }

  const refused = await images.checkPrompt(prompt);
  images.record({ user: session.id, name: session.name, kind, prompt, refused: refused || null, provider });
  if (refused) return json(res, 400, { error: refused, refused: true });

  if (inflight.has(`img:${session.id}`)) return json(res, 409, { error: 'Still making your last picture.' });
  inflight.add(`img:${session.id}`);
  if (counts) store.countUse(session.id, 'images');
  try {
    const k = images.KINDS[kind];
    const raw = await images.generate({ provider, key, prompt: images.buildPrompt(kind, style, prompt), w: k.gen[0], h: k.gen[1] });
    const png = await images.finish(raw, kind);
    const id = images.save(session.id, png, { kind, mode: 'ai', prompt, style });
    return json(res, 200, { ok: true, image: { id, kind, mode: 'ai', prompt, url: `/api/ai/images/${id}.png` }, studio: studioInfo(session) });
  } catch (err) {
    if (counts) store.countUse(session.id, 'images', -1); // failed, so it doesn't count
    console.warn(`[ai] image (${provider}) failed: ${err.message}`);
    return json(res, 502, { error: err.friendly || 'Couldn’t make that picture. Try again.' });
  } finally {
    inflight.delete(`img:${session.id}`);
  }
}

/* ------------------------------------------------------------- routing */

/** Returns true when answered; false lets server.js serve a shared asset from public/. */
async function handle({ req, res, url, route, client, limit, readObject, readBody, json, serveStatic }) {
  const go = (location, headers = {}) => { res.writeHead(302, { location, 'cache-control': 'no-store', ...headers }); res.end(); return true; };
  const session = sessions.read(sessions.parseCookies(req.headers.cookie)[sessions.COOKIE]);

  if (route === '/' || route === '/index.html') { serveStatic(res, 'ai.html'); return true; }
  if (route === '/chat') { if (!session) return go('/login'); serveStatic(res, 'ai-chat.html'); return true; }

  const sd = /^\/store\/(sellapp|sellauth)\/ai-(plus|pro)$/.exec(route);
  if (sd) { await storeDelivery({ req, res, provider: sd[1], plan: sd[2], readBody, limit, json }); return true; }

  if (route === '/login') {
    if (limit('auth', 30, 600_000)) return true;
    const state = sessions.makeState();
    const q = new URLSearchParams({ client_id: config.clientId, redirect_uri: REDIRECT, response_type: 'code', scope: 'identify', state, prompt: 'none' });
    return go(`https://discord.com/oauth2/authorize?${q}`, { 'set-cookie': cookie('dagath_state', state, 600) });
  }

  if (route === '/callback') {
    if (limit('auth', 30, 600_000)) return true;
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const jar = sessions.parseCookies(req.headers.cookie);
    if (!code || !state || state !== jar.dagath_state || !sessions.checkState(state) || !sessions.consumeState(state)) {
      if (url.searchParams.get('error')) return go('/');
      json(res, 400, { error: 'login failed — try again from ai.dagath.cc' });
      return true;
    }
    if (limit('discord-exchange', 240, 60_000, 'everyone')) return true;
    try {
      const tr = await fetch('https://discord.com/api/oauth2/token', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, grant_type: 'authorization_code', code, redirect_uri: REDIRECT }),
      });
      if (!tr.ok) throw new Error(`token exchange failed (${tr.status})`);
      const token = await tr.json();
      const user = await oauth.fetchAs(token.access_token, '/users/@me');
      store.touch(user.id, user.global_name || user.username);
      return go('/chat', { 'set-cookie': [sessions.setCookie(sessions.create(user)), cookie('dagath_state', '', 0)] });
    } catch (err) {
      console.error('[ai] Login failed:', err.message);
      json(res, 502, { error: 'Discord rejected the login' });
      return true;
    }
  }

  if (route === '/logout') {
    if (req.headers['sec-fetch-site'] === 'cross-site') return go('/');
    return go('/', { 'set-cookie': sessions.clearCookie() });
  }

  if (route === '/api/ai/config') {
    if (limit('pub', 300, 60_000)) return true;
    json(res, 200, publicConfig(), { 'cache-control': 'public, max-age=30' });
    return true;
  }

  if (route.startsWith('/api/ai/')) {
    if (!session) { json(res, 401, { error: 'not signed in' }); return true; }
    const isWrite = req.method !== 'GET' && req.method !== 'HEAD';
    if (limit(isWrite ? 'aiw' : 'air', isWrite ? 60 : 300, 60_000, session.id)) return true;
    if (isWrite) {
      const origin = String(req.headers.origin || '').replace(/\/$/, '');
      if ((origin && origin !== AI_URL) || ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) { json(res, 403, { error: 'cross-origin request refused' }); return true; }
    }

    if (route === '/api/ai/me' && req.method === 'GET') { store.touch(session.id, session.name); json(res, 200, meView(session)); return true; }

    const one = /^\/api\/ai\/chats\/([a-f0-9]{16})(\/delete)?$/.exec(route);
    if (one && req.method === 'GET' && !one[2]) {
      const chat = store.getChat(session.id, one[1]);
      if (!chat) { json(res, 404, { error: 'That chat was deleted.' }); return true; }
      json(res, 200, { chat });
      return true;
    }

    if (route === '/api/ai/studio' && req.method === 'GET') { json(res, 200, studioInfo(session)); return true; }
    const img = /^\/api\/ai\/images\/([a-f0-9]{18})\.png$/.exec(route);
    if (img && req.method === 'GET') {
      const f = images.file(session.id, img[1]);
      if (!f) { json(res, 404, { error: 'not found' }); return true; }
      const dl = url.searchParams.get('download') === '1';
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', ...(dl ? { 'content-disposition': `attachment; filename="dagath-ai-${img[1]}.png"` } : {}) });
      require('fs').createReadStream(f).pipe(res);
      return true;
    }

    if (!isWrite) { json(res, 405, { error: 'method not allowed' }); return true; }
    const body = await readObject();
    if (!body) { json(res, 400, { error: 'bad request' }); return true; }

    if (route === '/api/ai/chat') {
      if (limit('aichat', 20, 60_000, session.id)) return true;
      await chatStream({ req, res, session, body, client, json });
      return true;
    }
    if (one && one[2]) { const r = store.deleteChat(session.id, one[1]); json(res, r.ok ? 200 : 404, r); return true; }
    if (one) {
      if (body.projectId && !access.status(session.id).projects) { json(res, 403, { error: 'Projects need Plus or Pro.' }); return true; }
      const r = store.updateChat(session.id, one[1], body);
      json(res, r.ok ? 200 : 404, r);
      return true;
    }
    if (route === '/api/ai/projects') {
      if (!access.status(session.id).projects) { json(res, 403, { error: 'Projects need Plus or Pro.', upgrade: true }); return true; }
      const r = store.createProject(session.id, body.name);
      json(res, r.ok ? 200 : 400, r);
      return true;
    }
    const proj = /^\/api\/ai\/projects\/([a-f0-9]{16})\/delete$/.exec(route);
    if (proj) { const r = store.deleteProject(session.id, proj[1]); json(res, r.ok ? 200 : 404, r); return true; }

    if (route === '/api/ai/studio') {
      if (limit('aistudio', 12, 60_000, session.id)) return true;
      await studioMake({ res, session, body, json });
      return true;
    }
    const imgDel = /^\/api\/ai\/images\/([a-f0-9]{18})\/delete$/.exec(route);
    if (imgDel) { const ok = images.remove(session.id, imgDel[1]); json(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'not found' }); return true; }

    if (route === '/api/ai/redeem') {
      if (limit('airedeem', 10, 10 * 60_000, session.id)) return true; // keys are random; this makes guessing hopeless
      const r = store.redeem(body.key, session.id, session.name);
      if (r.ok) console.log(`[ai] ${session.name} (${session.id}) redeemed a ${r.plan} key`);
      json(res, r.ok ? 200 : 400, r.ok ? { ...r, status: access.status(session.id) } : r);
      return true;
    }
    if (route === '/api/ai/byok') {
      let r;
      try { r = store.saveByok(session.id, String(body.provider || ''), body.key, body.model); }
      catch (err) { r = { ok: false, error: err.message }; }
      json(res, r.ok ? 200 : 400, r.ok ? { ok: true, byok: store.byokList(session.id) } : r);
      return true;
    }
    if (route === '/api/ai/byok/delete') {
      store.deleteByok(session.id, String(body.provider || ''));
      json(res, 200, { ok: true, byok: store.byokList(session.id) });
      return true;
    }
    if (route === '/api/ai/erase') {
      if (body.confirm !== 'DELETE') { json(res, 400, { error: 'Type DELETE to confirm.' }); return true; }
      store.erase(session.id);
      json(res, 200, { ok: true }, { 'set-cookie': sessions.clearCookie() });
      return true;
    }
    json(res, 404, { error: 'unknown endpoint' });
    return true;
  }

  // Shared files (ai.css, ai-chat.js, fonts, favicon…) come from public/. Pages do not.
  if (/\.(css|js|svg|png|webp|jpg|jpeg|ico|woff2?)$/.test(route)) return false;
  json(res, 404, { error: 'not found' });
  return true;
}

module.exports = { isAiHost, handle, AI_URL, publicConfig };
