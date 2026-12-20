// src/ai/store.js — everything Dagath AI keeps, in data/:
//   aiKeys.json    DM-AI-PLUS-XXXX-XXXX / DM-AI-PRO-XXXX-XXXX keys (never expire unused; the clock starts at redeem)
//   aiUsers.json   each person's plan time, today's message count and their own provider keys (encrypted)
//   aiChats.json   chats and projects, per person
//
// Own provider keys are encrypted with AES-256-GCM, keyed from AI_SECRET (or DASHBOARD_SECRET), and are
// never sent back to the browser — the page only learns "a Groq key ending …a1b2 is saved".

const crypto = require('crypto');
const JsonStore = require('../database/jsonStore');
const plans = require('./plans');

const keys = new JsonStore('aiKeys.json', {});
const users = new JsonStore('aiUsers.json', {});
const chats = new JsonStore('aiChats.json', {});

const DAY_MS = 86_400_000;
const MAX_CHATS = 200;
const MAX_MESSAGES = 120;
const MAX_PROJECTS = 30;
const PAID = ['plus', 'pro'];

/* ------------------------------------------------------------------ keys */

// No 0/O/1/I/L — easy to read out and type.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const seg = () => Array.from(crypto.randomBytes(4), (b) => ALPHABET[b % ALPHABET.length]).join('');
const normKey = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '');
const KEY_RE = /^DM-AI-(PLUS|PRO)-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

/** Mint keys. days: null = lifetime. */
function mintKeys({ plan, days = 30, amount = 1, by = null }) {
  if (!PAID.includes(plan)) throw new Error('plan must be plus or pro');
  const n = Math.max(1, Math.min(25, Math.trunc(Number(amount)) || 1));
  const d = days == null ? null : Math.max(1, Math.min(3650, Math.trunc(Number(days)) || 30));
  const out = [];
  for (let i = 0; i < n; i++) {
    let key;
    do key = `DM-AI-${plan.toUpperCase()}-${seg()}-${seg()}`; while (keys.data[key]);
    const rec = { key, plan, days: d, createdAt: new Date().toISOString(), createdBy: by, redeemedBy: null, redeemedAt: null };
    keys.data[key] = rec;
    out.push(rec);
  }
  keys.save();
  return out;
}

const getKey = (k) => keys.data[normKey(k)] || null;

