// ai.dagath.cc landing page — fills in live numbers (plans, prices, model count) and swaps the
// login button for "Open chat" when you're already signed in. Works fine if any call fails.
(() => {
  const $ = (s) => document.querySelector(s);
  const set = (el, text) => { if (el && text != null) el.textContent = text; };

  fetch('/api/ai/config', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((c) => {
    if (!c) return;
    if (c.models && c.models.length) set($('#modelCount'), String(c.models.length));
    for (const p of c.plans || []) document.querySelectorAll(`[data-daily="${p.id}"]`).forEach((el) => set(el, p.daily.toLocaleString('en-US')));
    for (const [id, price] of Object.entries(c.prices || {})) document.querySelectorAll(`[data-price="${id}"]`).forEach((el) => set(el, price));
    if (c.github) {
      const b = $('#ghBtn'); b.href = c.github; b.target = '_blank'; b.rel = 'noopener';
      set($('#ghUrl'), c.github.replace(/\/$/, '') + '.git');
    } else {
      const b = $('#ghBtn'); if (b) b.style.display = 'none';
    }
    if (c.site) { const a = $('#siteLink'); a.href = c.site; set(a, c.site.replace(/^https?:\/\//, '')); }
    if (c.support) $('#supportLink').href = c.support;
  }).catch(() => {});

  fetch('/api/ai/me', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((me) => {
    if (!me) return;
    const nav = $('#navCta');
    nav.href = '/chat';
    nav.lastElementChild.textContent = 'Open chat';
    set($('#heroCta').firstChild, 'Continue chatting ');
    const cls = me.looks && me.looks.theme;
    if (cls && /^dgt-[a-z]+$/.test(cls)) document.documentElement.classList.add(cls);
  }).catch(() => {});
})();
