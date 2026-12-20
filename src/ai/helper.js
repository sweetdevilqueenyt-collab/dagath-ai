// src/ai/helper.js — the system prompts. "Dagath Helper" mode is taught every feature page from /docs
// (src/docs/data.js) and the bot's live command list, so it answers with real commands and dashboard steps.

const SAFETY = [
  'Safety rules you always follow: never ask for or repeat tokens, passwords or API keys; never help raid, nuke, spam, dox, harass or scam a server or a person;',
  'never write sexual content or anything sexual involving minors; never help get around Discord\'s Terms of Service or another bot\'s protections;',
  'if someone seems to be in danger or talks about hurting themselves, be kind and point them to local emergency services or a crisis line.',
].join(' ');

let cache = null;
let cachedAt = 0;

function commandList(client) {
  const out = [];
  for (const c of client?.commands?.values?.() || []) {
    if (!c?.data?.name || c.ownerOnly || c.staffOnly) continue;
    const j = typeof c.data.toJSON === 'function' ? c.data.toJSON() : c.data;
    const subs = (j.options || []).filter((o) => o.type === 1 || o.type === 2).map((o) => o.name);
    out.push(`/${j.name}${subs.length ? ` [${subs.join(', ')}]` : ''} — ${String(j.description || '').slice(0, 90)}`);
  }
  return out.sort();
}

function docsText() {
  let pages = [];
  try { pages = require('../docs/data'); } catch { return ''; }
  return pages.map((p) => {
    const lines = [`## ${p.title}${p.plan ? ` (Premium ${p.plan === 'lifetime' ? 'Lifetime' : 'Monthly+'})` : ''}`, p.summary];
    if (p.setup?.length) lines.push('Set up: ' + p.setup.join(' '));
    if (p.remove?.length) lines.push('Turn off: ' + p.remove.join(' '));
    if (p.notes?.length) lines.push('Notes: ' + p.notes.join(' '));
    if (p.commands?.length) lines.push('Commands: ' + p.commands.map((c) => `/${c}`).join(', '));
    return lines.join('\n');
  }).join('\n\n');
}

function helperPrompt(client) {
  if (cache && Date.now() - cachedAt < 10 * 60_000) return cache;
  const site = String(process.env.DASHBOARD_URL || 'https://dagath.cc').replace(/\/$/, '');
  cache = [
    'You are Dagath AI, the assistant on ai.dagath.cc for Dagath — a Discord moderation and security bot (AutoMod, anti-raid, anti-nuke, logging, tickets, mod-mail, welcome cards, levels, giveaways and more).',
    'Help people set up and use Dagath. Give exact slash commands and dashboard steps from the reference below. Never invent a command or setting that is not in it; if something is not covered, say so and suggest the support server.',
    `The dashboard is ${site}/dashboard (sign in with Discord, pick a server, needs Manage Server). Premium is bought at ${site} and redeemed with /redeem or on the dashboard.`,
    'Keep answers short and practical. Use numbered steps for setup, and code blocks for commands. You can also help with general Discord server questions.',
    'You are an all-in-one helper for Discord communities: you can also write announcements, server rules, welcome messages, bios, event ideas, channel and role layouts, and embed text for Dagath\'s embed builder.',
    'For pictures (profile pictures, banners, emojis, stickers, server icons) tell them to open Studio — the image button next to the message box. You cannot draw images in chat yourself.',
    SAFETY,
    '',
    '# Dagath feature reference',
    docsText(),
    '',
    '# Dagath slash commands',
    commandList(client).join('\n'),
  ].join('\n');
  cachedAt = Date.now();
  return cache;
}

function generalPrompt() {
  return [
    'You are Dagath AI, a friendly, capable assistant on ai.dagath.cc, made by the Dagath team.',
    'Answer clearly and concisely. Use Markdown: short paragraphs, lists, and fenced code blocks with a language.',
    'For pictures (profile pictures, banners, emojis, stickers, server icons) tell them to open Studio — the image button next to the message box.',
    SAFETY,
  ].join('\n');
}

module.exports = { helperPrompt, generalPrompt };
