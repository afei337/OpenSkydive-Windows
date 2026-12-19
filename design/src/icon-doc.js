// Writes the app icon as Icon Composer documents (design/icon/OpenSkydive.icon and OpenSkydive-open.icon), so
// macOS draws the tile, its Liquid Glass edge and the light, dark, tinted and clear looks itself (founder
// 2026-12-16: no grey frame of our own; white tile by day, black at night, dark ring and pointer on white).
// It also renders the open document through Icon Composer's ictool into OpenSkydive-open-{light,dark}.png: the
// app sets those on its Dock tile while the bar is open (DockTile.swift); at rest the system draws the tile.
// The rest document goes the same way into OpenSkydive-tile-{light,dark}.png, the tile alone for in-app use.
// Usage: node design/src/icon-doc.js   (needs playwright-core and Chrome, like render.js, and Xcode 26+)
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { f } from './mark.js';
import { splitRingRing, centre } from './ring.js';
import { TILE_W } from './ring-data.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PW = process.env.PLAYWRIGHT_CORE
  || '/Volumes/MarsWork/Workspaces/Mars_agent/Mars_CRM/web/node_modules/playwright-core/index.js';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ICTOOL = process.env.ICTOOL
  || '/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool';

/** The reference tile spans the whole 1024 pt canvas: Icon Composer supplies the tile itself. */
const K = 1024 / TILE_W;
const INK = '#141516';
const svg = (inner, defs = '') => '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">'
  + `<defs>${defs}</defs><g transform="translate(512 512) scale(${f(K * 1000) / 1000})">${inner}</g></svg>`;

const ring = (theme) => { const m = splitRingRing(`r-${theme}`, theme); return svg(m.body, m.defs); };
/** Layers in white: the glass layer is tinted by its fill, per appearance. */
const LAYERS = {
  'ring-dark.png': ring('dark'),
  'ring-light.png': ring('light'),
  'pointer.png': svg(centre('pointer', '#fff')),
  'disc.png': svg(centre('check', '#fff', '#fff').replace(/<polyline[^>]*\/>/, '')),
  'check.png': svg(centre('check', 'none', '#fff').replace(/<circle[^>]*\/>/, '')),
};

const rgb = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(5)).join(',');
const solid = (hex, a = 1) => ({ solid: `srgb:${rgb(hex)},${a.toFixed(5)}` });
const gradient = (a, b) => ({ 'linear-gradient': [`srgb:${rgb(a)},1.00000`, `srgb:${rgb(b)},1.00000`] });
/** A value per appearance: light (the default), dark and tinted. */
const per = (light, dark, tinted) => [{ value: light }, { appearance: 'dark', value: dark },
  ...(tinted === undefined ? [] : [{ appearance: 'tinted', value: tinted }])];

const group = (name, layers, extra = {}) => ({
  name, layers, lighting: 'individual', shadow: { kind: 'neutral', opacity: 0.5 }, specular: true,
  translucency: { enabled: false, value: 0 }, ...extra,
});
/** One ring layer whose image follows the appearance; a base image-name would win over the specializations. */
const ringGroup = group('ring', [{
  name: 'ring', glass: false, 'image-name-specializations': per('ring-light.png', 'ring-dark.png'),
}], { specular: false, shadow: { kind: 'neutral', opacity: 0.35 } });
/** The white-or-ink centre shape as one glass layer. */
const centreLayer = (name, image) => ({
  name, glass: true, 'image-name': image,
  'fill-specializations': per(solid(INK), solid('#ffffff'), solid('#ffffff')),
});

function doc(centreGroups) {
  return {
    'fill-specializations': per(gradient('#ffffff', '#eeeef2'), gradient('#18191b', '#0b0b0c')),
    groups: [...centreGroups, ringGroup],
    'supported-platforms': { squares: ['macOS'] },
  };
}

const DOCS = {
  'OpenSkydive.icon': doc([group('pointer', [centreLayer('pointer', 'pointer.png')])]),
  // Open state: a disc in the pointer's colour with the check cut out in the tile's colour.
  'OpenSkydive-open.icon': doc([
    group('check', [{ name: 'check', glass: false, 'image-name': 'check.png',
      'fill-specializations': per(solid('#ffffff'), solid(INK), solid(INK)) }], { specular: false, shadow: { kind: 'none', opacity: 0 } }),
    group('disc', [centreLayer('disc', 'disc.png')]),
  ]),
};

const pw = await import(PW);
const browser = await (pw.chromium ?? pw.default.chromium).launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1024, height: 1024 } });
for (const [name, body] of Object.entries(DOCS)) {
  const dir = join(ROOT, 'icon', name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'Assets'), { recursive: true });
  const used = new Set(JSON.stringify(body).match(/[a-z-]+\.png/g));
  for (const file of used) {
    await page.setContent(`<html><body style="margin:0;background:transparent">${LAYERS[file]}</body></html>`);
    await page.screenshot({ path: join(dir, 'Assets', file), omitBackground: true, clip: { x: 0, y: 0, width: 1024, height: 1024 } });
  }
  writeFileSync(join(dir, 'icon.json'), `${JSON.stringify(body, null, 2)}\n`);
}
// Open state as flat images on the macOS 1024 grid: the 824 px tile centred, as the Dock draws a bundle icon.
for (const [theme, rendition] of [['light', 'Default'], ['dark', 'Dark']]) {
  const tile = join(ROOT, 'icon', `.open-${theme}-tile.png`);
  execFileSync(ICTOOL, [join(ROOT, 'icon', 'OpenSkydive-open.icon'), '--export-image', '--output-file', tile,
    '--platform', 'macOS', '--rendition', rendition, '--width', '824', '--height', '824', '--scale', '1']);
  const src = `data:image/png;base64,${readFileSync(tile).toString('base64')}`;
  await page.setContent(`<html><body style="margin:0;background:transparent"><img src="${src}" style="position:absolute;left:100px;top:100px;width:824px;height:824px"></body></html>`);
  await page.screenshot({ path: join(ROOT, 'icon', `OpenSkydive-open-${theme}.png`), omitBackground: true, clip: { x: 0, y: 0, width: 1024, height: 1024 } });
  rmSync(tile);
}
// The tile alone per appearance, edge to edge (no Dock margin): the app shows it where it names itself
// (Settings sidebar, What's New), white by day and black at night like the Dock (AppIconTile in Glass.swift).
for (const [theme, rendition] of [['light', 'Default'], ['dark', 'Dark']]) {
  execFileSync(ICTOOL, [join(ROOT, 'icon', 'OpenSkydive.icon'), '--export-image', '--output-file', join(ROOT, 'icon', `OpenSkydive-tile-${theme}.png`),
    '--platform', 'macOS', '--rendition', rendition, '--width', '256', '--height', '256', '--scale', '1']);
}
await browser.close();
console.log(`wrote ${Object.keys(DOCS).join(', ')} in design/icon`);
