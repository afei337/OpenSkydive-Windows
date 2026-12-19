#!/usr/bin/env node
// Finds when a text shows in a recorded take, by reading frames with Vision text recognition.
//
//   node bench/compare-video/scan-text.js <take.mov> <regex> [--every 0.5]
//
// Prints JSON {ranges: [{from_s, to_s}], hits: [{t, text}]} in recording seconds, ready to copy
// into a take row's blur_ranges (compose.js). Used to find personal data a tool brought on screen
// (pdf-to-sheet: Numbers' iCloud document browser lists the user's .numbers files; the pattern
// '[^.\s]\.numbers\b|Numbers [—–-] iCloud' finds it without matching "fr...Numbers sheet." in a tool's
// own panel). Checked 2026-12-17: positive on a take that shows the text, empty on blurred/clean ones.
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jxa, run } from "./lib/sh.js";

const [video, pattern] = process.argv.slice(2);
const i = process.argv.indexOf("--every");
const every = i > 0 ? Number(process.argv[i + 1]) : 0.5;

const OCR_ALL = `ObjC.import('Foundation'); ObjC.import('Vision');
function run(argv) {
  const fm = $.NSFileManager.defaultManager, dir = argv[0];
  const names = ObjC.deepUnwrap(fm.contentsOfDirectoryAtPathError(dir, null)).filter((n) => n.endsWith('.png')).sort();
  const out = {};
  for (const n of names) {
    const h = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(dir + '/' + n), $({}));
    const r = $.VNRecognizeTextRequest.alloc.init;
    r.recognitionLevel = 1;
    h.performRequestsError($([r]), null);
    const lines = [];
    for (let k = 0; k < r.results.count; k++) lines.push(ObjC.unwrap(r.results.objectAtIndex(k).topCandidates(1).objectAtIndex(0).string));
    out[n] = lines;
  }
  return JSON.stringify(out);
}`;

async function main() {
  if (!video || !pattern) { console.error("usage: scan-text.js <take.mov> <regex> [--every 0.5]"); return 2; }
  const re = new RegExp(pattern, "i");
  const dir = mkdtempSync(join(tmpdir(), "osd-scan-"));
  try {
    await run("ffmpeg", ["-v", "error", "-hwaccel", "videotoolbox", "-i", video, "-vf", `fps=1/${every},scale=800:-2`, join(dir, "f%05d.png")], { timeout: 600000 });
    const text = JSON.parse(await jxa(OCR_ALL, [dir], 1800000));
    const hits = [];
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".png")).sort()) {
      const t = (Number(name.slice(1, 6)) - 1) * every;
      const line = (text[name] ?? []).find((l) => re.test(l));
      if (line) hits.push({ t, text: line });
    }
    const ranges = [];
    for (const h of hits) {
      const last = ranges[ranges.length - 1];
      if (last && h.t - last.to_s <= every * 1.5) last.to_s = h.t;
      else ranges.push({ from_s: h.t, to_s: h.t });
    }
    // A frame sampled every `every` seconds: widen each range by one sample on both sides.
    for (const r of ranges) { r.from_s = Math.max(0, +(r.from_s - every).toFixed(2)); r.to_s = +(r.to_s + every).toFixed(2); }
    console.log(JSON.stringify({ video, pattern, every, ranges, hits: hits.slice(0, 20) }, null, 1));
    return 0;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

main().then((c) => process.exit(c), (e) => { console.error(e.stack || e.message); process.exit(1); });
