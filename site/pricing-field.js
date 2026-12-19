// Pricing page: the glyph field behind the chosen plan card. "0" and "1" glyphs drift up from the card's foot in an
// amber-to-orange gradient (the --amber and --orange tokens) and flicker; pricing.css masks the canvas so the field
// fades out before the price. Canvas 2D, no library. It draws only while the card is on screen and the tab is
// visible, at most 25 frames a second; with reduced motion it paints one still frame. pricing.js calls attach(card).
(() => {
  const CELL = 15;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = document.createElement('canvas');
  canvas.className = 'field';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let card = null, cols = 0, rows = 0, seeds = [], palette = [], raf = 0, last = 0, onScreen = true;
  const born = performance.now();

  // Smooth value noise on a lattice: enough for a slow, drifting field.
  const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  const ease = (v) => v * v * (3 - 2 * v);
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = ease(x - xi), yf = ease(y - yi);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  }

  function readPalette() {
    const css = getComputedStyle(document.documentElement);
    palette = ['--amber', '--orange'].map((name) => css.getPropertyValue(name).trim());
  }

  function size() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { width, height } = card.getBoundingClientRect();
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cols = Math.ceil(width / CELL);
    rows = Math.ceil(height / CELL);
    seeds = Array.from({ length: cols * rows }, () => Math.random());
  }

  function draw(now) {
    const t = (now - born) / 1000;
    const w = cols * CELL, h = rows * CELL;
    ctx.clearRect(0, 0, w, h);
    const ramp = ctx.createLinearGradient(0, h, 0, h * 0.25);
    ramp.addColorStop(0, palette[0]);
    ramp.addColorStop(1, palette[1]);
    // A warm wash under the glyphs, strongest at the foot.
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = ramp;
    ctx.fillRect(0, h * 0.25, w, h * 0.75);
    ctx.font = `600 ${Math.round(CELL * 0.82)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let r = 0; r < rows; r++) {
      const lift = 1 - (r + 0.5) / rows; // 0 at the foot, 1 at the top
      const rise = 1.2 - lift * 1.35;
      if (rise <= 0) continue;
      for (let c = 0; c < cols; c++) {
        const seed = seeds[r * cols + c];
        // Sampling further down the noise as time passes moves its shapes up the card.
        const n = noise(c * 0.16, r * 0.16 + t * 0.55) * 0.75 + noise(c * 0.5 + 9, r * 0.5 + t * 1.3) * 0.25;
        const v = n * rise + (seed - 0.5) * 0.18;
        if (v < 0.38) continue;
        const flick = hash(c + Math.floor(t * (2 + seed * 3)), r) > 0.5;
        ctx.globalAlpha = Math.min(0.92, (v - 0.34) * 1.9) * (0.7 + 0.3 * Math.sin(t * 3 + seed * 20));
        ctx.fillText(flick ? '1' : '0', c * CELL + CELL / 2, r * CELL + CELL / 2);
      }
    }
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    raf = 0;
    if (!card || !onScreen || document.hidden) return;
    if (now - last >= 40) { draw(now); last = now; }
    raf = requestAnimationFrame(frame);
  }
  const run = () => { if (!raf && !still) raf = requestAnimationFrame(frame); };
  const repaint = () => { if (!card) return; readPalette(); draw(performance.now()); };

  const seen = 'IntersectionObserver' in window
    ? new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; run(); })
    : null;
  const resized = 'ResizeObserver' in window ? new ResizeObserver(() => { if (card) { size(); repaint(); } }) : null;
  document.addEventListener('visibilitychange', run);
  new MutationObserver(repaint).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', repaint);

  window.planField = {
    attach(next) {
      if (!next || next === card) return;
      if (card) { seen?.unobserve(card); resized?.unobserve(card); }
      card = next;
      card.prepend(canvas);
      size();
      repaint();
      seen?.observe(card);
      resized?.observe(card);
      run();
    },
  };
})();
