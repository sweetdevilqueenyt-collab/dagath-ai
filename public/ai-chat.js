// ai.dagath.cc/chat — the Dagath AI app. No framework, no build step.
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('en-US');
  const icon = (id) => `<svg class="i" aria-hidden="true"><use href="#${id}"/></svg>`;
  const day = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  const S = {
    cfg: null, me: null, chat: null, chatId: null, mode: 'helper', model: null,
    project: null, search: '', files: [], streaming: null, studio: null,
  };

  /* ------------------------------------------------------------ helpers */
  let tt;
  function toast(msg, kind = '') { const t = $('#toast'); t.textContent = msg; t.className = `toast up ${kind}`; clearTimeout(tt); tt = setTimeout(() => { t.className = 'toast'; }, 3800); }

  async function api(path, body) {
    const r = await fetch(path, body === undefined ? { credentials: 'same-origin' } : { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (r.status === 401) { location.href = '/login'; throw new Error('Signed out'); }
    let data = {};
    try { data = await r.json(); } catch { /* empty */ }
    if (!r.ok) { const e = new Error(data.error || `Something went wrong (${r.status})`); e.data = data; throw e; }
    return data;
  }

  /* ------------------------------------------------------------ markdown (safe: everything is escaped first) */
  function inline(t) {
    return t
      .replace(/`([^`\n]+)`/g, (_, c) => `<code>${c}</code>`)
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
      .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener nofollow">$1</a>')
      .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener nofollow">$2</a>');
  }
  function md(src) {
    const parts = String(src || '').split(/```/);
    let out = '';
    parts.forEach((part, i) => {
      if (i % 2 === 1) {
        const nl = part.indexOf('\n');
        const lang = nl > -1 ? part.slice(0, nl).trim().slice(0, 20) : '';
        const code = nl > -1 ? part.slice(nl + 1) : part;
        out += `<div class="code"><div class="hd"><span>${esc(lang || 'code')}</span><button class="btn sm ghost" data-copycode>Copy</button></div><pre><code>${esc(code.replace(/\n$/, ''))}</code></pre></div>`;
        return;
      }
      out += blocks(part);
    });
    return out;
  }
  function blocks(text) {
    const lines = esc(text).split('\n');
    let html = ''; let list = null; let para = []; let table = [];
    const flushP = () => { if (para.length) { html += `<p>${inline(para.join('<br>'))}</p>`; para = []; } };
    const flushL = () => { if (list) { html += `<${list.t}>${list.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${list.t}>`; list = null; } };
    const flushT = () => {
      if (table.length >= 2 && /^\|?\s*:?-{2,}/.test(table[1])) {
        const row = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
        const head = row(table[0]);
        html += `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${table.slice(2).map((r) => `<tr>${row(r).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      } else if (table.length) para.push(...table);
      table = [];
    };
    for (const raw of lines) {
      const l = raw.trimEnd();
      if (/^\s*\|.*\|\s*$/.test(l)) { flushP(); flushL(); table.push(l.trim()); continue; } else if (table.length) { flushT(); flushP(); }
      let m;
      if (!l.trim()) { flushP(); flushL(); continue; }
      if ((m = /^(#{1,3})\s+(.*)$/.exec(l))) { flushP(); flushL(); html += `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`; continue; }
      if (/^(-{3,}|\*{3,})$/.test(l.trim())) { flushP(); flushL(); html += '<hr>'; continue; }
      if ((m = /^&gt;\s?(.*)$/.exec(l))) { flushP(); flushL(); html += `<blockquote>${inline(m[1])}</blockquote>`; continue; }
      if ((m = /^\s*[-*•]\s+(.*)$/.exec(l))) { flushP(); if (!list || list.t !== 'ul') { flushL(); list = { t: 'ul', items: [] }; } list.items.push(m[1]); continue; }
      if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l))) { flushP(); if (!list || list.t !== 'ol') { flushL(); list = { t: 'ol', items: [] }; } list.items.push(m[1]); continue; }
      flushL(); para.push(l);
    }
    flushT(); flushP(); flushL();
    return html;
  }

  /* ------------------------------------------------------------ models */
  function modelChoices() {
    const st = S.me.status;
    const rank = { free: 0, plus: 1, pro: 2 };
    const house = (S.cfg.models || []).map((m) => ({ ref: m.id, label: m.label, sub: `${m.provider} · ${m.note || ''}`, plan: m.plan, locked: rank[st.plan] < rank[m.plan] }));
    const own = (S.me.byok || []).map((b) => ({ ref: `byok:${b.provider}`, label: b.model, sub: `${b.name} · your key · no limit`, plan: 'byok', locked: false }));
    return { house, own };
  }
  function currentModel() {
    const { house, own } = modelChoices();
    return [...house, ...own].find((m) => m.ref === S.model) || null;
  }
  function pickDefaultModel() {
    const { house, own } = modelChoices();
    const saved = (() => { try { return localStorage.getItem('dai.model'); } catch { return null; } })();
    const ok = (ref) => [...house, ...own].some((m) => m.ref === ref && !m.locked);
    S.model = ok(saved) ? saved : ok(S.me.defaultModel) ? S.me.defaultModel : (house.find((m) => !m.locked) || own[0] || {}).ref || null;
  }
  function renderModelBtn() {
    const m = currentModel();
    $('#modelName').textContent = m ? m.label : 'No models yet';
    $('#modelSub').textContent = m ? `· ${m.plan === 'byok' ? 'your key' : m.sub.split(' · ')[0]}` : '· add a key or ask the owner';
  }
  function renderModelPop() {
    const { house, own } = modelChoices();
    const tag = { free: 'Free', plus: 'Plus', pro: 'Pro' };
    const opt = (m) => `<button class="opt ${m.ref === S.model ? 'on' : ''} ${m.locked ? 'locked' : ''}" role="option" aria-selected="${m.ref === S.model}" data-model="${esc(m.ref)}" ${m.locked ? `data-locked="${esc(m.plan)}"` : ''}>
      <span class="txt"><b>${esc(m.label)}</b><small>${esc(m.sub)}</small></span>
      ${m.locked ? `<span class="badge ${m.plan}">${icon('i-lock')}${tag[m.plan]}</span>` : m.plan !== 'byok' ? `<span class="badge ${m.plan === 'free' ? '' : m.plan}">${tag[m.plan]}</span>` : ''}</button>`;
    $('#modelPop').innerHTML = `${house.length ? `<h4>Dagath models</h4>${house.map(opt).join('')}` : '<p style="padding:10px;color:var(--dim);font-size:13px">No Dagath models are switched on yet.</p>'}
      <h4>Your keys</h4>${own.length ? own.map(opt).join('') : ''}
      <button class="opt" data-open="keys"><span class="txt"><b>${icon('i-plus')} Add your own key</b><small>Any of 10 providers, no daily limit</small></span></button>`;
  }

  /* ------------------------------------------------------------ sidebar */
  function renderSide() {
    const st = S.me.status;
    // project chips
    const projects = S.me.projects || [];
    $('#projFilter').innerHTML = projects.length ? [`<button class="chip ${!S.project ? 'on' : ''}" data-proj="">All</button>`, ...projects.map((p) => `<button class="chip ${S.project === p.id ? 'on' : ''}" data-proj="${esc(p.id)}">${esc(p.name)}</button>`)].join('') : '';
    // chat list
    const q = S.search.toLowerCase();
    const list = (S.me.chats || []).filter((c) => (!S.project || c.projectId === S.project) && (!q || c.title.toLowerCase().includes(q)));
    const now = Date.now();
    const group = (c) => { const d = (now - new Date(c.updatedAt).getTime()) / 86_400_000; return d < 1 ? 'Today' : d < 7 ? 'This week' : d < 30 ? 'This month' : 'Older'; };
    let html = ''; let last = null;
    for (const c of list) {
      const g = group(c);
      if (g !== last) { html += `<div class="side-group">${g}</div>`; last = g; }
      html += `<div class="citem ${c.id === S.chatId ? 'on' : ''}" role="listitem"><button class="t" data-chat="${esc(c.id)}" title="${esc(c.title)}">${esc(c.title)}</button><button class="iconbtn" data-chatmenu="${esc(c.id)}" aria-label="Options for ${esc(c.title)}">${icon('i-dots')}</button></div>`;
    }
    $('#chatList').innerHTML = html || `<div class="empty-list">${q ? 'No chats match.' : 'Your chats will show up here.'}</div>`;
    // usage
    const pct = st.daily ? Math.min(100, Math.round((st.used / st.daily) * 100)) : 0;
    const src = st.source === 'premium-lifetime' ? ' · Premium Lifetime perk' : st.source === 'owner' ? ' · owner' : '';
    $('#usage').innerHTML = `<div class="row"><span class="badge ${st.plan === 'free' ? '' : st.plan}">${esc(st.name)}</span><span>${num(st.used)} / ${num(st.daily)} today</span></div>
      <div class="bar"><i class="${pct >= 100 ? 'full' : pct >= 80 ? 'warn' : ''}" style="width:${pct}%"></i></div>
      <small style="color:var(--dim)">${st.until === 'lifetime' ? `For life${src}` : st.until ? `Until ${day(st.until)}${src}` : 'Resets at midnight UTC'}</small>
      ${st.plan !== 'pro' ? `<button class="link" data-open="plans">${st.plan === 'free' ? 'Upgrade to Plus →' : 'Go Pro →'}</button>` : ''}`;
    // avatar
    const a = $('#avatar');
    a.title = S.me.user.name || '';
    a.innerHTML = S.me.user.avatar ? `<img alt="" src="https://cdn.discordapp.com/avatars/${esc(S.me.user.id)}/${esc(S.me.user.avatar)}.png?size=64">` : esc((S.me.user.name || '?').slice(0, 1).toUpperCase());
    // attach button
    $('#attachBtn').title = st.files ? 'Attach text files' : 'Attaching files needs Plus or Pro';
  }

  /* ------------------------------------------------------------ thread */
  const STARTERS = {
    helper: [
      ['Lock down a raid', 'How do I stop raid bots joining my server?'],
      ['Welcome new members', 'Set up a welcome card and an auto-role for new members.'],
      ['Tickets', 'How do I set up a ticket panel for support?'],
      ['Block scam links', 'Turn on the scam and phishing link filter.'],
    ],
    general: [
      ['Write server rules', 'Write clear, friendly rules for a gaming Discord server.'],
      ['Announcement', 'Write an exciting announcement for our server’s first giveaway.'],
      ['Explain code', 'Explain what a Discord webhook is and how to use one.'],
      ['Event ideas', 'Give me 10 fun event ideas for a Discord community.'],
    ],
  };

  function renderWelcome() {
    const show = !S.chat || !S.chat.messages.length;
    $('#welcome').style.display = show ? '' : 'none';
    if (!show) return;
    const name = ((S.me?.user?.name || '').match(/[\p{L}\p{N}_]{2,}/u) || [''])[0];
    $('#hello').textContent = name ? `Hey ${name}, what can I help with?` : 'What can I help with?';
    $('#starters').innerHTML = STARTERS[S.mode].map(([t, p]) => `<button class="starter" data-starter="${esc(p)}"><b>${esc(t)}</b><small>${esc(p)}</small></button>`).join('')
      + '<button class="starter" data-open="studio"><b>Make a picture</b><small>Profile pictures, banners, emojis, stickers and server icons.</small></button>';
  }

  function userBubble(m) {
    const files = (m.files || []).map((f) => `<span class="fchip">${icon('i-clip')}${esc(f.name)}</span>`).join('');
    return `<div class="msg-u">${esc(m.content)}${files ? `<div class="files">${files}</div>` : ''}</div>`;
  }
  function aiBubble(m, i) {
    return `<div class="msg-a" data-i="${i}"><div class="av">D</div><div class="body"><div class="md">${md(m.content)}</div>
      <div class="meta"><button class="iconbtn" data-copy="${i}" aria-label="Copy reply" title="Copy">${icon('i-copy')}</button>${i === S.chat.messages.length - 1 ? `<button class="iconbtn" data-regen aria-label="Try again" title="Try again">${icon('i-redo')}</button>` : ''}<span>${esc(m.model || '')}</span></div></div></div>`;
  }
  function renderThread() {
    renderWelcome();
    const msgs = S.chat ? S.chat.messages : [];
    $('#thread').innerHTML = msgs.map((m, i) => (m.role === 'user' ? userBubble(m) : aiBubble(m, i))).join('');
  }
  const scrollDown = (force) => { const s = $('#scroll'); if (force || s.scrollHeight - s.scrollTop - s.clientHeight < 160) s.scrollTop = s.scrollHeight; };

  async function openChat(id) {
    if (S.streaming) return;
    closeSide();
    if (!id) { S.chat = null; S.chatId = null; renderThread(); renderSide(); $('#input').focus(); return; }
    try {
      const { chat } = await api(`/api/ai/chats/${id}`);
      S.chat = chat; S.chatId = chat.id;
      if (chat.mode) setMode(chat.mode, true);
      const { house, own } = modelChoices();
      if (chat.model && [...house, ...own].some((m) => m.ref === chat.model && !m.locked)) { S.model = chat.model; renderModelBtn(); }
      renderThread(); renderSide(); scrollDown(true);
    } catch (e) { toast(e.message, 'bad'); await refreshMe(); }
  }

  function setMode(mode, quiet) {
    S.mode = mode === 'general' ? 'general' : 'helper';
    $$('.seg button').forEach((b) => { const on = b.dataset.mode === S.mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    renderWelcome();
    if (!quiet && S.chatId) api(`/api/ai/chats/${S.chatId}`, { mode: S.mode }).catch(() => {});
  }

  /* ------------------------------------------------------------ sending */
  function setSending(on) {
    const b = $('#sendBtn');
    b.classList.toggle('stop', on);
    b.innerHTML = icon(on ? 'i-stop' : 'i-up');
    b.setAttribute('aria-label', on ? 'Stop' : 'Send');
  }

  async function send({ regenerate = false, text } = {}) {
    if (S.streaming) { S.streaming.abort(); return; }
    const input = $('#input');
    const message = regenerate ? '' : (text ?? input.value).trim();
    if (!regenerate && !message && !S.files.length) return;
    if (!S.model) { toast('Pick a model first — or add your own key.', 'bad'); openPanel('keys'); return; }
    const m = currentModel();
    if (m && m.locked) { toast(`${m.label} needs ${m.plan === 'pro' ? 'Pro' : 'Plus'}.`, 'bad'); openPanel('plans'); return; }

    const files = S.files.slice();
    if (!regenerate) {
      if (!S.chat) S.chat = { id: null, messages: [] };
      S.chat.messages.push({ role: 'user', content: message, files });
      input.value = ''; autosize(); S.files = []; renderFiles();
    } else if (S.chat && S.chat.messages.length && S.chat.messages[S.chat.messages.length - 1].role === 'assistant') {
      S.chat.messages.pop();
    }
    renderThread();
    const holder = document.createElement('div');
    holder.className = 'msg-a';
    holder.innerHTML = '<div class="av">D</div><div class="body"><div class="md"><span class="thinking"><i></i><i></i><i></i></span></div></div>';
    $('#thread').appendChild(holder);
    scrollDown(true);

    const ac = new AbortController();
    S.streaming = ac; setSending(true);
    let got = ''; let label = ''; let failed = null; let paint = 0;
    const out = $('.md', holder);
    const draw = () => { out.innerHTML = md(got) || '<span class="thinking"><i></i><i></i><i></i></span>'; out.lastElementChild?.classList.add('caret'); scrollDown(); };

    try {
      const r = await fetch('/api/ai/chat', {
        method: 'POST', credentials: 'same-origin', signal: ac.signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chatId: S.chatId, message, model: S.model, mode: S.mode, attachments: files, regenerate, projectId: S.project }),
      });
      if (r.status === 401) { location.href = '/login'; return; }
      if (!r.ok || !(r.headers.get('content-type') || '').includes('text/event-stream')) {
        let d = {}; try { d = await r.json(); } catch { /* */ }
        failed = d; throw new Error(d.error || `Something went wrong (${r.status})`);
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let cut;
        while ((cut = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, cut); buf = buf.slice(cut + 2);
          const ev = /^event: (\w+)/m.exec(chunk)?.[1];
          const dl = /^data: (.*)$/m.exec(chunk)?.[1];
          if (!ev || !dl) continue;
          let data; try { data = JSON.parse(dl); } catch { continue; }
          if (ev === 'meta') {
            label = data.model;
            if (!S.chatId) { S.chatId = data.chatId; S.chat.id = data.chatId; S.chat.title = data.title; }
          } else if (ev === 'delta') {
            got += data.d;
            if (!paint) paint = requestAnimationFrame(() => { paint = 0; draw(); });
          } else if (ev === 'done') {
            if (data.status) S.me.status = data.status;
            if (data.cut) got += '\n\n_(Reached the answer length limit — ask me to continue.)_';
          } else if (ev === 'fail') {
            if (data.status) S.me.status = data.status;
            failed = data; throw new Error(data.error);
          }
        }
      }
    } catch (e) {
      if (e.name === 'AbortError') failed = null;
      else failed = failed || { error: e.message };
    } finally {
      S.streaming = null; setSending(false);
      if (paint) cancelAnimationFrame(paint);
    }

    if (got.trim()) S.chat.messages.push({ role: 'assistant', content: got, model: label });
    renderThread();
    if (failed && failed.error) {
      const box = document.createElement('div');
      box.className = 'msg-err';
      box.innerHTML = `<span>${esc(failed.error)}</span><span style="display:flex;gap:8px">${failed.upgrade ? '<button class="btn sm" data-open="plans">See plans</button>' : ''}<button class="btn sm ghost" data-regen>Try again</button></span>`;
      $('#thread').appendChild(box);
      // the server didn't keep the message if the request was refused outright: put the text back
      if (!S.chatId && !regenerate) { S.chat = null; $('#input').value = message; autosize(); renderThread(); $('#thread').appendChild(box); }
    }
    scrollDown(true);
    refreshMe(true);
  }

  /* ------------------------------------------------------------ files */
  function renderFiles() {
    $('#attached').innerHTML = S.files.map((f, i) => `<span class="fchip">${icon('i-clip')}${esc(f.name)} <button data-unfile="${i}" aria-label="Remove ${esc(f.name)}">×</button></span>`).join('');
  }
  async function addFiles(list) {
    if (!S.me.status.files) { toast('Attaching files needs Plus or Pro.', 'bad'); openPanel('plans'); return; }
    for (const f of [...list]) {
      if (S.files.length >= 3) { toast('Up to 3 files per message.', 'bad'); break; }
      if (f.size > 60_000) { toast(`${f.name} is too big (60 KB max).`, 'bad'); continue; }
      const text = await f.text();
      if (/\u0000/.test(text)) { toast(`${f.name} isn’t a text file.`, 'bad'); continue; }
      S.files.push({ name: f.name, text });
    }
    renderFiles();
  }

  /* ------------------------------------------------------------ panels */
  function openPanel(which, arg) {
    if (!PANELS[which]) return;
    if (which === 'chatmenu') S.menuChat = arg;
    closeSide();
    const p = $('#panel');
    p.className = `panel ${which === 'plans' || which === 'studio' ? 'wide' : ''}`;
    p.innerHTML = PANELS[which](arg);
    $('#veil').classList.add('open');
    (p.querySelector('[data-focus]') || p.querySelector('input, select, button:not([data-close])') || p).focus?.();
    PANEL_INIT[which]?.(p, arg);
  }
  function closePanel() { $('#veil').classList.remove('open'); $('#panel').innerHTML = ''; }
  const head = (title) => `<div class="panel-hd"><h2 id="panelTitle">${title}</h2><button class="iconbtn" data-close aria-label="Close">${icon('i-x')}</button></div>`;

  const PANELS = {
    plans() {
      const st = S.me.status; const c = S.cfg;
      const card = (id, name, price, items, acts) => `<div class="pcard ${st.plan === id ? 'cur' : ''}"><h3>${name}${st.plan === id ? '<span class="badge plus">Your plan</span>' : ''}</h3><div style="font:700 28px var(--display);color:#fff">${price}</div><ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul><div class="acts">${acts}</div></div>`;
      const daily = Object.fromEntries((c.plans || []).map((p) => [p.id, p.daily]));
      const buy = (id) => `${c.store?.[id] ? `<a class="btn sm" href="${esc(c.store[id])}" target="_blank" rel="noopener">Buy a key</a>` : ''}<a class="btn sm ghost" href="${esc(c.store?.shop || 'https://shop.dagath.cc')}" target="_blank" rel="noopener">Use Dagath Credits</a>`;
      const status = st.source === 'premium-lifetime' ? 'You get <b>Plus free</b> because you redeemed a Dagath Premium Lifetime key.'
        : st.source === 'owner' ? 'You’re the owner — Pro for life.'
          : st.until === 'lifetime' ? `You have <b>${esc(st.name)}</b> for life.`
            : st.until ? `You have <b>${esc(st.name)}</b> until <b>${day(st.until)}</b>.${st.plusUntil && st.plan === 'pro' ? ` Plus time waiting after that: until ${day(st.plusUntil)}.` : ''}`
              : 'You’re on the <b>Free</b> plan.';
      return `${head('Plans')}<div class="status-line">${status} Today: ${num(st.used)} / ${num(st.daily)} messages · ${num(st.images.used)} / ${num(st.images.daily)} AI pictures.</div>
        <div class="cards">
          ${card('free', 'Free', '$0', [`${num(daily.free)} messages a day`, 'Free models', 'Dagath Helper mode', 'Text-art pictures'], '')}
          ${card('plus', 'Plus', esc(c.prices?.plus || '$5') + '<small style="font-size:14px;color:var(--dim)"> /mo</small>', [`${num(daily.plus)} messages a day`, 'Faster, smarter models', 'AI pictures, files & projects', 'Free with Premium Lifetime'], buy('plus'))}
          ${card('pro', 'Pro', esc(c.prices?.pro || '$12') + '<small style="font-size:14px;color:var(--dim)"> /mo</small>', [`${num(daily.pro)} messages a day`, 'Premium models', 'More AI pictures', 'Longest answers'], buy('pro'))}
        </div>
        <div class="hr"></div>
        <form id="redeemForm" class="inline"><label class="field">Redeem a key<input id="redeemKey" placeholder="DM-AI-PLUS-XXXX-XXXX" autocomplete="off" spellcheck="false" data-focus></label><button class="btn" type="submit">Redeem</button></form>
        <p>Your time starts when you redeem. Redeeming more of the same plan adds time on top. Want no limit? <a href="#" data-open="keys">Use your own key</a>.</p>`;
    },
    keys() {
      const provs = S.cfg.providers || [];
      const saved = S.me.byok || [];
      return `${head('Your API keys')}<p>Use your own provider key for <b>no daily limit</b> on any plan. Keys are encrypted before they're saved, only ever sent to that provider, and never shown again.</p>
        <div class="list">${saved.map((b) => `<div class="li"><div class="grow"><b>${esc(b.name)}</b><small>${esc(b.model)} · key ending ${esc(b.tail)}</small></div><button class="btn sm ghost" data-usekey="${esc(b.provider)}">Use</button><button class="btn sm danger" data-delkey="${esc(b.provider)}">Remove</button></div>`).join('') || '<div class="li"><div class="grow"><small>No keys saved yet.</small></div></div>'}</div>
        <div class="hr"></div>
        <form id="keyForm" style="display:flex;flex-direction:column;gap:12px">
          <div class="row2"><label class="field">Provider<select id="kProv">${provs.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
          <label class="field">Model name<input id="kModel" placeholder="llama-3.3-70b-versatile" autocomplete="off" spellcheck="false"></label></div>
          <label class="field">API key<input id="kKey" type="password" placeholder="Paste your key" autocomplete="off" spellcheck="false"></label>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><a id="kLink" href="#" target="_blank" rel="noopener" style="font-size:13px">Get a key →</a><button class="btn" type="submit">Save key</button></div>
        </form><p style="font-size:12px">A Together or OpenAI key also lets you make AI pictures in Studio with no daily limit.</p>`;
    },
    projects() {
      if (!S.me.status.projects) return `${head('Projects')}<p>Group your chats into projects (one per server, say). Projects are on <b>Plus</b> and <b>Pro</b>.</p><div><button class="btn" data-open="plans">See plans</button></div>`;
      const list = S.me.projects || [];
      return `${head('Projects')}<p>Pick a project to filter your chats, or use a chat's ⋯ menu to move it into one.</p>
        <div class="list">${list.map((p) => `<div class="li"><div class="grow"><b>${esc(p.name)}</b><small>${(S.me.chats || []).filter((c) => c.projectId === p.id).length} chats</small></div><button class="btn sm ghost" data-proj="${esc(p.id)}" data-close>Open</button><button class="btn sm danger" data-delproj="${esc(p.id)}">Delete</button></div>`).join('') || '<div class="li"><small>No projects yet.</small></div>'}</div>
        <form id="projForm" class="inline"><label class="field">New project<input id="projName" maxlength="40" placeholder="My server" data-focus></label><button class="btn" type="submit">Create</button></form>`;
    },
    settings() {
      return `${head('Settings')}<div class="li"><div class="avatar">${$('#avatar').innerHTML}</div><div class="grow"><b>${esc(S.me.user.name)}</b><small>Signed in with Discord</small></div><a class="btn sm ghost" href="/logout">${icon('i-out')}Log out</a></div>
        <div class="li"><div class="grow"><b>Theme</b><small>Buy themes on shop.dagath.cc — they show here too.</small></div><a class="btn sm ghost" href="${esc(S.cfg.store?.shop || 'https://shop.dagath.cc')}" target="_blank" rel="noopener">Open shop</a></div>
        <div class="li"><div class="grow"><b>Dagath dashboard</b><small>Your servers' settings.</small></div><a class="btn sm ghost" href="${esc(S.cfg.site)}/dashboard" target="_blank" rel="noopener">Open</a></div>
        ${S.cfg.support ? `<div class="li"><div class="grow"><b>Need help?</b><small>Join Dagath Support™.</small></div><a class="btn sm ghost" href="${esc(S.cfg.support)}" target="_blank" rel="noopener">Join</a></div>` : ''}
        <div class="hr"></div>
        <form id="eraseForm" style="display:flex;flex-direction:column;gap:10px"><b style="color:#ffd6db">Delete my data</b><p>Deletes every chat, project, picture, saved key and plan record Dagath AI holds for you. This can't be undone, and any plan time you have left is lost.</p>
          <div class="inline"><label class="field">Type DELETE to confirm<input id="eraseConfirm" autocomplete="off"></label><button class="btn danger" type="submit">Delete everything</button></div></form>`;
    },
    chatmenu(id) {
      const c = (S.me.chats || []).find((x) => x.id === id);
      if (!c) return head('Chat');
      const projects = S.me.projects || [];
      return `${head('Chat options')}<form id="renameForm" class="inline"><label class="field">Name<input id="renameVal" maxlength="80" value="${esc(c.title)}" data-focus></label><button class="btn" type="submit">Save</button></form>
        ${S.me.status.projects ? `<label class="field">Project<select id="moveProj"><option value="">No project</option>${projects.map((p) => `<option value="${esc(p.id)}" ${c.projectId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : ''}
        <div class="hr"></div><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><button class="btn danger" id="delChat">Delete chat</button><button class="btn ghost" data-close>Done</button></div>`;
    },
    studio() {
      return `${head('Studio')}<p>Make profile pictures, banners, emojis, stickers and server icons — at the exact size Discord wants.</p><div id="studioBody"><p>Loading…</p></div>`;
    },
  };

  /* ------------------------------------------------------------ Studio */
  function studioBody() {
    const s = S.studio;
    if (!s) return '<p>Loading…</p>';
    const kinds = s.kinds.map((k) => `<option value="${esc(k.id)}">${esc(k.label)} · ${k.w}×${k.h}</option>`).join('');
    const canAi = s.ai || s.ownKeys.length;
    const aiNote = s.ai ? `${num(s.images.left)} of ${num(s.images.daily)} AI pictures left today` : s.images.daily > 0 ? 'AI pictures aren’t switched on yet' : 'AI pictures are on Plus and Pro';
    return `<div class="seg" role="group" aria-label="How to make it" style="align-self:flex-start;margin-bottom:4px"><button data-smode="ai" class="${S.smode === 'ai' ? 'on' : ''}">AI picture</button><button data-smode="text" class="${S.smode === 'text' ? 'on' : ''}">Text art (free)</button></div>
      <form id="studioForm" style="display:flex;flex-direction:column;gap:12px;margin-top:12px">
        <div class="row2"><label class="field">What to make<select id="sKind">${kinds}</select></label>
        ${S.smode === 'ai' ? `<label class="field">Style<select id="sStyle">${s.styles.map((x) => `<option value="${esc(x)}">${esc(x === 'none' ? 'No style' : x[0].toUpperCase() + x.slice(1))}</option>`).join('')}</select></label>`
    : `<label class="field">Font<select id="sFont">${(s.fonts.length ? s.fonts : ['Default']).map((f) => `<option>${esc(f)}</option>`).join('')}</select></label>`}</div>
        ${S.smode === 'ai' ? `<label class="field">Describe it<input id="sPrompt" maxlength="600" placeholder="a glowing blue wolf with a crimson moon behind it" data-focus></label>
          ${s.ownKeys.length ? `<label class="field">Use<select id="sKey"><option value="">Dagath (${esc(aiNote)})</option>${s.ownKeys.map((k) => `<option value="${esc(k)}">My ${k === 'openai' ? 'OpenAI' : 'Together'} key · no limit</option>`).join('')}</select></label>` : `<p>${esc(aiNote)}.</p>`}`
    : `<div class="row2"><label class="field">Text<input id="sText" maxlength="24" placeholder="${esc((S.me.user.name || 'PHANTOM').toUpperCase().slice(0, 12))}" data-focus></label><label class="field">Colour<input id="sColor" type="color" value="#4584ff" style="padding:4px;height:44px"></label></div><p>${num(s.art.left)} of ${num(s.art.daily)} text-art pictures left today.</p>`}
        <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">${S.smode === 'ai' && !canAi ? '<button type="button" class="btn ghost" data-open="plans">See plans</button>' : ''}<button class="btn" type="submit" id="sGo" ${S.smode === 'ai' && !canAi ? 'disabled' : ''}>Make it</button></div>
      </form>
      <div id="sResult"></div>
      <p style="font-size:12px">Every prompt goes through a safety check first. No sexual content, gore, hate, real people or other people's characters/logos — and every prompt is logged.</p>
      ${s.gallery.length ? `<div class="hr"></div><b>Your pictures</b><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:10px">${s.gallery.map((g) => `<figure style="margin:0;display:flex;flex-direction:column;gap:6px"><a href="${esc(g.url)}" target="_blank" rel="noopener" style="display:block;border-radius:12px;overflow:hidden;background:repeating-conic-gradient(#1a2140 0 25%,#121831 0 50%) 0 0/16px 16px;aspect-ratio:1"><img src="${esc(g.url)}" alt="${esc(g.prompt || g.kind)}" loading="lazy" style="width:100%;height:100%;object-fit:contain"></a><span style="display:flex;gap:4px"><a class="btn sm ghost" style="flex:1" href="${esc(g.url)}?download=1">Save</a><button class="iconbtn" data-delimg="${esc(g.id)}" aria-label="Delete picture">${icon('i-x')}</button></span></figure>`).join('')}</div>` : ''}`;
  }
  async function loadStudio() {
    try { S.studio = await api('/api/ai/studio'); } catch (e) { toast(e.message, 'bad'); }
    if (!S.smode) S.smode = S.studio && (S.studio.ai || S.studio.ownKeys.length) ? 'ai' : 'text';
    const b = $('#studioBody'); if (b) { b.innerHTML = studioBody(); $('[data-focus]', b)?.focus(); }
  }

  const PANEL_INIT = {
    keys(p) {
      const link = () => { const pr = (S.cfg.providers || []).find((x) => x.id === $('#kProv', p).value); $('#kLink', p).href = pr ? pr.keyUrl : '#'; const ph = { groq: 'llama-3.3-70b-versatile', gemini: 'gemini-2.5-flash', openrouter: 'deepseek/deepseek-chat-v3-0324:free', cerebras: 'llama-3.3-70b', mistral: 'mistral-small-latest', openai: 'gpt-4.1-mini', anthropic: 'claude-sonnet-4-5', deepseek: 'deepseek-chat', together: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', xai: 'grok-3-mini' }; $('#kModel', p).placeholder = ph[$('#kProv', p).value] || 'model name'; };
      $('#kProv', p).addEventListener('change', link); link();
    },
    studio() { loadStudio(); },
  };

  /* ------------------------------------------------------------ side drawer (phones) */
  const closeSide = () => { $('#side').classList.remove('open'); $('#scrim').classList.remove('open'); };

  /* ------------------------------------------------------------ load */
  async function refreshMe(quiet) {
    try { S.me = await api('/api/ai/me'); } catch (e) { if (!quiet) toast(e.message, 'bad'); return; }
    const cls = S.me.looks?.theme;
    document.documentElement.className = cls && /^dgt-[a-z]+$/.test(cls) ? cls : '';
    renderSide();
    if (!S.model || !currentModel() || currentModel().locked) pickDefaultModel();
    renderModelBtn();
  }

  function autosize() { const t = $('#input'); t.style.height = 'auto'; t.style.height = `${Math.min(220, t.scrollHeight)}px`; }

  async function boot() {
    try { S.cfg = await api('/api/ai/config'); } catch (e) { toast('Couldn’t load Dagath AI. Refresh to try again.', 'bad'); return; }
    await refreshMe();
    if (!S.me) return;
    renderThread();
    const h = location.hash.replace('#', '');
    if (PANELS[h] && h !== 'chatmenu') openPanel(h);
    else $('#input').focus();
  }

  /* ------------------------------------------------------------ events */
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('button, a');
    if (!t) { if (!e.target.closest('.picker')) $('#modelPop').classList.remove('open'); return; }
    const d = t.dataset;

    if (t.id === 'modelBtn') { renderModelPop(); const pop = $('#modelPop'); pop.classList.toggle('open'); t.setAttribute('aria-expanded', pop.classList.contains('open')); return; }
    if (d.model) {
      if (d.locked) { $('#modelPop').classList.remove('open'); toast(`That model needs ${d.locked === 'pro' ? 'Pro' : 'Plus'}.`); openPanel('plans'); return; }
      S.model = d.model; try { localStorage.setItem('dai.model', d.model); } catch { /* private mode */ }
      renderModelBtn(); $('#modelPop').classList.remove('open');
      if (S.chatId) api(`/api/ai/chats/${S.chatId}`, { model: S.model }).catch(() => {});
      return;
    }
    if (!t.closest('.picker')) $('#modelPop').classList.remove('open');

    if (d.open) { e.preventDefault(); openPanel(d.open); return; }
    if (d.close !== undefined) { if (d.proj === undefined) { closePanel(); return; } closePanel(); }
    if (d.mode) { setMode(d.mode); return; }
    if (d.chat) { openChat(d.chat); return; }
    if (d.chatmenu) { openPanel('chatmenu', d.chatmenu); return; }
    if (d.proj !== undefined) { S.project = d.proj || null; renderSide(); return; }
    if (d.starter) { send({ text: d.starter }); return; }
    if (d.regen !== undefined) { send({ regenerate: true }); return; }
    if (d.copy) { const m = S.chat?.messages[Number(d.copy)]; if (m) { navigator.clipboard?.writeText(m.content).then(() => toast('Copied.', 'good'), () => toast('Couldn’t copy.', 'bad')); } return; }
    if (d.copycode !== undefined) { const code = t.closest('.code').querySelector('code').textContent; navigator.clipboard?.writeText(code).then(() => { t.textContent = 'Copied'; setTimeout(() => { t.textContent = 'Copy'; }, 1500); }, () => toast('Couldn’t copy.', 'bad')); return; }
    if (d.unfile) { S.files.splice(Number(d.unfile), 1); renderFiles(); return; }
    if (d.usekey) { S.model = `byok:${d.usekey}`; renderModelBtn(); closePanel(); toast('Using your key — no daily limit.', 'good'); return; }
    if (d.delkey) { try { const r = await api('/api/ai/byok/delete', { provider: d.delkey }); S.me.byok = r.byok; if (S.model === `byok:${d.delkey}`) pickDefaultModel(); renderModelBtn(); openPanel('keys'); toast('Key removed.', 'good'); } catch (err) { toast(err.message, 'bad'); } return; }
    if (d.delproj) { try { await api(`/api/ai/projects/${d.delproj}/delete`, {}); if (S.project === d.delproj) S.project = null; await refreshMe(true); openPanel('projects'); } catch (err) { toast(err.message, 'bad'); } return; }
    if (d.smode) { S.smode = d.smode; $('#studioBody').innerHTML = studioBody(); return; }
    if (d.delimg) { try { await api(`/api/ai/images/${d.delimg}/delete`, {}); await loadStudio(); } catch (err) { toast(err.message, 'bad'); } return; }
    if (t.id === 'delChat') {
      const id = S.menuChat;
      try { await api(`/api/ai/chats/${id}/delete`, {}); if (S.chatId === id) { S.chat = null; S.chatId = null; renderThread(); } closePanel(); await refreshMe(true); toast('Chat deleted.', 'good'); } catch (err) { toast(err.message, 'bad'); }
      return;
    }
    if (t.id === 'newChat') { openChat(null); return; }
    if (t.id === 'attachBtn') { if (!S.me.status.files) { toast('Attaching files needs Plus or Pro.'); openPanel('plans'); return; } $('#file').click(); return; }
    if (t.id === 'menuBtn') { $('#side').classList.add('open'); $('#scrim').classList.add('open'); }
  });


  document.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.id === 'form') { send(); return; }
    const btn = f.querySelector('button[type="submit"]');
    const busy = (on) => { if (btn) btn.disabled = on; };
    try {
      busy(true);
      if (f.id === 'redeemForm') {
        const r = await api('/api/ai/redeem', { key: $('#redeemKey').value });
        S.me.status = r.status; toast(`${r.plan === 'pro' ? 'Pro' : 'Plus'} is on${r.until === 'lifetime' ? ' for life' : ` until ${day(r.until)}`}!`, 'good');
        await refreshMe(true); openPanel('plans');
      } else if (f.id === 'keyForm') {
        const prov = $('#kProv').value;
        const r = await api('/api/ai/byok', { provider: prov, key: $('#kKey').value, model: $('#kModel').value || $('#kModel').placeholder });
        S.me.byok = r.byok; S.model = `byok:${prov}`; renderModelBtn(); openPanel('keys'); toast('Key saved — you’re using it now.', 'good');
      } else if (f.id === 'projForm') {
        await api('/api/ai/projects', { name: $('#projName').value }); await refreshMe(true); openPanel('projects');
      } else if (f.id === 'renameForm') {
        await api(`/api/ai/chats/${S.menuChat}`, { title: $('#renameVal').value }); if (S.chat && S.chatId === S.menuChat) S.chat.title = $('#renameVal').value; await refreshMe(true); closePanel();
      } else if (f.id === 'eraseForm') {
        await api('/api/ai/erase', { confirm: $('#eraseConfirm').value.trim() }); location.href = '/';
      } else if (f.id === 'studioForm') {
        const res = $('#sResult');
        res.innerHTML = '<div class="status-line"><span class="thinking"><i></i><i></i><i></i></span> Making it… AI pictures take about 10–30 seconds.</div>';
        const body = S.smode === 'ai'
          ? { mode: 'ai', kind: $('#sKind').value, style: $('#sStyle').value, prompt: $('#sPrompt').value, useKey: $('#sKey')?.value || null }
          : { mode: 'text', kind: $('#sKind').value, text: $('#sText').value || $('#sText').placeholder, color: $('#sColor').value, font: $('#sFont').value };
        try {
          const r = await api('/api/ai/studio', body);
          S.studio = r.studio;
          const keep = { kind: body.kind };
          $('#studioBody').innerHTML = studioBody();
          $('#sKind').value = keep.kind;
          $('#sResult').innerHTML = `<div class="status-line" style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><img src="${esc(r.image.url)}" alt="Your new picture" style="max-height:160px;max-width:100%;border-radius:12px;background:repeating-conic-gradient(#1a2140 0 25%,#121831 0 50%) 0 0/16px 16px"><span style="display:flex;flex-direction:column;gap:8px"><b>Done!</b><a class="btn sm" href="${esc(r.image.url)}?download=1">Save picture</a></span></div>`;
        } catch (err) {
          $('#sResult').innerHTML = `<div class="msg-err"><span>${esc(err.message)}</span>${err.data?.upgrade ? '<button class="btn sm" type="button" data-open="plans">See plans</button>' : ''}</div>`;
        }
      }
    } catch (err) { toast(err.message, 'bad'); } finally { busy(false); }
  });

  document.addEventListener('change', async (e) => {
    if (e.target.id === 'file') { await addFiles(e.target.files); e.target.value = ''; }
    if (e.target.id === 'moveProj') { try { await api(`/api/ai/chats/${S.menuChat}`, { projectId: e.target.value || null }); await refreshMe(true); toast('Moved.', 'good'); } catch (err) { toast(err.message, 'bad'); } }
  });

  $('#input').addEventListener('input', autosize);
  $('#input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) { e.preventDefault(); send(); } });
  $('#input').addEventListener('paste', (e) => { const fl = e.clipboardData?.files; if (fl && fl.length) { e.preventDefault(); addFiles(fl); } });
  $('#search').addEventListener('input', (e) => { S.search = e.target.value; renderSide(); });
  $('#scrim').addEventListener('click', closeSide);
  $('#veil').addEventListener('click', (e) => { if (e.target.id === 'veil') closePanel(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if ($('#veil').classList.contains('open')) closePanel(); else { $('#modelPop').classList.remove('open'); closeSide(); } } });
  // drag & drop files onto the chat
  $('.main').addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  $('.main').addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } });

  boot();
})();
