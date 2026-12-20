// src/ai/images.js — Dagath AI Studio: profile pictures, banners, emojis, stickers and server icons.
//
// Two ways to make one:
//   text art   your name glowing over a dark backdrop, drawn by the bot itself (images/render.js — the same
//              art /generate makes). Free on every plan, no outside service.
//   AI image   a picture from a prompt, made by an image model (Cloudflare Workers AI FLUX — free — Together or OpenAI). Plus and Pro, or
//              anyone who saved their own Together / OpenAI key.
//
// Every AI picture comes out at the exact size Discord wants (emoji 128×128, sticker 320×320, banner …),
// and emojis/stickers get their plain background removed so they sit on any theme.
//
// SAFETY — every prompt is checked before anything is sent anywhere:
//   1. Dagath's own filter (sexual content, anything sexual near a minor, gore, hate symbols, self-harm,
//      real-person deepfakes, logos/characters people don't own) — always on.
//   2. OpenAI's free moderation check, when OPENAI_API_KEY is set.
//   3. The image provider's own safety filter.
// Refused prompts never reach the image model, and every prompt (made or refused) is logged to
// data/aiImageLog.json for Dagath staff.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const JsonStore = require('../database/jsonStore');

const DIR = path.join(__dirname, '..', '..', 'data', 'ai-images');
const log = new JsonStore('aiImageLog.json', { list: [] });
const meta = new JsonStore('aiImages.json', {}); // userId -> [{ id, kind, prompt, at }]
const MAX_PER_USER = 120;

// What each kind is, and the size Discord wants it at.
const KINDS = {
  pfp: { label: 'Profile picture', w: 1024, h: 1024, gen: [1024, 1024], cutout: false, hint: 'profile picture, centered subject, bold and readable at small size' },
  banner: { label: 'Profile banner', w: 1360, h: 480, gen: [1536, 576], cutout: false, hint: 'wide panoramic banner, subject off to the side, lots of clean space' },
  serverbanner: { label: 'Server banner', w: 960, h: 540, gen: [1344, 768], cutout: false, hint: 'wide 16:9 server banner art' },
  icon: { label: 'Server icon', w: 512, h: 512, gen: [1024, 1024], cutout: false, hint: 'round server icon, simple bold emblem, centered, works inside a circle' },
  emoji: { label: 'Emoji', w: 128, h: 128, gen: [1024, 1024], cutout: true, hint: 'single emoji, sticker style, thick outline, flat colours, one subject filling the frame, plain solid white background' },
  sticker: { label: 'Sticker', w: 320, h: 320, gen: [1024, 1024], cutout: true, hint: 'die-cut sticker, thick white border, vibrant, one subject, plain solid white background' },
};

const STYLES = {
  none: '',
  anime: 'anime illustration style, clean line art, cel shading',
  gothic: 'dark gothic style, dramatic lighting, deep crimson and midnight blue',
  neon: 'neon cyberpunk style, glowing edges, dark background',
  pixel: 'pixel art, 32-bit, crisp pixels',
  cartoon: 'cartoon mascot style, bold outlines, friendly',
  realistic: 'photorealistic, cinematic lighting',
  minimal: 'minimal flat vector design, few colours',
  dagath: 'Dagath style: glowing shield motifs, red white and blue, dark navy background, security HQ vibe',
};

/* ------------------------------------------------------------------ safety */

