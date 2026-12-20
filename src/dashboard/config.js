// src/dashboard/config.js
require('dotenv').config();

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

module.exports = {
  // The dashboard is served by the bot itself, so it needs its own port and a
  // public hostname pointed at that port (Cloudflare proxied A record + an
  // origin rule rewriting the port — same arrangement as votes.dagath.cc).
  port: num(process.env.DASHBOARD_PORT, 25230),
  publicUrl: (process.env.DASHBOARD_URL || '').replace(/\/$/, ''),

  clientId: process.env.CLIENT_ID,
  // Discord Developer Portal → OAuth2 → Client Secret. Without it, login is
  // impossible and the dashboard refuses to start rather than half-working.
  clientSecret: process.env.DISCORD_CLIENT_SECRET || process.env.CLIENT_SECRET || null,

  // Signs session cookies. Changing it logs everyone out, which is the
  // intended way to revoke every session at once.
  sessionSecret: process.env.DASHBOARD_SECRET || null,

  sessionDays: num(process.env.DASHBOARD_SESSION_DAYS, 7),

  // Discord ids allowed into the owner-only areas (licence keys, bot-wide stats).
  ownerIds: (process.env.OWNER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),

  enabled: String(process.env.DASHBOARD || 'true').toLowerCase() !== 'false',

  // Optional lock on the front door. If set, the server answers ONLY requests that carry
  // `X-Origin-Secret: <this value>` — which you have Cloudflare add to every request
  // (Rules → Transform Rules → Modify Request Header). Anyone who finds the server's
  // real address and talks to it directly, around Cloudflare, is then turned away.
  originSecret: process.env.ORIGIN_SECRET || null,

  // Turnstile on the first visit to a public page, remembered 24 hours.
  // Needs TURNSTILE_SITE_KEY/SECRET_KEY; without them it stays off rather
  // than locking the site behind a widget that cannot load.
  gate: String(process.env.SITE_GATE || 'true').toLowerCase() !== 'false',
};
