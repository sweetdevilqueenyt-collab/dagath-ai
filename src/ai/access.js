// src/ai/access.js — which plan someone is on right now, and why.
//
//   pro      an active Pro plan (key or credits) — or the bot owner
//   plus     an active Plus plan — or a Dagath Premium LIFETIME key they redeemed (on a server where it's still on)
//   free     everyone else

const store = require('./store');
const plans = require('./plans');

function ownerIds() {
  const ids = new Set(String(process.env.OWNER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean));
  if (process.env.BOT_OWNER_ID) ids.add(process.env.BOT_OWNER_ID);
  return ids;
}

/** Servers where this person redeemed a Lifetime Dagath Premium key that is still active. */
function lifetimePremiumGuilds(userId) {
  let premium;
  try { premium = require('../premium/manager'); } catch { return []; }
  const out = [];
  for (const [guildId, g] of Object.entries(premium.guilds.data || {})) {
    if (!g || g.redeemedBy !== userId) continue;
    const s = premium.getGuildPremium(guildId);
    if (s.active && s.tier === 'lifetime') out.push(guildId);
  }
  return out;
}

function status(userId) {
  const u = store.user(userId);
  const pro = u.plans.pro;
  const plus = u.plans.plus;
  let plan = 'free';
  let source = null;
  let until = null;

  if (ownerIds().has(userId)) { plan = 'pro'; source = 'owner'; until = 'lifetime'; }
  else if (store.activeUntil(pro)) { plan = 'pro'; source = 'plan'; until = pro; }
  else if (store.activeUntil(plus)) { plan = 'plus'; source = 'plan'; until = plus; }
  else if (lifetimePremiumGuilds(userId).length) { plan = 'plus'; source = 'premium-lifetime'; until = 'lifetime'; }

  const p = plans.planOf(plan);
  const use = store.usage(userId);
  const used = use.count;
  return {
    plan, name: p.name, source, until,
    daily: p.daily, used, left: Math.max(0, p.daily - used),
    files: p.files, projects: p.projects, maxOut: p.maxOut,
    images: { daily: p.images, used: use.images, left: Math.max(0, p.images - use.images) },
    art: { daily: p.textArt, used: use.art, left: Math.max(0, p.textArt - use.art) },
    // Time still waiting under a lower plan while Pro is on — shown on the Plans page.
    plusUntil: store.activeUntil(plus) ? plus : null,
    proUntil: store.activeUntil(pro) ? pro : null,
  };
}

module.exports = { status, lifetimePremiumGuilds, ownerIds };
