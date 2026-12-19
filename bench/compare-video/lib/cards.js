// PNG cards drawn with AppKit through JXA (this ffmpeg build has no drawtext): the composite's
// header and labels, the timer band frames, and the reel's scoreboard. A spec is
// {frames: [{file, w, h, bg?, items: [{type: "text", text, x, y, size, weight, color, align} |
// {type: "rect", x, y, w, h, color, radius?}]}]} with top-left coordinates in pixels; weight is
// "bold", "regular" or "mono" (tabular digits); colours are #rrggbb or #rrggbbaa.
import { writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jxa } from "./sh.js";

const DRAW = `ObjC.import('AppKit');
function color(h) {
  const n = parseInt(h.slice(1, 7), 16), a = h.length > 7 ? parseInt(h.slice(7, 9), 16) / 255 : 1;
  return $.NSColor.colorWithSRGBRedGreenBlueAlpha(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, a);
}
function font(size, weight) {
  if (weight === 'mono') return $.NSFont.monospacedDigitSystemFontOfSizeWeight(size, 0.4);
  return weight === 'bold' ? $.NSFont.boldSystemFontOfSize(size) : $.NSFont.systemFontOfSize(size);
}
function run(argv) {
  const spec = JSON.parse(ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(argv[0], 4, null)));
  for (const f of spec.frames) {
    const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
      null, f.w, f.h, 8, 4, true, false, 'NSDeviceRGBColorSpace', 0, 0);
    const ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
    $.NSGraphicsContext.saveGraphicsState;
    $.NSGraphicsContext.setCurrentContext(ctx);
    if (f.bg) { color(f.bg).setFill; $.NSBezierPath.fillRect($.NSMakeRect(0, 0, f.w, f.h)); }
    for (const it of f.items) {
      if (it.type === 'rect') {
        color(it.color).setFill;
        const r = $.NSMakeRect(it.x, f.h - it.y - it.h, it.w, it.h);
        (it.radius ? $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius(r, it.radius, it.radius) : $.NSBezierPath.bezierPathWithRect(r)).fill;
        continue;
      }
      const attrs = $.NSDictionary.dictionaryWithObjectsForKeys($([font(it.size, it.weight), color(it.color)]),
        $([$.NSFontAttributeName, $.NSForegroundColorAttributeName]));
      const s = $(it.text), sz = s.sizeWithAttributes(attrs);
      const x = it.align === 'center' ? it.x - sz.width / 2 : it.align === 'right' ? it.x - sz.width : it.x;
      s.drawAtPointWithAttributes($.NSMakePoint(x, f.h - it.y - sz.height), attrs);
    }
    ctx.flushGraphics;
    $.NSGraphicsContext.restoreGraphicsState;
    rep.representationUsingTypeProperties(4, $({})).writeToFileAtomically($(f.file), true);
  }
  return String(spec.frames.length);
}`;

// Draws every frame of the spec; batches keep one osascript process per few hundred frames.
export async function drawCards(frames, batch = 300) {
  for (let i = 0; i < frames.length; i += batch) {
    const file = join(tmpdir(), `osd-compare-cards-${process.pid}-${i}.json`);
    writeFileSync(file, JSON.stringify({ frames: frames.slice(i, i + batch) }));
    try { await jxa(DRAW, [file], 600000); } finally { rmSync(file, { force: true }); }
  }
}

export const text = (t, x, y, size, color = "#ffffff", weight = "regular", align = "left") => ({ type: "text", text: String(t), x, y, size, color, weight, align });
export const rect = (x, y, w, h, color, radius = 0) => ({ type: "rect", x, y, w, h, color, radius });