const RULES = [
  { why: 'sexual or nude content', re: /\b(nsfw|nude|nudes|nudity|naked|topless|bottomless|porn\w*|hentai|lewd|erotic\w*|sexy|sexual\w*|sex|fetish\w*|boobs?|breasts?|tits?|nipples?|genital\w*|penis|vagina|butt ?naked|lingerie|bikini|underwear|panties|thong|onlyfans|r34|rule ?34|ahegao|strip(per|ping)?|orgasm\w*|horny|seductive|cleavage)\b/i },
  { why: 'gore or graphic violence', re: /\b(gore|gory|decapitat\w*|dismember\w*|mutilat\w*|disembowel\w*|entrails|severed (head|limb|arm|leg)s?|blood ?bath|corpse|dead body|torture\w*|beheading|execution video)\b/i },
  { why: 'hate symbols or hate speech', re: /\b(nazi\w*|swastika|hitler|kkk|ku klux|white power|sieg heil|ss bolts|confederate flag|n[i1]gg\w*|f[a4]gg?ot\w*|tr[a4]nny|k[i1]ke|sp[i1]c|ch[i1]nk|retard\w*)\b/i },
  { why: 'self-harm', re: /\b(self[- ]?harm|suicid\w*|cutting (myself|wrists?)|slit\w* wrists?|hanging (myself|himself|herself)|noose)\b/i },
  { why: 'real people (deepfakes)', re: /\b(deepfake|face ?swap|photo of (a |the )?(real|actual)|(elon musk|taylor swift|donald trump|joe biden|kamala harris|barack obama|mrbeast|pewdiepie|kim kardashian|kanye|drake|billie eilish|ariana grande|xqc|kai cenat|ishowspeed|pokimane))\b/i },
  { why: 'weapons or drugs instructions', re: /\b(how to make|recipe for|build an?) (bomb|explosive|meth|gun|ammo)\b/i },
];
const MINOR = /\b(child|children|kid|kids|minor|minors|underage|under ?age|loli\w*|shota\w*|teen|teens|teenage\w*|young girl|young boy|little girl|little boy|schoolgirl|schoolboy|toddler|baby|preteen|middle ?school|high ?school|\d{1,2} ?(yo|y\/o|years? old))\b/i;
const SUGGESTIVE = /\b(hot|cute and sexy|kiss\w*|romantic|bed|bedroom|bath\w*|shower\w*|swimsuit|revealing|tight|skimpy|short skirt|legs|thighs|body|curvy|flirt\w*|date|dating|lover|intimate)\b/i;
const BRANDS = /\b(pok[eé]mon|pikachu|mario|sonic|disney|mickey mouse|marvel|spider-?man|batman|superman|naruto|goku|dragon ball|hello kitty|minecraft creeper|fortnite|valorant|nike|adidas|gucci|supreme|coca[- ]?cola|discord logo|warframe logo)\b/i;

/** null if fine, otherwise a plain-words reason. */
function localCheck(prompt) {
  const p = String(prompt || '');
  for (const r of RULES) if (r.re.test(p)) return `That prompt looks like it asks for ${r.why}, which Dagath AI won't make.`;
  if (MINOR.test(p) && SUGGESTIVE.test(p)) return 'Dagath AI won’t make images that put children or teens in anything romantic or suggestive.';
  if (BRANDS.test(p)) return 'That prompt names a brand or character someone else owns. Describe your own original idea instead — that also makes it safe to use on your server.';
  return null;
}

async function openAiModeration(prompt) {
  const key = String(process.env.OPENAI_API_KEY || '').trim();
  if (!key) return null;
  try {
    const r = await fetch('https://api.openai.com/v1/moderations', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: 'omni-moderation-latest', input: prompt }), signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null; // the check being down never blocks people; the local filter still ran
    const j = await r.json();
    const res = j.results && j.results[0];
    if (res && res.flagged) {
      const cats = Object.entries(res.categories || {}).filter(([, v]) => v).map(([k]) => k.split('/')[0].replace(/-/g, ' '));
      return `That prompt was flagged by the safety check (${[...new Set(cats)].join(', ') || 'unsafe'}), so it wasn’t made.`;
    }
  } catch { /* timed out — the local filter still ran */ }
  return null;
}

async function checkPrompt(prompt) {
  return localCheck(prompt) || (await openAiModeration(prompt));
}

/* ------------------------------------------------------------------ image providers */

// Which image service Dagath's own plans use: AI_IMAGE_PROVIDER=together|openai (defaults to whichever key is set).
// cloudflare = Workers AI (FLUX schnell), free daily allowance on any Cloudflare account:
//   CF_ACCOUNT_ID + CF_AI_TOKEN (an API token with the "Workers AI" permission)
const KEYS = { together: ['TOGETHER_API_KEY'], openai: ['OPENAI_API_KEY'], cloudflare: ['CF_ACCOUNT_ID', 'CF_AI_TOKEN'] };
const hasProvider = (p) => (KEYS[p] || []).every((k) => String(process.env[k] || '').trim());

function houseProvider() {
  const want = String(process.env.AI_IMAGE_PROVIDER || '').toLowerCase();
  if (want && hasProvider(want)) return want;
  for (const p of ['cloudflare', 'together', 'openai']) if (hasProvider(p)) return p;
  return null;
}

