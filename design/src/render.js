// Renders the OpenSkydive concepts, app icon, companion glyph and menu-bar template to SVG and PNG.
// Usage: node design/src/render.js [recommended-concept-id]
// Needs playwright-core (PLAYWRIGHT_CORE=<path to package>) and Google Chrome; runs Chrome headless.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONCEPTS, iconSvg, glyphSvg, menubarSvg } from './concepts.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PW = process.env.PLAYWRIGHT_CORE
  || '/Volumes/MarsWork/Workspaces/Mars_agent/Mars_CRM/web/node_modules/playwright-core/index.js';
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const pick = process.argv[2] || 'g-split-ring';

const pw = await import(PW);
const chromium = pw.chromium ?? pw.default.chromium;
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage({ deviceScaleFactor: 1 });

/** Writes `svg` to disk (when `svgPath` is set) and renders it to a `px` square transparent PNG. */
async function render(svg, px, pngPath, svgPath) {
  if (svgPath) { mkdirSync(dirname(svgPath), { recursive: true }); writeFileSync(svgPath, svg); }
  mkdirSync(dirname(pngPath), { recursive: true });
  await page.setViewportSize({ width: px, height: px });
  const sized = svg.replace(/width="\d+" height="\d+"/, `width="${px}" height="${px}"`);
  await page.setContent(`<html><body style="margin:0;background:transparent">${sized}</body></html>`);
  await page.screenshot({ path: pngPath, omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } });
}

// 1. Concepts, each on its own tile, plus the same mark on the opposite tile for comparison.
for (const c of CONCEPTS) {
  await render(iconSvg(c), 1024, join(ROOT, 'concepts', `${c.id}.png`), join(ROOT, 'concepts', `${c.id}.svg`));
  const alt = c.tile === 'light' ? 'dark' : 'light';
  if (c.mark) continue;
  await render(iconSvg(c, alt), 1024, join(ROOT, 'concepts', `${c.id}-${alt}.png`), join(ROOT, 'concepts', `${c.id}-${alt}.svg`));
}

// 2. App icon: AppIcon.appiconset and OpenSkydive.icns from the recommended concept.
const rec = CONCEPTS.find((c) => c.id === pick);
if (!rec) throw new Error(`unknown concept ${pick}`);
const icon = iconSvg(rec);
const iconDir = join(ROOT, 'icon');
await render(icon, 1024, join(iconDir, 'OpenSkydive-1024.png'), join(iconDir, 'OpenSkydive.svg'));
const set = join(iconDir, 'AppIcon.appiconset');
const iconset = join(iconDir, 'OpenSkydive.iconset');
rmSync(set, { recursive: true, force: true });
rmSync(iconset, { recursive: true, force: true });
const images = [];
for (const pt of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const name = `icon_${pt}x${pt}${scale === 2 ? '@2x' : ''}.png`;
    await render(icon, pt * scale, join(set, name));
    await render(icon, pt * scale, join(iconset, name));
    images.push({ idiom: 'mac', size: `${pt}x${pt}`, scale: `${scale}x`, filename: name });
  }
}
writeFileSync(join(set, 'Contents.json'), `${JSON.stringify({ images, info: { version: 1, author: 'xcode' } }, null, 2)}\n`);
execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(iconDir, 'OpenSkydive.icns')]);
rmSync(iconset, { recursive: true, force: true });

// 2b. Open state: the same icon with the check, which the app shows on its Dock tile while the bar is open.
if (rec.openMark) {
  const open = iconSvg({ ...rec, id: `${rec.id}-open`, mark: rec.openMark });
  await render(open, 1024, join(iconDir, 'OpenSkydive-open-1024.png'), join(iconDir, 'OpenSkydive-open.svg'));
  const openSet = join(iconDir, 'OpenSkydive-open.iconset');
  rmSync(openSet, { recursive: true, force: true });
  for (const pt of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) await render(open, pt * scale, join(openSet, `icon_${pt}x${pt}${scale === 2 ? '@2x' : ''}.png`));
  }
  execFileSync('iconutil', ['-c', 'icns', openSet, '-o', join(iconDir, 'OpenSkydive-open.icns')]);
  rmSync(openSet, { recursive: true, force: true });
}

// 3. Cursor-companion glyph for the HUD: the mark without the tile, transparent.
const glyphDir = join(ROOT, 'glyph');
mkdirSync(glyphDir, { recursive: true });
writeFileSync(join(glyphDir, 'companion.svg'), glyphSvg(rec), { flag: 'w' });
for (const px of [64, 128, 256]) await render(glyphSvg(rec), px, join(glyphDir, `companion-${px}.png`));

// 4. Menu-bar template image, 18 pt at @1x and @2x.
const mb = join(ROOT, 'menubar');
const mbSvg = (rec.menubar ?? menubarSvg)(36);
await render(mbSvg, 18, join(mb, 'MenuBarTemplate.png'), join(mb, 'MenuBarTemplate.svg'));
await render(mbSvg, 36, join(mb, 'MenuBarTemplate@2x.png'));

await browser.close();
console.log(`rendered ${CONCEPTS.length} concepts; icon, glyph and menu bar from ${rec.id}`);
