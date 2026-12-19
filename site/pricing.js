// Pricing page: the currency switch (remembered; else yuan on the zh-CN page or for a zh-CN browser on the
// English page, US dollars otherwise; the button labels and amounts are in each page's own language), live
// prices, credits and cloud storage from the account server when it answers (docs/account.md, GET /api/openskydive/plans), the
// checkout links, which sign the buyer in on the website first, the chosen plan (Pro until the visitor picks one:
// its card gets the glyph field from pricing-field.js and its table column the accent; phones show one card behind
// tabs) and the entrance motion.
(() => {
  const API = 'https://openskydive.bot';
  const root = document.documentElement;
  let currency = 'usd';
  const page = root.lang;
  try {
    currency = localStorage.getItem('currency')
      || ((page === 'zh-CN' || (page === 'en' && /^zh-(CN|Hans)/i.test(navigator.language))) ? 'cny' : 'usd');
  } catch (e) {}
  const fmt = (v) => (Number(v) % 1 ? Number(v).toFixed(1) : String(Number(v)));

  function render() {
    document.querySelectorAll('.currency button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.currency === currency)));
    document.querySelectorAll('.amount').forEach((amount) => {
      amount.textContent = currency === 'cny' ? `¥${fmt(amount.dataset.cny)}` : `US$${fmt(amount.dataset.usd)}`;
    });
    document.querySelectorAll('.plan').forEach((card) => {
      if (card.dataset.plan === 'free') return; // links to Get started, never to checkout
      const q = new URLSearchParams({ plan: card.dataset.plan, currency });
      card.querySelector('.buy').href = `${API}/openskydive/checkout?${q}`;
    });
  }

  document.querySelectorAll('.currency button').forEach((b) => b.addEventListener('click', () => {
    currency = b.dataset.currency;
    try { localStorage.setItem('currency', currency); } catch (e) {}
    render();
  }));
  render();

  // The chosen plan. Choosing never buys: only the card's button goes to checkout.
  const plans = document.querySelector('.plans');
  const cards = [...plans.querySelectorAll('.plan')];
  const tabBar = document.querySelector('.plan-tabs');
  const tabs = [...tabBar.querySelectorAll('[role="tab"]')];
  const table = document.querySelector('.cmp');
  function select(id) {
    cards.forEach((card) => {
      const on = card.dataset.plan === id;
      card.classList.toggle('on', on);
      card.setAttribute('aria-current', String(on));
    });
    tabs.forEach((tab, i) => {
      const on = tab.dataset.plan === id;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on) tabBar.style.setProperty('--i', i);
    });
    if (table) table.dataset.sel = id;
    window.planField?.attach(cards.find((card) => card.dataset.plan === id));
  }
  cards.forEach((card) => {
    card.tabIndex = 0;
    card.setAttribute('role', 'group');
    card.addEventListener('click', (e) => { if (!e.target.closest('a, button')) select(card.dataset.plan); });
    card.addEventListener('keydown', (e) => {
      if (e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(card.dataset.plan); }
    });
  });
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab.dataset.plan));
    tab.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      const next = tabs[(i + step + tabs.length) % tabs.length];
      next.focus();
      select(next.dataset.plan);
    });
  });
  plans.classList.add('js');
  tabBar.classList.add('js');
  select('pro');

  // Entrance: cards rise in turn, table rows and questions fade up as they scroll in. Nothing is hidden without
  // IntersectionObserver or with reduced motion.
  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    root.classList.add('pr-reveal');
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -6% 0px' });
    document.querySelectorAll('.plan, .cmp-group, .cmp-row, .faq details').forEach((el) => io.observe(el));
  }

  // The server is the source of truth for prices, credits and storage; the page keeps its own numbers when it cannot be read.
  const count = new Intl.NumberFormat(page);
  fetch(`${API}/api/openskydive/plans`, { mode: 'cors' })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      for (const p of data?.plans ?? []) {
        if (!(p.usd > 0)) continue;
        document.querySelectorAll(`.plan[data-plan="${p.id}"] .amount, .amount[data-plan="${p.id}"]`).forEach((amount) => {
          amount.dataset.usd = p.usd;
          if (p.cny > 0) amount.dataset.cny = p.cny;
        });
        if (p.credits > 0) document.querySelectorAll(`[data-credits="${p.id}"]`).forEach((el) => { el.textContent = count.format(p.credits); });
        if (p.storage_gb > 0) document.querySelectorAll(`[data-storage="${p.id}"]`).forEach((el) => { el.textContent = `${count.format(p.storage_gb)} GB`; });
      }
      render();
    })
    .catch(() => {});
})();
