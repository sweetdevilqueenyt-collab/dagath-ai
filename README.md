# Dagath AI

A free, open-source AI assistant for Discord communities — the code behind **[ai.dagath.cc](https://ai.dagath.cc)**.

- **Chat** with free and premium models from Groq, Gemini, OpenRouter, Cerebras, Mistral and more — streamed, saved, with projects.
- **Dagath Helper mode** — knows Dagath's commands and dashboard (when run inside the Dagath bot).
- **Bring your own key** for 10 providers, encrypted at rest, with no daily limit.
- **Studio** — profile pictures, banners, emojis, stickers and server icons at Discord's exact sizes (text art for free, AI pictures with Cloudflare Workers AI — free — Together FLUX or OpenAI).
- **Safety first** — every picture prompt is filtered before it's sent anywhere (sexual content, anything suggestive involving minors, gore, hate, self-harm, real-person deepfakes, other people's characters/logos), plus OpenAI moderation when a key is set. Every prompt is logged.
- **Plans** — Free, Plus and Pro with daily limits, redeemable keys (`DM-AI-PLUS-XXXX-XXXX`), and a store webhook for Sell.app / SellAuth.
- Plain Node.js, no framework, no build step, no database — JSON files in `data/`.

## Run it

```bash
git clone https://github.com/sweetdevilqueenyt-collab/dagath-ai.git
cd dagath-ai && npm install
cp .env.example .env    # fill in Discord login + at least one AI key
npm start               # → http://localhost:3000
```

1. Discord Developer Portal → your app → OAuth2: copy the **Client ID** and **Client Secret** into `.env`, and add the redirect `http://localhost:3000/callback` (or `<AI_URL>/callback`).
2. Put 32+ random characters in `DASHBOARD_SECRET` and `AI_SECRET` (`openssl rand -hex 32`).
3. Add at least one model key — **Groq** is free and fastest to set up.

Models only show up when their provider key is set. Edit `src/ai/plans.js` to change models, limits or plans.

## Layout

```
server.js              standalone web server (on ai.dagath.cc the Dagath bot serves the same routes)
src/dashboard/aiSite.js  every route: pages, login, chat stream, Studio, keys, store webhook
src/ai/plans.js        plans, providers, model list
src/ai/store.js        keys, plan time, usage, chats, projects, encrypted provider keys
src/ai/access.js       which plan someone is on
src/ai/providers.js    streaming client for any OpenAI-compatible API
src/ai/helper.js       system prompts + safety rules
src/ai/images.js       Studio: safety filter, image providers, Discord sizing, background removal
public/                landing page + chat app (vanilla JS/CSS)
```

## Keys

Mint Plus/Pro keys from Node:

```bash
node -e "console.log(require('./src/ai/store').mintKeys({ plan: 'plus', days: 30, amount: 1 }))"
```
People redeem them in the app under **Plans**. Time stacks and starts when redeemed.

## License

MIT — see [LICENSE](LICENSE). Made by PhantomAshMC & Slushie Princess. Not affiliated with Discord Inc.
