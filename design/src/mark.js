// OpenSkydive mark geometry: glass petals laid along an infinity loop, a pointer at the crossing.
// Pure functions that return SVG strings; no dependencies.

const f = (n) => Math.round(n * 100) / 100;

/** Dense samples of a lemniscate of Bernoulli, half-width `a`, vertical scale `k`, centred on (0,0). */
function lemniscate(a, k, steps = 2000) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const d = 1 + Math.sin(t) ** 2;
    pts.push([(a * Math.cos(t)) / d, (k * a * Math.sin(t) * Math.cos(t)) / d]);
  }
  return pts;
}

/** `n` points equally spaced by arc length, each with its tangent angle (degrees) and loop fraction. */
export function loopStations(n, { a = 300, k = 1, phase = 0.5 } = {}) {
  const pts = lemniscate(a, k);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const total = cum[cum.length - 1];
  const out = [];
  let j = 1;
  for (let s = 0; s < n; s++) {
    const target = ((s + phase) / n) * total;
    while (cum[j] < target) j++;
    const [x0, y0] = pts[j - 1];
    const [x1, y1] = pts[j];
    const u = (target - cum[j - 1]) / (cum[j] - cum[j - 1]);
    out.push({
      x: x0 + (x1 - x0) * u,
      y: y0 + (y1 - y0) * u,
      angle: (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI,
      frac: (s + phase) / n,
    });
  }
  return out;
}

/** HSL colour for a loop fraction; the hue wheel runs once around the whole loop. */
export const hue = (frac, start = 0, s = 88, l = 60) => `hsl(${f((start + frac * 360) % 360)} ${s}% ${l}%)`;

/**
 * Petal layer. `orient`: 'normal' (petals stand across the loop, like Photos petals across its ring)
 * or 'tangent' (petals lie along the loop, like scales on a ribbon). `petal` = [length, width].
 */
export function petals(id, stations, { orient = 'normal', petal = [190, 96], opacity = 0.8,
  blend = 'normal', hueStart = 0, sat = 88, light = 60, jitter = 0 } = {}) {
  const defs = [];
  const shapes = [];
  stations.forEach((st, i) => {
    const g = `${id}-g${i}`;
    const base = hue(st.frac, hueStart, sat, light);
    const lift = hue(st.frac, hueStart, sat, Math.min(light + 18, 92));
    defs.push(`<linearGradient id="${g}" x1="0" y1="0" x2="1" y2="0">`
      + `<stop offset="0" stop-color="${lift}"/><stop offset="0.55" stop-color="${base}"/>`
      + `<stop offset="1" stop-color="${base}" stop-opacity="0.85"/></linearGradient>`);
    const rot = st.angle + (orient === 'normal' ? 90 : 0);
    const off = jitter ? (i % 2 ? jitter : -jitter) : 0;
    const nx = -Math.sin((st.angle * Math.PI) / 180) * off;
    const ny = Math.cos((st.angle * Math.PI) / 180) * off;
    shapes.push(`<ellipse cx="0" cy="0" rx="${f(petal[0] / 2)}" ry="${f(petal[1] / 2)}" fill="url(#${g})"`
      + ` transform="translate(${f(st.x + nx)} ${f(st.y + ny)}) rotate(${f(rot)})"/>`);
  });
  const st = `mix-blend-mode:${blend}`;
  return {
    defs: defs.join(''),
    body: `<g style="isolation:isolate" fill-opacity="${opacity}">`
      + shapes.map((s) => s.replace('<ellipse', `<ellipse style="${st}"`)).join('') + '</g>',
  };
}

/** Classic pointer outline, tip at (0,0), 12.6 x 19.6 units. */
const POINTER = 'M0 0 L0 17 L4.2 13.2 L7 19.6 L10 18.3 L7.3 12 L12.6 12 Z';

/**
 * Pointer centred on (cx,cy) with height `h`. `style`: 'white' (white fill, ink edge),
 * 'ink' (dark fill, white edge), 'glass' (frosted white glass with a bright rim).
 */
export function pointer(id, cx, cy, h, style = 'white') {
  const s = h / 19.6;
  const tx = cx - 5.4 * s;
  const ty = cy - 9.6 * s;
  const tr = `translate(${f(tx)} ${f(ty)}) scale(${f(s)})`;
  const sw = f(1.5);
  const shadow = `<filter id="${id}-sh" x="-50%" y="-50%" width="200%" height="200%">`
    + `<feDropShadow dx="0" dy="${f(0.8)}" stdDeviation="${f(1.1)}" flood-color="#000" flood-opacity="0.45"/></filter>`;
  if (style === 'glass') {
    const defs = shadow + `<linearGradient id="${id}-gl" x1="0" y1="0" x2="0.6" y2="1">`
      + '<stop offset="0" stop-color="#fff" stop-opacity="0.98"/><stop offset="1" stop-color="#e9ecf5" stop-opacity="0.78"/></linearGradient>';
    return { defs, body: `<g transform="${tr}" filter="url(#${id}-sh)"><path d="${POINTER}" fill="none" stroke="#0b0b10" stroke-opacity="0.55" stroke-width="2.6" stroke-linejoin="round"/><path d="${POINTER}" fill="url(#${id}-gl)"`
      + ` stroke="#fff" stroke-width="${f(1.1)}" stroke-linejoin="round"/></g>` };
  }
  const [fill, edge] = style === 'ink' ? ['#16161a', '#ffffff'] : ['#ffffff', '#111114'];
  return { defs: shadow, body: `<g transform="${tr}" filter="url(#${id}-sh)"><path d="${POINTER}" fill="${fill}"`
    + ` stroke="${edge}" stroke-width="${sw}" stroke-linejoin="round"/></g>` };
}

/**
 * Continuous-corner tile for a square of side `w` at (x,y): straight edges joined by superellipse quarter
 * corners of size `c` (exponent `n` > 2 gives zero curvature where corner meets edge, like Apple's shape).
 */
export function squircle(x, y, w, c = 268, n = 3.4) {
  const pts = [];
  const corner = (cx, cy, sx, sy, from) => {
    for (let i = 0; i <= 24; i++) {
      const t = ((from + i / 24) * Math.PI) / 2;
      const ct = Math.cos(t);
      const st = Math.sin(t);
      pts.push(`${f(cx + sx * c * Math.abs(ct) ** (2 / n))} ${f(cy + sy * c * Math.abs(st) ** (2 / n))}`);
    }
  };
  corner(x + w - c, y + c, 1, -1, 0);
  corner(x + c, y + c, -1, -1, 1);
  corner(x + c, y + w - c, -1, 1, 2);
  corner(x + w - c, y + w - c, 1, 1, 3);
  return `M${pts.join(' L')} Z`;
}

export { f };