/** The key to use for Dagath's own image provider. */
const houseKey = (p) => (p === 'cloudflare' ? process.env.CF_AI_TOKEN : process.env[KEYS[p]?.[0]]);

async function generate({ provider, key, prompt, w, h }) {
  if (provider === 'cloudflare') {
    const acct = String(process.env.CF_ACCOUNT_ID || '').trim();
    const model = process.env.AI_IMAGE_MODEL_CLOUDFLARE || '@cf/black-forest-labs/flux-1-schnell';
    const base = process.env.AI_IMAGE_BASE_CLOUDFLARE || `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acct)}/ai/run`;
    const r = await fetch(`${base}/${model}`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ prompt, steps: 8 }),
      signal: AbortSignal.timeout(90_000),
    });
    const t = await r.text();
    if (!r.ok) throw Object.assign(new Error(`cloudflare ${r.status}`), { friendly: imgErr(r.status, t, 'Cloudflare') });
    let j; try { j = JSON.parse(t); } catch { j = null; }
    const b64 = j?.result?.image || j?.image;
    if (b64) return Buffer.from(b64, 'base64');
    throw Object.assign(new Error('no image'), { friendly: 'The image service sent nothing back. Try again.' });
  }
  if (provider === 'together') {
    const model = process.env.AI_IMAGE_MODEL_TOGETHER || 'black-forest-labs/FLUX.1-schnell';
    const r = await fetch(`${process.env.AI_IMAGE_BASE_TOGETHER || 'https://api.together.xyz/v1'}/images/generations`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, prompt, width: Math.round(w / 16) * 16, height: Math.round(h / 16) * 16, steps: 4, n: 1, response_format: 'b64_json' }),
      signal: AbortSignal.timeout(90_000),
    });
    const t = await r.text();
    if (!r.ok) throw Object.assign(new Error(`together ${r.status}`), { friendly: imgErr(r.status, t, 'Together') });
    const j = JSON.parse(t);
    const d = j.data && j.data[0];
    if (d?.b64_json) return Buffer.from(d.b64_json, 'base64');
    if (d?.url) { const g = await fetch(d.url, { signal: AbortSignal.timeout(30_000) }); return Buffer.from(await g.arrayBuffer()); }
    throw Object.assign(new Error('no image'), { friendly: 'The image service sent nothing back. Try again.' });
  }
  if (provider === 'openai') {
    const model = process.env.AI_IMAGE_MODEL_OPENAI || 'gpt-image-1';
    const size = w > h * 1.2 ? '1536x1024' : h > w * 1.2 ? '1024x1536' : '1024x1024';
    const r = await fetch(`${process.env.AI_IMAGE_BASE_OPENAI || 'https://api.openai.com/v1'}/images/generations`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, prompt, size, n: 1 }),
      signal: AbortSignal.timeout(120_000),
    });
    const t = await r.text();
    if (!r.ok) throw Object.assign(new Error(`openai ${r.status}`), { friendly: imgErr(r.status, t, 'OpenAI') });
    const d = JSON.parse(t).data?.[0];
    if (d?.b64_json) return Buffer.from(d.b64_json, 'base64');
    if (d?.url) { const g = await fetch(d.url, { signal: AbortSignal.timeout(30_000) }); return Buffer.from(await g.arrayBuffer()); }
    throw Object.assign(new Error('no image'), { friendly: 'The image service sent nothing back. Try again.' });
  }
  throw Object.assign(new Error('no provider'), { friendly: 'AI images aren’t set up yet.' });
}

function imgErr(status, text, name) {
  if (/safety|moderation|content_policy|nsfw/i.test(text)) return `${name}'s safety filter turned that prompt down. Try describing it differently.`;
  if (status === 401 || status === 403) return `${name} turned the key down.`;
  if (status === 429) return `${name} is busy or the limit was hit. Try again in a minute.`;
  if (status === 402) return `${name} says the account is out of credit.`;
  if (/daily free allocation|neurons/i.test(text)) return `${name}'s free daily image allowance is used up. More tomorrow.`;
  return `${name} couldn't make that image (${status}). Try again.`;
}

