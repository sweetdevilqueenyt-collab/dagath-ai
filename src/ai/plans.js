// src/ai/plans.js — Dagath AI (ai.dagath.cc): plans, providers and the model list.
//
// Plans
//   free   everyone signed in with Discord
//   plus   a DM-AI-PLUS key, Dagath Credits on shop.dagath.cc, or FREE for anyone who redeemed a
//          Dagath Premium Lifetime key
//   pro    a DM-AI-PRO key or Dagath Credits
//   Your own key (BYOK) works on every plan, with no daily limit — the person pays their provider.
//
// Models
//   Each model below only shows up when its provider's key is set in .env (GROQ_API_KEY, …), so you can
//   start with one free provider and add more later. Model names change over time: if a provider
//   retires one, edit its `model` here and restart. `plan` is the lowest plan that may use it.

const PLANS = {
  free: { id: 'free', name: 'Free', rank: 0, daily: num('AI_FREE_DAILY', 40), images: num('AI_FREE_IMAGES', 0), textArt: 20, maxOut: 1200, files: false, projects: false },
  plus: { id: 'plus', name: 'Plus', rank: 1, daily: num('AI_PLUS_DAILY', 300), images: num('AI_PLUS_IMAGES', 15), textArt: 100, maxOut: 2500, files: true, projects: true },
  pro: { id: 'pro', name: 'Pro', rank: 2, daily: num('AI_PRO_DAILY', 1000), images: num('AI_PRO_IMAGES', 50), textArt: 300, maxOut: 4000, files: true, projects: true },
};

function num(env, fallback) {
  const n = Number(process.env[env]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

// Every provider speaks the OpenAI chat-completions format at these addresses.
// `env` = the key Dagath uses for its own plans. BYOK users paste their own key for the same address.
const PROVIDERS = {
  groq: { name: 'Groq', base: 'https://api.groq.com/openai/v1', env: 'GROQ_API_KEY', keyUrl: 'https://console.groq.com/keys' },
  gemini: { name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', env: 'GEMINI_API_KEY', keyUrl: 'https://aistudio.google.com/apikey' },
  openrouter: { name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', env: 'OPENROUTER_API_KEY', keyUrl: 'https://openrouter.ai/keys' },
  cerebras: { name: 'Cerebras', base: 'https://api.cerebras.ai/v1', env: 'CEREBRAS_API_KEY', keyUrl: 'https://cloud.cerebras.ai' },
  mistral: { name: 'Mistral', base: 'https://api.mistral.ai/v1', env: 'MISTRAL_API_KEY', keyUrl: 'https://console.mistral.ai/api-keys' },
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY', keyUrl: 'https://platform.openai.com/api-keys' },
  anthropic: { name: 'Anthropic (Claude)', base: 'https://api.anthropic.com/v1', env: 'ANTHROPIC_API_KEY', keyUrl: 'https://console.anthropic.com/settings/keys' },
  deepseek: { name: 'DeepSeek', base: 'https://api.deepseek.com/v1', env: 'DEEPSEEK_API_KEY', keyUrl: 'https://platform.deepseek.com/api_keys' },
  together: { name: 'Together AI', base: 'https://api.together.xyz/v1', env: 'TOGETHER_API_KEY', keyUrl: 'https://api.together.xyz/settings/api-keys' },
  xai: { name: 'xAI (Grok)', base: 'https://api.x.ai/v1', env: 'XAI_API_KEY', keyUrl: 'https://console.x.ai' },
};

// Dagath's own models (used on Free / Plus / Pro). Free tiers first.
const MODELS = [
  { id: 'llama-70b', label: 'Llama 3.3 70B', provider: 'groq', model: 'llama-3.3-70b-versatile', plan: 'free', note: 'Fast, all-round' },
  { id: 'llama-8b', label: 'Llama 3.1 8B', provider: 'groq', model: 'llama-3.1-8b-instant', plan: 'free', note: 'Instant replies' },
  { id: 'gemini-flash', label: 'Gemini 2.5 Flash', provider: 'gemini', model: 'gemini-2.5-flash', plan: 'free', note: 'Long answers' },
  { id: 'deepseek-free', label: 'DeepSeek V3', provider: 'openrouter', model: 'deepseek/deepseek-chat-v3-0324:free', plan: 'free', note: 'Free via OpenRouter' },
  { id: 'gpt-oss', label: 'GPT-OSS 120B', provider: 'groq', model: 'openai/gpt-oss-120b', plan: 'plus', note: 'Smart and fast' },
  { id: 'cerebras-llama', label: 'Llama 3.3 70B Turbo', provider: 'cerebras', model: 'llama-3.3-70b', plan: 'plus', note: 'Fastest' },
  { id: 'mistral-medium', label: 'Mistral Medium', provider: 'mistral', model: 'mistral-medium-latest', plan: 'plus', note: 'Balanced' },
  { id: 'gemini-pro', label: 'Gemini 2.5 Pro', provider: 'gemini', model: 'gemini-2.5-pro', plan: 'pro', note: 'Deep thinking' },
  { id: 'gpt-premium', label: 'GPT-4.1', provider: 'openrouter', model: 'openai/gpt-4.1', plan: 'pro', note: 'Premium' },
  { id: 'claude-premium', label: 'Claude Sonnet', provider: 'openrouter', model: 'anthropic/claude-sonnet-4.5', plan: 'pro', note: 'Premium' },
];

// Self-hosting or testing: AI_BASE_<PROVIDER>=https://… points a provider somewhere else (e.g. a local proxy).
for (const [id, p] of Object.entries(PROVIDERS)) {
  const o = process.env[`AI_BASE_${id.toUpperCase()}`];
  if (o) p.base = o.replace(/\/$/, '');
}

const hasKey = (provider) => Boolean(String(process.env[PROVIDERS[provider]?.env] || '').trim());

/** Models that can actually run right now (their provider key is set). */
const available = () => MODELS.filter((m) => hasKey(m.provider));
const model = (id) => available().find((m) => m.id === id) || null;
const planOf = (id) => PLANS[id] || PLANS.free;
const allows = (planId, m) => planOf(planId).rank >= planOf(m.plan).rank;

/** The best model this plan can use, for a new chat. */
function defaultModel(planId) {
  const list = available().filter((m) => allows(planId, m));
  return list.find((m) => m.plan === 'free') || list[0] || null;
}

module.exports = { PLANS, PROVIDERS, MODELS, available, model, planOf, allows, defaultModel, hasKey };
