// Top navigation on every page (styles in nav.css): the capsule on scroll, the language menu, the theme switch
// (system, dark or light; a pinned choice lives in localStorage 'theme' and on <html data-theme>, which the inline
// head script applies before first paint) and, below 1100px, a full-screen menu built from the header's own links.
// Without script the header still shows the brand, the page links, the language list and the Console link.
(() => {
  const root = document.documentElement;
  const header = document.querySelector('.nav');
  if (!header) return;
  const zh = root.lang === 'zh-CN' ? 0 : root.lang === 'zh-TW' ? 1 : -1;
  const say = (en, cn, tw) => (zh === 0 ? cn : zh === 1 ? tw : en);
  const L = {
    open: say('Open menu', '打开菜单', '開啟選單'), close: say('Close menu', '关闭菜单', '關閉選單'),
    menu: say('Menu', '菜单', '選單'), language: say('Language', '语言', '語言'), theme: say('Theme', '主题', '主題'),
    system: say('Auto', '自动', '自動'), systemLong: say('Follow the system', '跟随系统', '跟隨系統'),
    dark: say('Dark', '深色', '深色'), light: say('Light', '浅色', '淺色'),
  };
  const svg = (body, extra = '') =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${body}</svg>`;
  const ICON = {
    menu: svg('<path d="M4 8h16M4 16h16"/>'),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    check: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 10.2l3.6 3.6 7.6-7.6"/></svg>',
    moon: svg('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  };
  const el = (tag, attrs = {}, html = '') => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    node.innerHTML = html;
    return node;
  };

  // Capsule: past most of the first screen the bar narrows into a rounded glass pill.
  let frame = 0;
  const condense = () => { frame = 0; header.classList.toggle('is-condensed', scrollY > innerHeight * 0.6); };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(condense); };
  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', schedule, { passive: true });
  condense();

  // Theme: 'system' clears the pin so the page follows prefers-color-scheme again.
  const preference = () => {
    try { const t = localStorage.getItem('theme'); return t === 'light' || t === 'dark' ? t : 'system'; } catch (e) { return 'system'; }
  };
  const switches = [];
  const setTheme = (value) => {
    if (value === 'system') delete root.dataset.theme; else root.dataset.theme = value;
    try { value === 'system' ? localStorage.removeItem('theme') : localStorage.setItem('theme', value); } catch (e) {}
    switches.forEach(sync);
    document.dispatchEvent(new CustomEvent('themechange', { detail: value }));
  };
  const sync = (group) => group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.value === preference())));
  const themeSwitch = () => {
    const group = el('div', { class: 'theme-switch', role: 'group', 'aria-label': L.theme });
    group.append(
      el('button', { type: 'button', value: 'system', title: L.systemLong }, L.system),
      el('button', { type: 'button', value: 'dark', title: L.dark, 'aria-label': L.dark }, ICON.moon),
      el('button', { type: 'button', value: 'light', title: L.light, 'aria-label': L.light }, ICON.sun),
    );
    group.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setTheme(b.value); });
    switches.push(group);
    sync(group);
    return group;
  };
  document.querySelector('.foot-row')?.append(themeSwitch());

  // Language: remember the choice and keep the in-page anchor; the site never redirects by browser language,
  // so each URL keeps one language and search engines index all three.
  const lang = header.querySelector('.lang');
  const remember = (a) => a.addEventListener('click', () => {
    try { localStorage.setItem('lang', a.hreflang); } catch (e) {}
    if (location.hash && !a.hash) a.hash = location.hash;
  });
  if (lang) {
    // The <details> stays open so the card can fold in and out (nav.css, after the Mars landing's Sort menu);
    // data-state on the list is the real open state. Each row gets the check slot and its flag.
    const summary = lang.querySelector('summary');
    const list = lang.querySelector('ul');
    lang.querySelectorAll('a[hreflang]').forEach((a, i) => {
      remember(a);
      a.parentElement.style.setProperty('--i', i);
      const name = el('span', { class: 'lang-name' });
      name.textContent = a.textContent.trim();
      const check = el('span', { class: 'lang-check', 'aria-hidden': 'true' }, a.hasAttribute('aria-current')
        ? ICON.check : '');
      a.replaceChildren(check, el('img', { class: 'lang-flag', src: `/assets/flags/flag-${a.hreflang.toLowerCase()}.svg`, alt: '', decoding: 'async' }), name);
    });
    const setLang = (open, focus) => {
      list.dataset.state = open ? 'open' : 'closed';
      summary.setAttribute('aria-expanded', String(open));
      list.inert = !open;
      if (!open && focus) summary.focus();
    };
    lang.classList.add('js');
    lang.open = true;
    setLang(false);
    // Opened from the keyboard (Enter or Space: detail 0), focus moves to the current language, as in the Mars menu.
    summary.addEventListener('click', (e) => {
      e.preventDefault();
      const open = list.dataset.state !== 'open';
      setLang(open);
      if (open && e.detail === 0) list.querySelector('a[aria-current]')?.focus();
    });
    addEventListener('click', (e) => { if (list.dataset.state === 'open' && !lang.contains(e.target)) setLang(false); });
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && list.dataset.state === 'open') setLang(false, true); });
  }

  // Menu (below 1100px): the header's links, Console and GitHub, then the language and theme rows.
  const actions = header.querySelector('.nav-actions');
  if (!actions || typeof HTMLDialogElement !== 'function') return;
  const toggle = el('button', { class: 'nav-menu-toggle', type: 'button', 'aria-label': L.open, 'aria-expanded': 'false', 'aria-controls': 'nav-menu' }, ICON.menu);
  actions.append(toggle);
  const menu = el('dialog', { class: 'nav-menu', id: 'nav-menu', 'aria-label': L.menu });
  const head = el('div', { class: 'nav-menu-head' });
  const close = el('button', { class: 'nav-menu-toggle', type: 'button', 'aria-label': L.close }, ICON.close);
  head.append(header.querySelector('.brand').cloneNode(true), close);
  const links = el('nav', { class: 'nav-menu-links', 'aria-label': L.menu });
  header.querySelectorAll('.nav-links a, .nav-actions .nav-cta, .nav-actions .nav-icon').forEach((a) => {
    const copy = el('a', { href: a.getAttribute('href') }, a.getAttribute('aria-label') || a.textContent);
    if (a.hasAttribute('aria-current')) copy.setAttribute('aria-current', a.getAttribute('aria-current'));
    links.append(copy);
  });
  const prefs = el('div', { class: 'nav-menu-prefs' });
  if (lang) {
    const row = el('div', { class: 'nav-menu-row' }, `<span>${L.language}</span>`);
    const list = el('div', { class: 'nav-menu-langs' });
    lang.querySelectorAll('a[hreflang]').forEach((a) => { const copy = a.cloneNode(true); copy.textContent = a.textContent.trim(); remember(copy); list.append(copy); });
    row.append(list);
    prefs.append(row);
  }
  const themeRow = el('div', { class: 'nav-menu-row' }, `<span>${L.theme}</span>`);
  themeRow.append(themeSwitch());
  prefs.append(themeRow);
  menu.append(head, links, prefs);
  document.body.append(menu);

  const setOpen = (open) => {
    toggle.setAttribute('aria-expanded', String(open));
    root.style.overflow = open ? 'hidden' : '';
  };
  toggle.addEventListener('click', () => { menu.showModal(); setOpen(true); close.focus(); });
  close.addEventListener('click', () => menu.close());
  menu.addEventListener('close', () => { setOpen(false); toggle.focus({ preventScroll: true }); });
  // Any link (a section of this page, another page, a language) closes the menu first.
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) menu.close(); });
  matchMedia('(min-width: 1101px)').addEventListener('change', (e) => { if (e.matches && menu.open) menu.close(); });
})();
