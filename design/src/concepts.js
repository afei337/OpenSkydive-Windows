// Concept definitions and SVG composition for the OpenSkydive mark, tile and glyphs.
import { loopStations, petals, pointer, squircle, f } from './mark.js';
import { petalRingMark, petalRingMenubar } from './bloom.js';
import { swirlOrbMark, swirlOrbMenubar } from './orb.js';
import { splitRingMark, splitRingCheckMark, splitRingMenubar, SPLIT_RING_SCALE } from './ring.js';

const TILES = {
  dark: { stops: ['#2a2a30', '#141418'], rim: '#ffffff', rimOpacity: 0.10 },
  light: { stops: ['#ffffff', '#ececf1'], rim: '#000000', rimOpacity: 0.06 },
  midnight: { stops: ['#1d2540', '#0b0e1c'], rim: '#9fb4ff', rimOpacity: 0.14 },
  charcoal: { stops: ['#2f2f33', '#1b1b1e'], rim: '#ffffff', rimOpacity: 0.16 },
  crimson: { stops: ['#5e030d', '#39010d'], rim: '#c52947', rimOpacity: 0.55 },
  // Black tile with a soft grey bevel just inside the edge, after the founder's split-ring reference.
  black: { stops: ['#151618', '#111213'], rim: '#9a9a9a', rimOpacity: 0.9, bevel: { colour: '#7a7a7a', width: 9, blur: 3 } },
};

/** Two Photos-like rosettes, one per lobe, whose inner petals meet at the crossing. */
function twinStations(perLobe, a) {
  const out = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < perLobe; i++) {
      const t = (i / perLobe) * 360 + (side < 0 ? 180 : 0) + 180 / perLobe;
      const r = (t * Math.PI) / 180;
      const frac = ((side < 0 ? 0 : 0.5) + ((i / perLobe) * 0.5)) % 1;
      out.push({ x: side * a + Math.cos(r) * a * 0.52, y: Math.sin(r) * a * 0.52, angle: t + 90, frac });
    }
  }
  return out;
}

export const CONCEPTS = [
  { id: 'a-petal-loop', name: '花瓣环 Petal Loop', tile: 'dark', note: '24 枚窄花瓣横跨 ∞ 走向，像 Photos 花瓣横跨圆环；白色指针、深色描边。',
    stations: () => loopStations(24, { a: 310, k: 1.1, phase: 0.5 }),
    petals: { orient: 'normal', petal: [150, 60], opacity: 0.8, blend: 'normal' }, pointer: 'white' },
  { id: 'b-ribbon', name: '玻璃丝带 Glass Ribbon', tile: 'light', note: '18 枚花瓣顺 ∞ 走向排成丝带，浅色底、正片叠底，深色指针。',
    stations: () => loopStations(18, { a: 320, k: 1.2, phase: 0.5 }),
    petals: { orient: 'tangent', petal: [175, 92], opacity: 0.72, blend: 'multiply', sat: 82, light: 62 }, pointer: 'ink' },
  { id: 'c-twin-bloom', name: '双生花 Twin Bloom', tile: 'dark', note: '两朵 7 瓣 Photos 式花各占一个环，内侧花瓣在交叉点汇合；白色指针。',
    stations: () => twinStations(7, 180),
    petals: { orient: 'normal', petal: [150, 84], opacity: 0.78, blend: 'normal' }, pointer: 'white' },
  { id: 'd-wide-glass', name: '宽环玻璃 Wide Glass', tile: 'midnight', note: '12 枚宽花瓣顺 ∞ 走向，环更扁更宽；午夜蓝底，磨砂玻璃指针。',
    stations: () => loopStations(12, { a: 340, k: 0.82, phase: 0.5 }),
    petals: { orient: 'tangent', petal: [215, 118], opacity: 0.72, blend: 'normal', hueStart: 200 },
    pointer: 'glass' },
  { id: 'e-petal-ring', name: '花瓣环光标 Petal Ring', tile: 'charcoal',
    note: '四枚透镜形花瓣围成环，暖黄与淡紫渐变到白；中心为 iPadOS 式深色磨砂柔光指针。',
    mark: petalRingMark, menubar: petalRingMenubar, markScale: 0.98 },
  { id: 'f-swirl-orb', name: '绯红光球 Swirl Orb', tile: 'crimson',
    note: '创始人参考图的矢量重绘：白金橙红螺旋光球，深红底板与深红圆角指针。',
    mark: swirlOrbMark, menubar: swirlOrbMenubar, markScale: 1.02 },
  { id: 'g-split-ring', name: '分环光标 Split Ring', tile: 'black',
    note: '创始人参考图的矢量重绘：两段粗环，白、桃、橙渐变，内缘红色光晕；黑色底板，中心为白色圆角指针（展开时 Dock 图标换成白色圆盘与黑色对勾）。',
    mark: splitRingMark, openMark: splitRingCheckMark, menubar: splitRingMenubar, markScale: SPLIT_RING_SCALE,
    // The white ring and pointer need a dark coin behind them on a light desktop.
    backing: { r: 452, fill: '#141516' } },
];

