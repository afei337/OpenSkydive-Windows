// Hero showcase: plays each demo once, then moves on to the next, in a loop.
// Tabs pick a demo by hand; playback pauses while the showcase is off screen.
// With reduced motion nothing autoplays: the poster shows and the video gets controls.
(() => {
  const root = document.querySelector('.showcase');
  if (!root) return;
  const tabs = [...root.querySelectorAll('[role="tab"]')];
  const slides = tabs.map((t) => document.getElementById(t.getAttribute('aria-controls')));
  const videos = slides.map((s) => s.querySelector('video'));
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let current = 0;
  let visible = true;

  function show(i, play) {
    current = i;
    tabs.forEach((t, k) => {
      const on = k === i;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      slides[k].hidden = !on;
      t.style.setProperty('--p', '0');
      if (!on) videos[k].pause();
    });
    const v = videos[i];
    if (v.preload === 'none') v.preload = 'auto';
    v.currentTime = 0;
    if (play && !still && visible) v.play().catch(() => {});
  }

  videos.forEach((v, k) => {
    if (still) v.controls = true;
    v.addEventListener('timeupdate', () => {
      if (v.duration) tabs[k].style.setProperty('--p', String(v.currentTime / v.duration));
    });
    v.addEventListener('ended', () => { if (!still) show((k + 1) % videos.length, true); });
  });

  tabs.forEach((t, k) => {
    t.addEventListener('click', () => show(k, true));
    t.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      const n = (k + step + tabs.length) % tabs.length;
      show(n, true);
      tabs[n].focus();
    });
  });

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    const v = videos[current];
    if (!visible) v.pause();
    else if (!still && v.paused && !v.ended) v.play().catch(() => {});
  }, { threshold: 0.25 }).observe(root);

  show(0, true);
})();