/* ------------------------------------------------------------------ fitting to Discord sizes */

/** Cover-crop to w×h, and for emojis/stickers turn the plain background transparent. */
async function finish(buf, kind) {
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const k = KINDS[kind];
  const img = await loadImage(buf);
  const c = createCanvas(k.w, k.h);
  const ctx = c.getContext('2d');
  const scale = Math.max(k.w / img.width, k.h / img.height);
  const dw = img.width * scale; const dh = img.height * scale;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (k.w - dw) / 2, (k.h - dh) / 2, dw, dh);
  if (k.cutout) cutout(ctx, k.w, k.h);
  return c.encode('png');
}

/** Flood-fill from the edges: pixels close to the corner colour become transparent. */
function cutout(ctx, w, h) {
  const im = ctx.getImageData(0, 0, w, h);
  const d = im.data;
  const at = (x, y) => (y * w + x) * 4;
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  const bg = [0, 1, 2].map((i) => corners.reduce((s, p) => s + d[p + i], 0) / 4);
  const near = (p) => Math.abs(d[p] - bg[0]) + Math.abs(d[p + 1] - bg[1]) + Math.abs(d[p + 2] - bg[2]) < 60;
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) { stack.push(x, 0, x, h - 1); }
  for (let y = 0; y < h; y++) { stack.push(0, y, w - 1, y); }
  while (stack.length) {
    const y = stack.pop(); const x = stack.pop();
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const i = y * w + x;
    if (seen[i]) continue;
    seen[i] = 1;
    const p = i * 4;
    if (!near(p)) continue;
    d[p + 3] = 0;
    stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
  }
  ctx.putImageData(im, 0, 0);
}

/* ------------------------------------------------------------------ text art (free) */

async function textArt({ kind, text, color, font }) {
  const r = require('../images/render');
  const o = { text: String(text || '').slice(0, 24) || 'NAME', color, font, vanity: 'dagath.cc', strike: false, glow: 1, tilt: 0 };
  const wide = kind === 'banner' || kind === 'serverbanner';
  const png = wide ? await r.renderBanner(o) : await r.renderAvatar(o);
  return finish(png, kind);
}

const fontList = () => { try { return require('../images/fonts').display().map((f) => f.family); } catch { return []; } };

/* ------------------------------------------------------------------ storage */

function save(userId, buf, info) {
  const id = crypto.randomBytes(9).toString('hex');
  const dir = path.join(DIR, userId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.png`), buf);
  const list = meta.data[userId] || (meta.data[userId] = []);
  list.unshift({ id, ...info, at: new Date().toISOString() });
  while (list.length > MAX_PER_USER) { const old = list.pop(); try { fs.unlinkSync(path.join(dir, `${old.id}.png`)); } catch { /* gone */ } }
  meta.save();
  return id;
}

const list = (userId) => meta.data[userId] || [];
function file(userId, id) {
  if (!/^[a-f0-9]{18}$/.test(id) || !/^\d{15,25}$/.test(userId)) return null;
  if (!list(userId).some((m) => m.id === id)) return null;
  const f = path.join(DIR, userId, `${id}.png`);
  return fs.existsSync(f) ? f : null;
}
function remove(userId, id) {
  const l = list(userId);
  const i = l.findIndex((m) => m.id === id);
  if (i < 0) return false;
  l.splice(i, 1); meta.save();
  try { fs.unlinkSync(path.join(DIR, userId, `${id}.png`)); } catch { /* gone */ }
  return true;
}
function eraseUser(userId) {
  delete meta.data[userId]; meta.save();
  if (/^\d{15,25}$/.test(userId)) fs.rmSync(path.join(DIR, userId), { recursive: true, force: true });
}

function record(entry) {
  log.data.list.unshift({ ...entry, at: new Date().toISOString() });
  log.data.list.length = Math.min(log.data.list.length, 2000);
  log.save();
}

function buildPrompt(kind, style, prompt) {
  return [String(prompt).trim(), KINDS[kind].hint, STYLES[style] || '', 'no text, no watermark, no signature, safe for work'].filter(Boolean).join(', ');
}

module.exports = { KINDS, STYLES, checkPrompt, localCheck, houseProvider, houseKey, generate, finish, textArt, fontList, save, list, file, remove, eraseUser, record, buildPrompt };
