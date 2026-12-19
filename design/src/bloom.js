// Concept E "Petal Ring": four curved lens petals in a ring on a charcoal tile, with a soft,
// frosted, iPadOS-like pointer in the open centre. Our own geometry; see design/README.md.
import { f } from './mark.js';

// Each petal: centre angle (deg, 0 = right, clockwise in SVG space) and gradient [from, to].
const PETALS = [
  { at: 243, from: '#f2b23e', to: '#e9defc' }, // upper left: warm yellow into lavender-white
  { at: 333, from: '#ffffff', to: '#ddd3f7' }, // upper right: white into pale lavender
  { at: 63, from: '#b7a2f2', to: '#ffffff' }, // lower right: lavender into white
  { at: 153, from: '#f5c053', to: '#fff7ea' }, // lower left: yellow into warm white
];

const pol = (r, deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];

/**
 * Lens petal around centre angle `at`: both pointed ends sit on one circle of radius `ring`, the outer
 * edge follows that circle and the inner edge bows toward the centre (control at radius `inner`). A
 * small `swirl` offset of the inner control turns the ring into a slow pinwheel.
 */
function lens(at, { span = 42, ring = 345, inner = 118, swirl = -14 } = {}) {
  const [x1, y1] = pol(ring, at - span);
  const [x2, y2] = pol(ring, at + span);
  const [ix, iy] = pol(inner, at + swirl);
  return `M${f(x1)} ${f(y1)} A${ring} ${ring} 0 0 1 ${f(x2)} ${f(y2)} Q${f(ix)} ${f(iy)} ${f(x1)} ${f(y1)} Z`;
}

/** Rounded triangular pointer, tip up-left, about 200 units tall, centred on (0,0). */
const POINTER = 'M-70 -70 L68 -4 Q26 26 -4 68 Z';

/** iPadOS-like pointer: dark navy, soft-edged, semi-transparent, over a pale frosted glow. */
function softPointer(id) {
  const defs = `<radialGradient id="${id}-glow"><stop offset="0" stop-color="#f2f6ff" stop-opacity="0.92"/><stop offset="0.45" stop-color="#d0ddff" stop-opacity="0.7"/>`
    + '<stop offset="0.75" stop-color="#9db8ff" stop-opacity="0.25"/><stop offset="1" stop-color="#aac2ff" stop-opacity="0"/></radialGradient>'
    + `<linearGradient id="${id}-ink" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#22336a"/>`
    + '<stop offset="1" stop-color="#060b20"/></linearGradient>'
    + `<filter id="${id}-soft" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="3.2"/></filter>`
    + `<filter id="${id}-halo" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="16"/></filter>`;
  const body = `<circle r="190" fill="url(#${id}-glow)"/>`
    + `<path d="${POINTER}" fill="#9fb8ff" stroke="#9fb8ff" stroke-width="40" stroke-linejoin="round" opacity="0.55" filter="url(#${id}-halo)"/>`
    + `<path d="${POINTER}" fill="url(#${id}-ink)" stroke="url(#${id}-ink)" stroke-width="24" stroke-linejoin="round"`
    + ` opacity="0.9" filter="url(#${id}-soft)"/>`
  return { defs, body: body.replace(/(<path[^>]*\/>)/g, (p) => `<g transform="rotate(18)">${p}</g>`) };
}

/** The E mark at unit scale (about 940 units across), centred on (0,0). */
export function petalRingMark(idp) {
  const defs = [];
  const shapes = PETALS.map((p, i) => {
    const [ax, ay] = pol(1, p.at - 42);
    const [bx, by] = pol(1, p.at + 42);
    defs.push(`<linearGradient id="${idp}-l${i}" gradientUnits="userSpaceOnUse" x1="${f(ax * 345)}" y1="${f(ay * 345)}"`
      + ` x2="${f(bx * 345)}" y2="${f(by * 345)}"><stop offset="0" stop-color="${p.from}"/><stop offset="1" stop-color="${p.to}"/></linearGradient>`);
    return `<path d="${lens(p.at)}" fill="url(#${idp}-l${i})"/>`;
  });
  const ptr = softPointer(`${idp}-c`);
  return { defs: defs.join('') + ptr.defs, body: shapes.join('') + ptr.body };
}

/** Menu-bar template for E: four solid lenses and a solid rounded pointer, black on transparent. */
export function petalRingMenubar(px) {
  const lenses = PETALS.map((p) => `<path d="${lens(p.at)}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 36 36">`
    + '<g transform="translate(18 18) scale(0.04)" fill="#000">'
    + `${lenses}<path d="${POINTER}" stroke="#000" stroke-width="34" stroke-linejoin="round" transform="rotate(18) scale(1.2)"/></g></svg>`;
}
