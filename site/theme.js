// Stats and chart rows slide in from the left, and their bars grow left to right, as they scroll into view.
// Without IntersectionObserver or with reduced motion nothing is hidden, so the data always shows.
if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const rows = document.querySelectorAll('.stats > div, .bars > li');
  if (rows.length) {
    document.documentElement.classList.add('reveal');
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -8% 0px' });
    rows.forEach((row) => io.observe(row));
  }
}
// Demo videos come in a light and a dark take: a <video> with data-src-dark (and data-poster-dark) plays the dark
// take while the page is dark (the default, unless the system or the theme switch picks light). The light take is the
// HTML src/poster, kept in data-src-light/data-poster-light here. A switch keeps the play position and play state.
(() => {
  const videos = [...document.querySelectorAll('video[data-src-dark]')];
  if (!videos.length) return;
  const light = matchMedia('(prefers-color-scheme: light)');
  const isDark = () => {
    const pin = document.documentElement.dataset.theme;
    return pin ? pin === 'dark' : !light.matches;
  };
  videos.forEach((v) => {
    v.dataset.srcLight = v.getAttribute('src');
    v.dataset.posterLight = v.getAttribute('poster') || '';
  });
  const apply = () => {
    const dark = isDark();
    videos.forEach((v) => {
      const src = dark ? v.dataset.srcDark : v.dataset.srcLight;
      const poster = dark ? v.dataset.posterDark || v.dataset.posterLight : v.dataset.posterLight;
      if (poster) v.poster = poster;
      if (v.getAttribute('src') === src) return;
      const t = v.currentTime;
      const playing = !v.paused && !v.ended;
      v.src = src;
      if (t) v.addEventListener('loadedmetadata', () => { v.currentTime = t; }, { once: true });
      if (playing) v.play().catch(() => {});
    });
  };
  apply();
  light.addEventListener('change', apply);
  document.addEventListener('themechange', apply);
})();