/** The mark alone, centred on (0,0); `scale` resizes it. Returns { defs, body }. */
export function markLayers(c, scale = 1, idp = c.id) {
  if (c.mark) {
    const m = c.mark(idp);
    return { defs: m.defs, body: `<g transform="scale(${scale})">${m.body}</g>` };
  }
  const p = petals(`${idp}-p`, c.stations(), c.petals);
  const ptr = pointer(`${idp}-c`, 0, 0, 240, c.pointer);
  return { defs: p.defs + ptr.defs, body: `<g transform="scale(${scale})">${p.body}${ptr.body}</g>` };
}

/** Full 1024 macOS icon: squircle tile on the 824 px grid square (100 px margin), drop shadow, mark. */
export function iconSvg(c, tileName = c.tile) {
  const t = TILES[tileName];
  const tile = squircle(100, 100, 824);
  // Multiply only works on a light tile; a dark tile shows the same petals with plain alpha.
  const cc = tileName === 'light' ? c : { ...c, petals: { ...c.petals, blend: 'normal' } };
  const m = markLayers(cc, 0.86 * (c.markScale ?? 1), `${c.id}-${tileName}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">`
    + `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.stops[0]}"/>`
    + `<stop offset="1" stop-color="${t.stops[1]}"/></linearGradient>`
    + '<filter id="tsh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="10"'
    + ' flood-color="#000" flood-opacity="0.3"/></filter>'
    + (t.bevel ? `<filter id="bev"><feGaussianBlur stdDeviation="${t.bevel.blur}"/></filter>` : '')
    + `<clipPath id="clip"><path d="${tile}"/></clipPath>${m.defs}</defs>`
    + `<path d="${tile}" fill="url(#bg)" filter="url(#tsh)"/>`
    + `<g clip-path="url(#clip)"><g transform="translate(512 512)">${m.body}</g></g>`
    + (t.bevel ? `<path d="${tile}" fill="none" stroke="${t.bevel.colour}" stroke-width="${t.bevel.width * 2}"`
      + ' clip-path="url(#clip)" filter="url(#bev)"/>' : '')
    + `<path d="${tile}" fill="none" stroke="${t.rim}" stroke-opacity="${t.rimOpacity}" stroke-width="2"/></svg>`;
}

/** Transparent cursor-companion glyph: the mark without the tile, square canvas of `size`. */
export function glyphSvg(c, size = 1024) {
  const m = markLayers(c, (size / 1024) * 1.06 * (c.markScale ?? 1), `${c.id}-glyph`);
  const k = (size / 1024) * 1.06 * (c.markScale ?? 1), b = c.backing;
  const coin = b ? `<circle r="${b.r * k}" fill="${b.fill}"${b.rim ? ` stroke="${b.rim}" stroke-width="${6 * k}"` : ''}/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`
    + `<defs>${m.defs}</defs><g transform="translate(${size / 2} ${size / 2})">${coin}${m.body}</g></svg>`;
}

/**
 * Menu-bar template: a solid ∞ stroke with a pointer cut out of the crossing, black on transparent.
 * Drawn on a 36 unit canvas (18 pt @2x); AppKit tints it because the file name ends in "Template".
 */
export function menubarSvg(px) {
  const st = loopStations(240, { a: 16.6, k: 1.2, phase: 0 });
  const d = `M${st.map((s) => `${f(s.x + 18)} ${f(s.y + 18)}`).join(' L')} Z`;
  const ptr = 'M0 0 L0 17 L4.2 13.2 L7 19.6 L10 18.3 L7.3 12 L12.6 12 Z';
  const tr = `translate(${f(18 - 3.4)} ${f(18 - 7.4)}) scale(0.76)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 36 36">`
    + '<defs><mask id="m"><rect width="36" height="36" fill="#fff"/>'
    + `<path d="${ptr}" transform="${tr}" fill="#000" stroke="#000" stroke-width="3.2" stroke-linejoin="round"/></mask></defs>`
    + `<path d="${d}" fill="none" stroke="#000" stroke-width="2.7" stroke-linejoin="round" mask="url(#m)"/>`
    + `<path d="${ptr}" transform="${tr}" fill="#000"/></svg>`;
}
