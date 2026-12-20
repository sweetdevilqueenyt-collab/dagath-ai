// src/ai/providers.js — talk to any OpenAI-compatible chat API and stream the answer back.
//
// stream({ base, key, model, messages, maxTokens, signal, onDelta }) → { text, usage, finish }
// Throws an Error whose .friendly says, in plain words, what went wrong (bad key, rate limit, …).

const plans = require('./plans');

function friendly(status, bodyText, providerName) {
  let msg = '';
  try { const j = JSON.parse(bodyText); msg = j.error?.message || j.message || (Array.isArray(j) && j[0]?.error?.message) || ''; } catch { msg = String(bodyText || '').slice(0, 200); }
  if (status === 401 || status === 403) return `${providerName} turned the key down. Check the API key is right and still active.`;
  if (status === 404) return `${providerName} doesn’t know that model. Check the model name.`;
  if (status === 429) return `${providerName} is busy or the free limit was hit. Try again in a minute, or pick another model.`;
  if (status === 402) return `${providerName} says the account is out of credit.`;
  if (status >= 500) return `${providerName} is having trouble right now. Try another model.`;
  return msg ? `${providerName}: ${String(msg).slice(0, 200)}` : `${providerName} refused the request (${status}).`;
}

async function stream({ provider, key, model, messages, maxTokens = 1500, signal, onDelta }) {
  const p = plans.PROVIDERS[provider];
  if (!p) throw Object.assign(new Error('unknown provider'), { friendly: 'That provider isn’t supported.' });
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${key}` };
  if (provider === 'openrouter') { headers['http-referer'] = 'https://ai.dagath.cc'; headers['x-title'] = 'Dagath AI'; }
  if (provider === 'anthropic') { headers['x-api-key'] = key; headers['anthropic-version'] = '2023-06-01'; }

  let res;
  try {
    res = await fetch(`${p.base}/chat/completions`, {
      method: 'POST', headers, signal,
      body: JSON.stringify({ model, messages, stream: true, max_tokens: maxTokens, temperature: 0.7 }),
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw Object.assign(new Error(err.message), { friendly: `Couldn’t reach ${p.name}. Try again in a moment.` });
  }
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => '');
    throw Object.assign(new Error(`${p.name} ${res.status}`), { friendly: friendly(res.status, t, p.name), status: res.status });
  }

  const decoder = new TextDecoder();
  let buf = '';
  let text = '';
  let usage = null;
  let finish = null;
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      let j;
      try { j = JSON.parse(data); } catch { continue; }
      if (j.error) throw Object.assign(new Error('stream error'), { friendly: `${p.name}: ${String(j.error.message || 'error').slice(0, 200)}` });
      const c = j.choices && j.choices[0];
      const d = c?.delta?.content;
      if (d) { text += d; onDelta(d); }
      if (c?.finish_reason) finish = c.finish_reason;
      if (j.usage) usage = j.usage;
    }
  }
  return { text, usage, finish };
}

module.exports = { stream, friendly };