function listKeys(filter = 'unused') {
  return Object.values(keys.data)
    .filter((k) => filter === 'all' || (filter === 'used' ? Boolean(k.redeemedBy) : !k.redeemedBy))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function revokeKey(k) {
  const rec = getKey(k);
  if (!rec) return { ok: false, error: 'No such key.' };
  if (rec.redeemedBy) return { ok: false, error: 'That key was already redeemed.' };
  delete keys.data[rec.key];
  keys.save();
  return { ok: true };
}

/* ------------------------------------------------------------------ people */

function user(id) {
  let u = users.data[id];
  if (!u) { u = users.data[id] = { name: null, plans: {}, usage: { day: null, count: 0 }, byok: {}, createdAt: new Date().toISOString() }; }
  u.plans ||= {}; u.usage ||= { day: null, count: 0 }; u.byok ||= {};
  return u;
}

function touch(id, name) {
  const u = user(id);
  if (name && u.name !== name) { u.name = String(name).slice(0, 64); users.save(); }
  return u;
}

/** Add plan time. days null = lifetime. Time stacks onto what is left. */
function addTime(id, plan, days) {
  const u = user(id);
  const cur = u.plans[plan];
  if (cur === 'lifetime') return 'lifetime';
  if (days == null) u.plans[plan] = 'lifetime';
  else {
    const from = Math.max(Date.now(), cur ? new Date(cur).getTime() : 0);
    u.plans[plan] = new Date(from + days * DAY_MS).toISOString();
  }
  users.save();
  return u.plans[plan];
}

/** Take plan time back (a refund). */
function removeTime(id, plan, days) {
  const u = user(id);
  const cur = u.plans[plan];
  if (!cur) return;
  if (days == null || cur === 'lifetime') delete u.plans[plan];
  else {
    const left = new Date(cur).getTime() - days * DAY_MS;
    if (left <= Date.now()) delete u.plans[plan]; else u.plans[plan] = new Date(left).toISOString();
  }
  users.save();
}

const activeUntil = (v) => v === 'lifetime' || (v && new Date(v).getTime() > Date.now());

function redeem(k, userId, userName) {
  const key = normKey(k);
  if (!KEY_RE.test(key)) return { ok: false, error: 'That doesn’t look like a Dagath AI key (DM-AI-PLUS-XXXX-XXXX).' };
  const rec = keys.data[key];
  if (!rec) return { ok: false, error: 'That key doesn’t exist, or was cancelled.' };
  if (rec.redeemedBy) return { ok: false, error: rec.redeemedBy === userId ? 'You already redeemed this key.' : 'That key was already used.' };
  if (user(userId).plans[rec.plan] === 'lifetime') return { ok: false, error: `You already have ${plans.planOf(rec.plan).name} for life — keep this key for someone else.` };
  rec.redeemedBy = userId;
  rec.redeemedAt = new Date().toISOString();
  keys.save();
  touch(userId, userName);
  const until = addTime(userId, rec.plan, rec.days);
  return { ok: true, plan: rec.plan, until };
}

/* ------------------------------------------------------------------ daily limit */

const today = () => new Date().toISOString().slice(0, 10);

function usage(id) {
  const u = user(id);
  if (u.usage.day !== today()) u.usage = { day: today(), count: 0, images: 0, art: 0 };
  u.usage.images ||= 0; u.usage.art ||= 0;
  return u.usage;
}

/** what: 'images' (AI pictures) or 'art' (text art). */
function countUse(id, what, delta = 1) {
  const u = usage(id);
  u[what] = Math.max(0, (u[what] || 0) + delta);
  users.save();
  return u[what];
}

function countMessage(id) {
  const u = usage(id);
  u.count++;
  users.save();
  return u.count;
}

/* ------------------------------------------------------------------ own provider keys */

function secretKey() {
  const s = process.env.AI_SECRET || process.env.DASHBOARD_SECRET || '';
  if (s.length < 16) throw new Error('Set AI_SECRET (32+ random characters) in .env to save provider keys.');
  return crypto.createHash('sha256').update(`dagath-ai:${s}`).digest();
}

function seal(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}

function open(sealed) {
  const [iv, tag, enc] = String(sealed).split('.').map((s) => Buffer.from(s, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', secretKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

function saveByok(id, provider, apiKey, modelName) {
  if (!plans.PROVIDERS[provider]) return { ok: false, error: 'Pick a provider from the list.' };
  const k = String(apiKey || '').trim();
  if (k.length < 10 || k.length > 300 || /\s/.test(k)) return { ok: false, error: 'That key doesn’t look right — paste it exactly as your provider shows it.' };
  const m = String(modelName || '').trim();
  if (!/^[\w.\-:/@]{2,100}$/.test(m)) return { ok: false, error: 'Type the model name your provider uses (for example llama-3.3-70b-versatile).' };
  const u = user(id);
  u.byok[provider] = { key: seal(k), tail: k.slice(-4), model: m, at: new Date().toISOString() };
  users.save();
  return { ok: true };
}

function deleteByok(id, provider) {
  const u = user(id);
  delete u.byok[provider];
  users.save();
  return { ok: true };
}

function byokKey(id, provider) {
  const rec = user(id).byok[provider];
  if (!rec) return null;
  try { return open(rec.key); } catch { return null; }
}

const byokList = (id) => Object.entries(user(id).byok).map(([provider, r]) => ({ provider, name: plans.PROVIDERS[provider]?.name || provider, tail: r.tail, model: r.model }));

/* ------------------------------------------------------------------ chats & projects */

function box(id) {
  let b = chats.data[id];
  if (!b) b = chats.data[id] = { chats: {}, projects: {} };
  b.chats ||= {}; b.projects ||= {};
  return b;
}

const newId = () => crypto.randomBytes(8).toString('hex');

function listChats(id) {
  return Object.values(box(id).chats)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .map(({ messages, ...c }) => ({ ...c, count: messages.length }));
}

const getChat = (id, chatId) => box(id).chats[chatId] || null;

function createChat(id, { title, mode, modelId, projectId }) {
  const b = box(id);
  const list = Object.values(b.chats).sort((a, c) => String(a.updatedAt).localeCompare(String(c.updatedAt)));
  while (list.length >= MAX_CHATS) delete b.chats[list.shift().id]; // the oldest goes
  const now = new Date().toISOString();
  const chat = { id: newId(), title: String(title || 'New chat').slice(0, 80), mode: mode === 'general' ? 'general' : 'helper', model: modelId || null, projectId: projectId && b.projects[projectId] ? projectId : null, createdAt: now, updatedAt: now, messages: [] };
  b.chats[chat.id] = chat;
  chats.save();
  return chat;
}

function addMessage(id, chatId, role, content, extra = {}) {
  const chat = getChat(id, chatId);
  if (!chat) return null;
  chat.messages.push({ role, content: String(content).slice(0, 60_000), at: new Date().toISOString(), ...extra });
  if (chat.messages.length > MAX_MESSAGES) chat.messages.splice(0, chat.messages.length - MAX_MESSAGES);
  chat.updatedAt = new Date().toISOString();
  chats.save();
  return chat;
}

function updateChat(id, chatId, patch) {
  const chat = getChat(id, chatId);
  if (!chat) return { ok: false, error: 'No such chat.' };
  const b = box(id);
  if (typeof patch.title === 'string' && patch.title.trim()) chat.title = patch.title.trim().slice(0, 80);
  if ('projectId' in patch) chat.projectId = patch.projectId && b.projects[patch.projectId] ? patch.projectId : null;
  if (patch.mode === 'general' || patch.mode === 'helper') chat.mode = patch.mode;
  if (typeof patch.model === 'string') chat.model = patch.model.slice(0, 120);
  chats.save();
  return { ok: true };
}

function deleteChat(id, chatId) {
  const b = box(id);
  if (!b.chats[chatId]) return { ok: false, error: 'No such chat.' };
  delete b.chats[chatId];
  chats.save();
  return { ok: true };
}

/** Drop the last assistant reply (for "regenerate"). Returns the chat. */
function popAssistant(id, chatId) {
  const chat = getChat(id, chatId);
  if (chat && chat.messages.length && chat.messages[chat.messages.length - 1].role === 'assistant') { chat.messages.pop(); chats.save(); }
  return chat;
}

const listProjects = (id) => Object.values(box(id).projects).sort((a, b) => a.name.localeCompare(b.name));

function createProject(id, name) {
  const b = box(id);
  const n = String(name || '').trim().slice(0, 40);
  if (!n) return { ok: false, error: 'Give the project a name.' };
  if (Object.keys(b.projects).length >= MAX_PROJECTS) return { ok: false, error: `You can have up to ${MAX_PROJECTS} projects.` };
  const p = { id: newId(), name: n, createdAt: new Date().toISOString() };
  b.projects[p.id] = p;
  chats.save();
  return { ok: true, project: p };
}

function deleteProject(id, projectId) {
  const b = box(id);
  if (!b.projects[projectId]) return { ok: false, error: 'No such project.' };
  delete b.projects[projectId];
  for (const c of Object.values(b.chats)) if (c.projectId === projectId) c.projectId = null;
  chats.save();
  return { ok: true };
}

/** "Delete my data" — everything Dagath AI holds about this person (redeemed keys stay as used). */
function erase(id) {
  try { require('./images').eraseUser(id); } catch { /* nothing saved */ }
  delete chats.data[id];
  delete users.data[id];
  chats.save(); users.save();
}

module.exports = {
  keys, users, chats, KEY_RE, normKey,
  mintKeys, getKey, listKeys, revokeKey, redeem,
  user, touch, addTime, removeTime, activeUntil,
  usage, countMessage, countUse,
  saveByok, deleteByok, byokKey, byokList,
  listChats, getChat, createChat, addMessage, updateChat, deleteChat, popAssistant,
  listProjects, createProject, deleteProject, erase,
};
