// Accessibility reads used to verify a typing target before a single key is sent, and Vision text
// recognition for tools whose panels expose no accessibility tree (the screen pixels are then
// the only independent check of what the field holds).
import { join } from "node:path";
import { tmpdir } from "node:os";
import { rmSync } from "node:fs";
import { jxa, run } from "./sh.js";

// The focused element of one app: {role, placeholder, description, value}, or null.
const FOCUS = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function run(argv) {
  const a = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]);
  if (!a.count) return "null";
  const app = $.AXUIElementCreateApplication(a.objectAtIndex(0).processIdentifier);
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? ObjC.castRefToObject(r[0]) : null; };
  const str = (el, n) => { const v = get(el, n); if (!v) return ""; const u = ObjC.unwrap(v); return typeof u === "string" ? u : ""; };
  const f = get(app, "AXFocusedUIElement");
  if (!f) return "null";
  return JSON.stringify({ role: str(f, "AXRole"), placeholder: str(f, "AXPlaceholderValue"), description: str(f, "AXDescription"), value: str(f, "AXValue") });
}`;
export const focusedIn = async (bundle) => JSON.parse(await jxa(FOCUS, [bundle]));

// Presses the close button of the app's window whose title is argv[1]. "closed" or "none".
const CLOSE = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function run(argv) {
  const a = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]);
  if (!a.count) return "none";
  const app = $.AXUIElementCreateApplication(a.objectAtIndex(0).processIdentifier);
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? ObjC.castRefToObject(r[0]) : null; };
  const ws = get(app, "AXWindows"); if (!ws) return "none";
  for (let i = 0; i < ws.count; i++) {
    const w = ws.objectAtIndex(i), t = get(w, "AXTitle");
    if (!t || ObjC.unwrap(t) !== argv[1]) continue;
    const b = get(w, "AXCloseButton");
    if (b && $.AXUIElementPerformAction(b, $("AXPress")) === 0) return "closed";
  }
  return "none";
}`;
export const closeWindow = (bundle, title) => jxa(CLOSE, [bundle, title]);

// Presses the app's first menu-bar (status) item, as a click on its icon does. "pressed" or "none".
const STATUS = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function run(argv) {
  const a = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]);
  if (!a.count) return "none";
  const app = $.AXUIElementCreateApplication(a.objectAtIndex(0).processIdentifier);
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? ObjC.castRefToObject(r[0]) : null; };
  const bar = get(app, "AXExtrasMenuBar"); if (!bar) return "none";
  const items = get(bar, "AXChildren"); if (!items || !items.count) return "none";
  return $.AXUIElementPerformAction(items.objectAtIndex(0), $("AXPress")) === 0 ? "pressed" : "none";
}`;
export const pressStatusItem = (bundle) => jxa(STATUS, [bundle]);

// Text lines Vision reads in an image file (fast recognition, no language correction).
const OCR = `ObjC.import('Foundation'); ObjC.import('Vision');
function run(argv) {
  const h = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(argv[0]), $({}));
  const req = $.VNRecognizeTextRequest.alloc.init;
  req.recognitionLevel = 0; req.usesLanguageCorrection = false;
  h.performRequestsError($([req]), null);
  const res = req.results, out = [];
  for (let i = 0; i < res.count; i++) { const c = res.objectAtIndex(i).topCandidates(1); if (c.count) out.push(ObjC.unwrap(c.objectAtIndex(0).string)); }
  return out.join("\\n");
}`;

// Text on screen inside rect {x, y, w, h} (global points, main display).
export async function screenText(rect) {
  const file = join(tmpdir(), `osd-compare-ocr-${process.pid}-${Date.now()}.png`);
  await run("screencapture", ["-x", "-R", `${rect.x},${rect.y},${rect.w},${rect.h}`, file]);
  try { return await jxa(OCR, [file], 60000); } finally { rmSync(file, { force: true }); }
}

// Text on screen inside rect with each line's box in global points: [{text, x, y, w, h}].
const BOXES = `ObjC.import('Foundation'); ObjC.import('Vision');
function run(argv) {
  const h = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(argv[0]), $({}));
  const r = $.VNRecognizeTextRequest.alloc.init;
  h.performRequestsError($([r]), null);
  const o = [];
  for (let i = 0; i < r.results.count; i++) {
    const x = r.results.objectAtIndex(i), b = x.boundingBox;
    o.push({ t: ObjC.unwrap(x.topCandidates(1).objectAtIndex(0).string), x: b.origin.x, y: b.origin.y, w: b.size.width, h: b.size.height });
  }
  return JSON.stringify(o);
}`;
export async function screenBoxes(rect) {
  const file = join(tmpdir(), `osd-compare-ocrb-${process.pid}-${Date.now()}.png`);
  await run("screencapture", ["-x", "-R", `${rect.x},${rect.y},${rect.w},${rect.h}`, file]);
  try {
    return JSON.parse(await jxa(BOXES, [file], 60000)).map((b) => ({ text: b.t, x: rect.x + b.x * rect.w, y: rect.y + (1 - b.y - b.h) * rect.h, w: b.w * rect.w, h: b.h * rect.h }));
  } finally { rmSync(file, { force: true }); }
}

// Whether OCR text shows the end of `typed` (a long prompt scrolls inside a one-line field).
export function showsTyped(ocr, typed) {
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const want = norm(typed), got = norm(ocr);
  return got.includes(want.slice(-Math.min(want.length, 16)));
}
