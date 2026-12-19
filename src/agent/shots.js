// Screenshots the planner sees, kept small enough for a hosted model's request limit. A full
// Retina window frame is a PNG of several megabytes; two of them pass the 2 MiB body cap in front
// of the OpenSkydive model gateway (HTTP 413 payload_too_large). Each frame goes to the model at
// most SHOT_WIDTH pixels wide, as JPEG where the platform can encode it, and the pixel coordinates
// the model answers with (click x/y, draw lines) are mapped back to the full frame, the space the
// executor's coordinate input reads. A frame whose OCR text lines quote frame pixels keeps its size
// (only its encoding changes), so the coordinates in that text and in the picture still agree.
// A planner on the norm1000yx convention (the hosted Mars models, Gemini-style) writes points as
// 0-1000 of the image's width and height whatever its pixel size: asked for pixels it still did,
// and its click on the Dark thumbnail (800, 90) landed above Light. With norm, the click tool asks
// for that scale and its x/y are mapped from it.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { imageSize } from "../vision/grounding.js";
import { scalePng } from "../executor/native/png.js";

export const SHOT_WIDTH = 1280;
const JPEG_QUALITY = 75;
const SMALL_BYTES = 200 * 1024; // a frame this small and narrow is sent as it is

// macOS: one sips call scales and re-encodes as JPEG. Elsewhere: plain JavaScript PNG scaling.
export function encodeShot(png, width) {
  if (process.platform !== "darwin") return Promise.resolve().then(() => (width < (imageSize(png)?.width ?? 0) ? scalePng(png, width) : png));
  const dir = mkdtempSync(join(tmpdir(), "osd-shot-"));
  const src = join(dir, "in.png");
  const out = join(dir, "out.jpg");
  writeFileSync(src, png);
  const args = ["-s", "format", "jpeg", "-s", "formatOptions", String(JPEG_QUALITY), "--resampleWidth", String(width), src, "--out", out];
  return new Promise((ok, fail) => {
    execFile("/usr/bin/sips", args, { timeout: 10000 }, (e) => {
      try {
        if (e) return fail(new Error(`could not encode the screenshot: ${e.message}`));
        ok(readFileSync(out));
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  });
}

export class Shots {
  constructor({ maxWidth = SHOT_WIDTH, encode = encodeShot, norm = false } = {}) {
    this.maxWidth = maxWidth;
    this.encode = encode;
    this.norm = norm;
    this.scales = new Map(); // app -> full frame width / width the model saw
    this.sizes = new Map(); // app -> full frame size {width, height}
  }

  // The planner's tools with the click coordinates described in the space this run reads.
  tools(list) {
    if (!this.norm) return list;
    return list.map((t) => (t.function.name !== "click" ? t : { ...t, function: { ...t.function, description: NORM_CLICK } }));
  }

  // The image to show the model for a frame of `app`. keepSize: the frame's pixels are quoted in text.
  async fit(app, png, { keepSize = false } = {}) {
    if (!png) return png;
    const size = imageSize(png);
    if (!size) return png;
    this.sizes.set(key(app), { width: size.width, height: size.height });
    const width = keepSize ? size.width : Math.min(size.width, this.maxWidth);
    if (width === size.width && png.length <= SMALL_BYTES) { this.scales.set(key(app), 1); return png; }
    let out;
    try { out = await this.encode(png, width); } catch { out = png; }
    const seen = imageSize(out)?.width ?? size.width;
    this.scales.set(key(app), size.width / seen);
    return out;
  }

  // Tool arguments with screenshot pixels mapped to full-frame pixels.
  toFrame(name, args) {
    const full = this.sizes.get(key(args?.app));
    if (this.norm && full && name === "click" && typeof args.x === "number" && typeof args.y === "number") {
      const at = (v, n) => Math.round((Math.min(1000, Math.max(0, v)) / 1000) * (n - 1));
      return { ...args, x: at(args.x, full.width), y: at(args.y, full.height) };
    }
    const s = this.scales.get(key(args?.app));
    if (!s || s === 1) return args;
    const up = (v) => Math.round(v * s);
    if (name === "click" && typeof args.x === "number" && typeof args.y === "number") return { ...args, x: up(args.x), y: up(args.y) };
    if (name === "draw" && Array.isArray(args.lines)) {
      return { ...args, lines: args.lines.map((l) => (Array.isArray(l) ? l.map((p) => (Array.isArray(p) ? p.map((v) => (typeof v === "number" ? up(v) : v)) : p)) : l)) };
    }
    return args;
  }
}

const NORM_CLICK = "Click one element: give element (index from observe), or description (found by vision on a screenshot), " +
  "or x and y on the screenshot's 0-1000 scale (0,0 top left, 1000,1000 bottom right, whatever its size in pixels).";

const key = (app) => String(app ?? "").toLowerCase();

// The screen text heading formatScreenText (screentext.js) writes: its coordinates are frame pixels.
export const quotesPixels = (text) => /Screen text \(on-device OCR of a \d+x\d+ frame/.test(text ?? "");
