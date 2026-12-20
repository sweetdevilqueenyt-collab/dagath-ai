// src/ai/helper.js — the system prompts. "Dagath Helper" mode is taught every feature page from /docs
// (src/docs/data.js) and the bot's live command list, so it answers with real commands and dashboard steps.

const SAFETY = [
  'Safety rules you always follow: never ask for or repeat tokens, passwords or API keys; never help raid, nuke, spam, dox, harass or scam a server or a person;',
  'never write sexual content or anything sexual involving minors; never help get around Discord\'s Terms of Service or another bot\'s protections;',
  'if someone seems to be in danger or talks about hurting themselves, be kind and point them to local emergency services or a crisis line.',
].join(' ');

const STOP = new Set('the a an and or to of in on for with my me i is it how do does can what why when where which you your our we this that be are was set up use get make dagath bot server discord please help'.split(' '));
const words = (t) => String(t || '').toLowerCase().match(/[a-z0-9-]{3,}/g)?.filter((w) => !STOP.has(w)) || [];

function commandList(client) {
  const out = [];
  for (const c of client?.commands?.values?.() || []) {
    if (!c?.data || c.ownerOnly || c.staffOnly || c.remoteOnly) continue;
    const j = typeof c.data.toJSON === 'function' ? c.data.toJSON() : c.data;
    if (!j?.name) continue;
    const subs = (j.options || []).filter((o) => o.type === 1 || o.type === 2).map((o) => o.name);
    out.push({ name: j.name, subs, desc: String(j.description || '').slice(0, 80) });
  }
  return out.sort((x, y) => x.name.localeCompare(y.name));
}

function pages() { try { return require('../docs/data'); } catch { return []; } }

function pageText(p) {
  const lines = [`## ${p.title}${p.plan ? ` (Premium ${p.plan === 'lifetime' ? 'Lifetime' : 'Monthly+'})` : ''}`, p.summary];
  if (p.setup?.length) lines.push('Set up: ' + p.setup.join(' '));
  if (p.remove?.length) lines.push('Turn off: ' + p.remove.join(' '));
  if (p.notes?.length) lines.push('Notes: ' + p.notes.join(' '));
  if (p.commands?.length) lines.push('Commands: ' + p.commands.map((c) => `/${c}`).join(', '));
  return lines.join('\n');
}

/** The few /docs pages that best match the conversation — keeps each request small enough for free model tiers. */
function relevantPages(question, max = 4) {
  const q = words(question);
  const all = pages();
  if (!all.length) return [];
  const scored = all.map((p) => {
    const title = p.title.toLowerCase();
    const kw = (p.keywords || []).join(' ').toLowerCase();
    const body = [p.summary, ...(p.setup || []), ...(p.notes || [])].join(' ').toLowerCase();
    const cmds = (p.commands || []).join(' ').toLowerCase();
    let s = 0;
    for (const w of q) {
      if (title.includes(w)) s += 6;
      if (kw.includes(w)) s += 4;
      if (cmds.includes(w)) s += 3;
      if (body.includes(w)) s += 1;
    }
    return { p, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, max).map((x) => x.p);
  return scored.length ? scored : all.slice(0, 2); // nothing matched: Getting Started + Dashboard
}

/** @param question the latest user message (plus a little earlier context) — picks which docs to include. */
function helperPrompt(client, question = '') {
  const site = String(process.env.DASHBOARD_URL || 'https://dagath.cc').replace(/\/$/, '');
  const picked = relevantPages(question);
  const cmds = commandList(client);
  const mentioned = new Set(picked.flatMap((p) => p.commands || []));
  const detail = cmds.filter((c) => mentioned.has(c.name) || words(question).some((w) => c.name.includes(w))).slice(0, 25)
    .map((c) => `/${c.name}${c.subs.length ? ` [${c.subs.join(', ')}]` : ''} — ${c.desc}`);
  return [
    'You are Dagath AI, the assistant on ai.dagath.cc for Dagath — a Discord moderation and security bot (AutoMod, anti-raid, anti-nuke, logging, tickets, mod-mail, welcome cards, levels, giveaways and more).',
    'Help people set up and use Dagath. Give exact slash commands and dashboard steps from the reference below. Never invent a command, subcommand or setting that is not in it; if something is not covered, say so and suggest the support server.',
    `The dashboard is ${site}/dashboard (sign in with Discord, pick a server, needs Manage Server). Every feature can also be found with /docs.`,
    'Keep answers short and practical: numbered steps, and code blocks for commands. Do not use HTML tags.',
    'You also help with anything for Discord communities: announcements, rules, welcome messages, bios, event ideas, channel and role layouts.',
    'For pictures (profile pictures, banners, emojis, stickers, server icons) tell them to open Studio — the picture button next to the message box.',
    SAFETY,
    '',
    '# Relevant Dagath docs',
    picked.map(pageText).join('\n\n'),
    '',
    '# Related commands',
    detail.join('\n') || '(none matched — check the full list below)',
    '',
    '# All Dagath commands',
    cmds.map((c) => `/${c.name}`).join(' '),
  ].join('\n');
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
