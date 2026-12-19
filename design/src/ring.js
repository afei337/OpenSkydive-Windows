// Concept G "Split Ring": a thick ring cut into two half rings on a black tile, each half running
// white, peach, orange and a red glow on its inner edge. The centre has two states (founder 2026-12-16):
// at rest a white rounded pointer, the cursor; while the command bar is open a white disc with a dark
// check, which the Dock tile switches to. Vector redraw of the founder's raster references; the geometry
// and colours come from ring-data.js, which fit-ring.js measures from design/reference/g-split-ring-*.png.
import { f } from './mark.js';
import { TILE_W, R, GAP, INNER, COLOURS, POINTER, CHECK } from './ring-data.js';

/** Mark scale that puts the reference tile on the 824 px icon tile (iconSvg multiplies by 0.86). */
export const SPLIT_RING_SCALE = 824 / TILE_W / 0.86;

const xy = (r, deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
const inner = (deg) => INNER[Math.round(((deg % 180) + 180) % 180) % 180];

/**
 * The cuts lie on the 45 degree diagonal, the pointer's axis (founder 2026-12-16: the gaps follow the mouse's
 * angle). The reference cuts sit at about 37 degrees, so the measured ring turns by TURN to bring them there.
 */
export const CUT_DEG = 45;
const gapMid = GAP.line[0].map((v, i) => (v + GAP.line[1][i]) / 2);
export const TURN = CUT_DEG - (Math.atan2(gapMid[1], gapMid[0]) * 180) / Math.PI;

/** Closed Catmull-Rom spline through `pts` as cubic Béziers. */
function spline(pts) {
  const n = pts.length;
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return `${d} Z`;
}

/** The ring outline (outer circle and inner contour) for an even-odd fill. */
function ringPath() {
  const circle = `M${R} 0 A${R} ${R} 0 1 1 ${-R} 0 A${R} ${R} 0 1 1 ${R} 0 Z`;
  const pts = [];
  for (let a = 0; a < 360; a++) pts.push(xy(inner(a), a + TURN));
  return `${circle} ${spline(pts)}`;
}

/** The two cuts: one stroked line through the centre along the CUT_DEG diagonal, past the ring on both sides. */
function cuts(width) {
  const [x, y] = xy(R + 60, CUT_DEG);
  return `<line x1="${f(-x)}" y1="${f(-y)}" x2="${f(x)}" y2="${f(y)}" stroke="#000" stroke-width="${f(width)}"/>`;
}

/** Ring mask: white ring, black cuts. */
function ringMask(id, gapWidth) {
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="-500" y="-500" width="1000" height="1000">`
    + `<path d="${ringPath()}" fill="#fff" fill-rule="evenodd"/>${cuts(gapWidth)}</mask>`;
}

/** Annular sector from `a0` to `a1` degrees between radii `r0` and `r1`, as a polygon. */
function sector(a0, a1, r0, r1) {
  const p = [xy(r0, a0), xy(r1, a0), xy(r1, a1), xy(r0, a1)];
  return `M${p.map(([x, y]) => `${f(x)} ${f(y)}`).join(' L')} Z`;
}

/**
 * Light-appearance colour (founder 2026-12-16: white tile, dark ring and pointer): HSL lightness above 60 % folds
 * down (L' = 0.6 - 1.4 (L - 0.6)), hue and chroma kept (saturation would blow up the faint tints of the
 * white run), so white turns ink, peach turns burnt orange and the orange and red glow stay as they are.
 */
export function lightColour(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (l <= 0.6) return hex;
  const nl = Math.max(0.07, 0.6 - 1.4 * (l - 0.6)), d = max - min;
  const c = Math.min(d, 1 - Math.abs(2 * nl - 1));
  // Same hue and saturation at the new lightness: move every channel along the chroma it had.
  const out = [r, g, b].map((v) => Math.round(255 * Math.min(1, Math.max(0, nl + (d ? ((v - min) / d - 0.5) * c : 0)))));
  return `#${out.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** One half ring of colour: three radial bands of 2 degree wedges, blurred together later. */
function colourHalf(theme = 'dark') {
  const out = [];
  COLOURS.forEach((entry, i) => {
    const a = i * 2, ri = inner(a), t = R - ri;
    const [ci, cm, co] = entry.split(' ').map((c) => (theme === 'light' ? lightColour(c) : c));
    const edges = [ri - 60, ri + t / 3, ri + (2 * t) / 3, R + 60];
    [ci, cm, co].forEach((c, j) => out.push(`<path d="${sector(a - 1.3, a + 1.3, edges[j], edges[j + 1])}" fill="${c}"/>`));
  });
  return out.join('');
}

/** The pointer contour where the reference puts it, moved across so its 45 degree axis meets the ring centre. */
export function splitRingPointer() {
  const px = (POINTER.at[0] + POINTER.at[1]) / 2, py = px;
  return spline(POINTER.r.map((r, i) => { const [x, y] = xy(r, i * 3); return [px + x, py + y]; }));
}

/** The centre mark in `fill`: the pointer, or for `check` a disc with the check chevron in `ink`. */
export function centre(kind, fill, ink = CHECK.colour) {
  if (kind !== 'check') return `<path d="${splitRingPointer()}" fill="${fill}"/>`;
  const [x, y, r] = CHECK.disc;
  const pts = CHECK.points.map(([px, py]) => `${f(px)},${f(py)}`).join(' ');
  return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${fill}"/>`
    + `<polyline points="${pts}" fill="none" stroke="${ink}" stroke-width="${f(CHECK.width)}"`
    + ' stroke-linecap="round" stroke-linejoin="round"/>';
}

/** The split ring alone at unit scale (2R units across), centred on (0,0), in the 'dark' or 'light' theme. */
export function splitRingRing(idp, theme = 'dark') {
  const id = (s) => `${idp}-${s}`;
  const defs = ringMask(id('m'), GAP.width)
    + `<filter id="${id('blur')}" filterUnits="userSpaceOnUse" x="-500" y="-500" width="1000" height="1000">`
    + '<feGaussianBlur stdDeviation="7"/></filter>';
  const body = `<g mask="url(#${id('m')})"><g filter="url(#${id('blur')})"><g transform="rotate(${f(TURN)})">`
    + `<g id="${id('half')}">${colourHalf(theme)}</g><use href="#${id('half')}" transform="rotate(180)"/></g></g></g>`;
  return { defs, body };
}

/** The G mark at unit scale (ring 2R units across), centred on (0,0); `kind` is 'pointer' or 'check'. */
export function splitRingMark(idp, kind = 'pointer') {
  const id = (s) => `${idp}-${s}`;
  const defs = ringMask(id('m'), GAP.width)
    + `<filter id="${id('blur')}" filterUnits="userSpaceOnUse" x="-500" y="-500" width="1000" height="1000">`
    + '<feGaussianBlur stdDeviation="7"/></filter>';
  const body = `<g mask="url(#${id('m')})"><g filter="url(#${id('blur')})"><g transform="rotate(${f(TURN)})">`
    + `<g id="${id('half')}">${colourHalf()}</g><use href="#${id('half')}" transform="rotate(180)"/></g></g></g>`
    + centre(kind, '#fff');
  return { defs, body };
}

/** The open state: the check in place of the pointer. */
export const splitRingCheckMark = (idp) => splitRingMark(idp, 'check');

/** Menu-bar template for G: the split ring with wider cuts and the pointer, black on transparent. */
export function splitRingMenubar(px) {
  const s = 16.4 / R;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 36 36">`
    + `<defs>${ringMask('mb', 2.6 / s)}</defs><g transform="translate(18 18) scale(${f(s * 1000) / 1000})">`
    + `<rect x="-500" y="-500" width="1000" height="1000" fill="#000" mask="url(#mb)"/>`
    + `${centre('pointer', '#000')}</g></svg>`;
}
