// src/dashboard/oauth.js
//
// Discord's authorization-code flow, by hand.
//
// Scopes are deliberately minimal: `identify` for who you are and `guilds` for
// which servers you're in. Not `email`, nothing that lets the dashboard act as you.
// The one extra, `guilds.join`, is only asked for when support auto-join is switched
// on (see support/autoJoin.js) — Discord shows it on its approval screen, and it is
// used once to add the person to the support server. The access token is used once,
// server side, then revoked, and never stored or sent to the browser.

const config = require('./config');

const AUTHORIZE = 'https://discord.com/oauth2/authorize';
const TOKEN = 'https://discord.com/api/oauth2/token';
const API = 'https://discord.com/api/v10';

const redirectUri = () => `${config.publicUrl}/callback`;

function authorizeUrl(state, { join = false } = {}) {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: join ? 'identify guilds guilds.join' : 'identify guilds',
    state,
    prompt: 'none',
  });
  return `${AUTHORIZE}?${params}`;
}

async function exchangeCode(code) {
  const res = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(),
    }),
  });
  if (!res.ok) throw new Error(`token exchange failed (${res.status})`);
  return res.json();
}

/** Hand the token back to Discord. Best effort — never worth failing a login over. */
function revoke(accessToken) {
  return fetch(`${API}/oauth2/token/revoke`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, token: accessToken, token_type_hint: 'access_token' }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}

async function fetchAs(accessToken, path) {
  const res = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`GET ${path} failed (${res.status})`);
  return res.json();
}

const MANAGE_GUILD = 1n << 5n;
const ADMINISTRATOR = 1n << 3n;

/** Servers this user may configure: owner, Administrator, or Manage Server. */
function manageableGuilds(guilds) {
  return (guilds || []).filter((g) => {
    if (g.owner) return true;
    let perms;
    try { perms = BigInt(g.permissions ?? 0); } catch { return false; }
    return (perms & ADMINISTRATOR) === ADMINISTRATOR || (perms & MANAGE_GUILD) === MANAGE_GUILD;
  });
}

module.exports = { authorizeUrl, exchangeCode, fetchAs, revoke, manageableGuilds, redirectUri, MANAGE_GUILD, ADMINISTRATOR };
