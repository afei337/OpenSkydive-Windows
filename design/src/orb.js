// Concept F "Swirl Orb": a glowing crimson-to-gold orb of spiralling translucent glass ribbons on a
// deep burgundy tile, with a dark burgundy rounded pointer in the luminous orange centre.
// Vector SVG redraw of the founder's raster reference (2026-12-15).
import { f } from './mark.js';

const R = 368; // orb radius in mark units

/** Smooth geometric pointer contour fitted to the reference PNG (mark coordinates, 96.3% IoU). */
const POINTER = 'M-76 -103 L92 -55 C134 -43 135 12 88 26 C52 37 36 52 24 88'
  + ' L17 109 C2 152 -56 151 -74 106 L-126 -54 C-140 -97 -113 -114 -76 -103 Z';

/** Smooth spiral curve from outer radius `r0` to inner radius `r1`, sweeping clockwise from `a0` (deg). */
function spiral(a0, turn, r0, r1, ease = 1.15, steps = 48) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = r0 - (r0 - r1) * Math.pow(t, ease);
    const a = ((a0 + turn * t) * Math.PI) / 180;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

const fmt = (pts) => pts.map(([x, y]) => `${f(x)} ${f(y)}`).join(' L');

/** Closed translucent crescent ribbon between two concentric spirals. */
function ribbon(a0, width, turn, r0 = R + 8, r1Lead = 172, r1Tail = 236) {
  const lead = spiral(a0, turn, r0, r1Lead, 1.05);
  const tail = spiral(a0 + width, turn * 0.92, r0, r1Tail, 1.25).reverse();
  return `M${fmt(lead)} L${fmt(tail)} Z`;
}

/** Tapered luminous filament along a spiral: widest near the rim/mid, tapering cleanly to 0 at both ends. */
function taperedArc(a0, turn, r0, r1, maxW, ease = 1.1) {
  const steps = 48;
  const center = spiral(a0, turn, r0, r1, ease, steps);
  const left = [];
  const right = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const prev = center[Math.max(0, i - 1)];
    const next = center[Math.min(steps, i + 1)];
    const dx = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    // Smooth sine-bell taper with slightly fuller outer start and razor-fine inner tail.
    const w = maxW * Math.sin(Math.pow(t, 0.72) * Math.PI) * (1 - 0.35 * t);
    left.push([center[i][0] + nx * w, center[i][1] + ny * w]);
    right.push([center[i][0] - nx * w, center[i][1] - ny * w]);
  }
  return `M${fmt(left)} L${fmt(right.reverse())} Z`;
}

