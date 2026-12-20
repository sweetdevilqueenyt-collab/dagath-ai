// src/dashboard/sessions.js
//
// Signed cookie sessions, no dependencies.
//
// The cookie holds only who you are and when it expires, signed with
// DASHBOARD_SECRET. Nothing in it is trusted without the signature checking
// out, so a user cannot edit the cookie to become someone else or extend their
// own session. Changing the secret invalidates every cookie at once, which is
// the panic button.

const crypto = require('crypto');
const config = require('./config');

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const unb64 = (str) => Buffer.from(str, 'base64url').toString('utf8');

function sign(payload) {
  return crypto.createHmac('sha256', config.sessionSecret).update(payload).digest('base64url');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Create a cookie value for this user. */
function create(user) {
  const body = b64(JSON.stringify({
    id: user.id,
    name: user.global_name || user.username,
    avatar: user.avatar || null,
    // Discord's Server Tag — the little clan chip next to a name. Present on
    // /users/@me as primary_guild when the user has one equipped.
    tag: user.primary_guild?.identity_enabled ? (user.primary_guild.tag || null) : null,
    tagGuild: user.primary_guild?.identity_guild_id || null,
    tagBadge: user.primary_guild?.badge || null,
    exp: Date.now() + config.sessionDays * 86_400_000,
  }));
  return `${body}.${sign(body)}`;
}

/** Returns the session payload, or null if missing, tampered with, or expired. */
function read(cookieValue) {
  if (!cookieValue || !config.sessionSecret) return null;
  const [body, signature] = String(cookieValue).split('.');
  if (!body || !signature) return null;
  if (!safeEqual(signature, sign(body))) return null;

  try {
    const data = JSON.parse(unb64(body));
    if (!data?.id || !data?.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

/** A short-lived signed value for the OAuth `state` parameter. */
function makeState() {
  const body = b64(JSON.stringify({ n: crypto.randomBytes(12).toString('hex'), exp: Date.now() + 10 * 60_000 }));
  return `${body}.${sign(body)}`;
}

function checkState(value) {
  const [body, signature] = String(value || '').split('.');
  if (!body || !signature || !safeEqual(signature, sign(body))) return false;
  try {
    return Date.now() < JSON.parse(unb64(body)).exp;
  } catch {
    return false;
  }
}

// A login state is good for ONE callback. The signature alone would let the same state (and a stack of
// made-up codes) be replayed for ten minutes, each try costing a round trip to Discord.
const usedStates = new Map(); // state -> expiry
const MAX_USED = 50_000;
function consumeState(value) {
  const now = Date.now();
  if (usedStates.has(value)) return false;
  if (usedStates.size >= MAX_USED) {
    for (const [k, exp] of usedStates) if (exp <= now) usedStates.delete(k);
    if (usedStates.size >= MAX_USED) return false; // flooded: refuse rather than grow
  }
  usedStates.set(value, now + 11 * 60_000);
  return true;
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const raw = part.slice(i + 1).trim();
    // A cookie with a broken %-escape ("%E0%A4%A") makes decodeURIComponent throw. It must read as
    // "not a valid cookie", not as a server error — so fall back to the raw text (which then simply
    // fails the signature check).
    let value = raw;
    try { value = decodeURIComponent(raw); } catch { /* keep raw */ }
    out[part.slice(0, i).trim()] = value;
  }
  return out;
}

const COOKIE = 'dagath_session';
const GATE_COOKIE = 'dagath_gate';

// The front-door captcha pass. It says nothing about who you are — only that
// a real browser cleared Turnstile, and when that stops being true.
const GATE_MS = 24 * 60 * 60 * 1000;

function makeGate() {
  const body = b64(JSON.stringify({ n: crypto.randomBytes(8).toString('hex'), exp: Date.now() + GATE_MS }));
  return `${body}.${sign(body)}`;
}

function checkGate(value) {
  if (!value || !config.sessionSecret) return false;
  const [body, signature] = String(value).split('.');
  if (!body || !signature || !safeEqual(signature, sign(body))) return false;
  try { return Date.now() < JSON.parse(unb64(body)).exp; } catch { return false; }
}

const cookieHeader = (value, maxAgeSec) =>
  `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${maxAgeSec}`;

module.exports = {
  create,
  read,
  makeGate,
  checkGate,
  GATE_COOKIE,
  GATE_MS,
  setGateCookie: (value) =>
    `${GATE_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${GATE_MS / 1000}`,
  makeState,
  checkState,
  consumeState,
  parseCookies,
  cookieHeader,
  COOKIE,
  setCookie: (value) => cookieHeader(value, config.sessionDays * 86_400),
  clearCookie: () => cookieHeader('', 0),
};