/** The F mark at unit scale (orb ~736 units across, soft outer glow beyond it), centred on (0,0). */
export function swirlOrbMark(idp) {
  const id = (s) => `${idp}-${s}`;
  const defs = `<clipPath id="${id('clip')}"><circle r="${R}"/></clipPath>`
    + `<filter id="${id('b36')}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="36"/></filter>`
    + `<filter id="${id('b64')}" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="64"/></filter>`
    + `<filter id="${id('b24')}" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="24"/></filter>`
    + `<filter id="${id('b8')}" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur stdDeviation="8"/></filter>`
    + `<filter id="${id('b2')}" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2"/></filter>`
    // Inner luminous orange core behind the pointer.
    + `<radialGradient id="${id('core')}" cx="48%" cy="44%" r="55%">`
    + '<stop offset="0" stop-color="#ff7a14" stop-opacity="0.98"/>'
    + '<stop offset="0.48" stop-color="#f64404" stop-opacity="0.90"/>'
    + '<stop offset="0.82" stop-color="#c80e0a" stop-opacity="0.58"/>'
    + '<stop offset="1" stop-color="#8a000e" stop-opacity="0"/></radialGradient>'
    // Soft outer rim specular ring.
    + `<radialGradient id="${id('rim')}" cx="44%" cy="44%" r="56%">`
    + '<stop offset="0.78" stop-color="#ffffff" stop-opacity="0"/>'
    + '<stop offset="0.95" stop-color="#ffd2a6" stop-opacity="0.32"/>'
    + '<stop offset="1" stop-color="#ffffff" stop-opacity="0.16"/></radialGradient>'
    // Ribbon gradients: crisp white-peach, fiery gold-orange, deep ruby-crimson.
    + `<linearGradient id="${id('rw')}" x1="0" y1="0" x2="1" y2="1">`
    + '<stop offset="0" stop-color="#ffffff" stop-opacity="0.96"/>'
    + '<stop offset="0.45" stop-color="#ffcca8" stop-opacity="0.52"/>'
    + '<stop offset="1" stop-color="#ff5808" stop-opacity="0.04"/></linearGradient>'
    + `<linearGradient id="${id('rg')}" x1="0" y1="0" x2="1" y2="1">`
    + '<stop offset="0" stop-color="#ffdf38" stop-opacity="0.90"/>'
    + '<stop offset="0.5" stop-color="#fc7800" stop-opacity="0.54"/>'
    + '<stop offset="1" stop-color="#c80810" stop-opacity="0.06"/></linearGradient>'
    + `<linearGradient id="${id('rc')}" x1="1" y1="1" x2="0" y2="0">`
    + '<stop offset="0" stop-color="#ff2840" stop-opacity="0.72"/>'
    + '<stop offset="0.5" stop-color="#c60216" stop-opacity="0.45"/>'
    + '<stop offset="1" stop-color="#ff8060" stop-opacity="0.10"/></linearGradient>'
    // Pointer gradient: deep dark burgundy-crimson.
    + `<linearGradient id="${id('ptr')}" x1="0.2" y1="0" x2="0.6" y2="1">`
    + '<stop offset="0" stop-color="#7a0409"/>'
    + '<stop offset="0.55" stop-color="#4e0107"/>'
    + '<stop offset="1" stop-color="#300005"/></linearGradient>';

  // Tight, saturated outer ambient glow hugging the orb rim.
  const glow = `<g filter="url(#${id('b36')})" opacity="0.72">`
    + '<circle cx="-90" cy="-95" r="290" fill="#ff8448"/>'
    + '<circle cx="105" cy="-85" r="285" fill="#ff6a00"/>'
    + '<circle cx="80" cy="105" r="285" fill="#dc081c"/>'
    + '<circle cx="-80" cy="105" r="280" fill="#c40020"/></g>';

  // 8 overlapping translucent spiral sheets with dark shadow grooves behind them for 3D glass depth.
  const ribbons = [
    { a: 178, w: 50, t: 162, fill: id('rw'), op: 0.88, sh: 0.22 },
    { a: 214, w: 46, t: 170, fill: id('rw'), op: 0.72, sh: 0.25 },
    { a: 256, w: 50, t: 174, fill: id('rg'), op: 0.82, sh: 0.28 },
    { a: 304, w: 52, t: 178, fill: id('rg'), op: 0.72, sh: 0.32 },
    { a: 352, w: 52, t: 180, fill: id('rc'), op: 0.65, sh: 0.36 },
    { a: 44,  w: 54, t: 178, fill: id('rc'), op: 0.72, sh: 0.38 },
    { a: 94,  w: 54, t: 174, fill: id('rc'), op: 0.74, sh: 0.34 },
    { a: 138, w: 48, t: 168, fill: id('rc'), op: 0.68, sh: 0.26 },
  ];

  // Tapered luminous edge filaments (zero abrupt endpoints).
  const filaments = [
    { a: 176, t: 155, r0: R - 2,  r1: 182, w: 5.5, color: '#ffffff', op: 0.96 },
    { a: 196, t: 164, r0: R - 10, r1: 178, w: 3.6, color: '#fff2e4', op: 0.82 },
    { a: 222, t: 166, r0: R - 8,  r1: 180, w: 3.2, color: '#ffe4b8', op: 0.76 },
    { a: 256, t: 166, r0: R - 3,  r1: 186, w: 4.2, color: '#ffe048', op: 0.88 },
    { a: 302, t: 170, r0: R - 6,  r1: 184, w: 3.4, color: '#ff9410', op: 0.76 },
    { a: 352, t: 170, r0: R - 6,  r1: 188, w: 3.2, color: '#ff5218', op: 0.68 },
    { a: 46,  t: 166, r0: R - 4,  r1: 188, w: 3.6, color: '#ff3450', op: 0.78 },
    { a: 96,  t: 164, r0: R - 5,  r1: 184, w: 3.8, color: '#ff5c6c', op: 0.78 },
    { a: 138, t: 160, r0: R - 6,  r1: 182, w: 4.0, color: '#ffc4b4', op: 0.84 },
  ];

  // Colour field: blazing white upper-left, rich gold top-right, vivid orange right, deep ruby bottom.
  const field = `<g clip-path="url(#${id('clip')})">`
    + `<circle r="${R}" fill="#b80412"/>`
    + `<g filter="url(#${id('b64')})">`
    + '<circle cx="-215" cy="-145" r="195" fill="#ffffff"/>'
    + '<circle cx="-155" cy="-105" r="185" fill="#fcd2b4"/>'
    + '<circle cx="85" cy="-225" r="205" fill="#ffbe18"/>'
    + '<circle cx="235" cy="-90" r="205" fill="#fc8000"/>'
    + '<circle cx="245" cy="95" r="200" fill="#f24400"/>'
    + '<circle cx="110" cy="255" r="220" fill="#a80012"/>'
    + '<circle cx="-95" cy="245" r="225" fill="#820010"/>'
    + '<circle cx="-235" cy="85" r="175" fill="#df1e28"/>'
    + '</g>'
    // Layered spiral sheets: subtle dark shadow edge + luminous glass ribbon.
    + `<g filter="url(#${id('b8')})">`
    + ribbons.map((rb) => `<path d="${ribbon(rb.a + 14, rb.w * 0.7, rb.t, R + 4, 178, 240)}" fill="#4a0008" opacity="${rb.sh}"/>`
      + `<path d="${ribbon(rb.a, rb.w, rb.t)}" fill="url(#${rb.fill})" opacity="${rb.op}"/>`).join('')
    + '</g>'
    // Luminous central orange core bowl.
    + `<circle r="244" fill="url(#${id('core')})"/>`
    + `<circle cx="-20" cy="-28" r="168" fill="#ff6c10" opacity="0.38" filter="url(#${id('b24')})"/>`
    // Crisp tapered spiral ridges.
    + `<g filter="url(#${id('b2')})">`
    + filaments.map((fl) => `<path d="${taperedArc(fl.a, fl.t, fl.r0, fl.r1, fl.w)}" fill="${fl.color}" opacity="${fl.op}"/>`).join('')
    + '</g>'
    // Hot-white outer specular arc on the upper-left rim.
    + `<path d="${taperedArc(166, 98, R - 2, R - 22, 8, 0.9)}" fill="#ffffff" opacity="0.92" filter="url(#${id('b8')})"/>`
    + `<circle r="${R}" fill="url(#${id('rim')})"/>`
    + '</g>';

  const ptr = `<path d="${POINTER}" fill="url(#${id('ptr')})"/>`;
  return { defs, body: glow + field + ptr };
}

/** Menu-bar template for F: an orb ring with a solid rounded pointer, black on transparent. */
export function swirlOrbMenubar(px) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 36 36">`
    + '<g transform="translate(18 18)"><circle r="14.6" fill="none" stroke="#000" stroke-width="2.6"/>'
    + `<path d="${POINTER}" transform="scale(0.068)" fill="#000"/>`
    + '</g></svg>';
}
