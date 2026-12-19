// Foreground input for apps that must not get background events (keyguard.js). Mac WeChat 4.2 logged
// the account out 0.65 s after a Return posted to its process in the background (CGEventPostToPid,
// 2026-12-16); with WeChat in front, the same clicks, a pasted message and Return posted at the HID
// event tap sent the message and kept the session (2026-12-17). So here the app comes to the front
// (pen.js bringUp), every click, key and paste is posted at the HID tap only after checking that the
// app is still the front app, text goes in through the clipboard (one cmd+V: an input method would
// take typed letters as pinyin), and afterwards the clipboard, the pointer and the app that was in
// front come back. macOS only; posting HID events needs the Accessibility the service already has.
import { execFile } from "node:child_process";
import { bringUp, frontApp, movePointer, pointerAt, restore, sameFrame, sameShape, stillUp } from "./pen.js";
import { toScreen } from "./window.js";

const MAX_REGAINS = 3;
const FLAGS = { cmd: 0x100000, command: 0x100000, super: 0x100000, meta: 0x100000, shift: 0x20000, alt: 0x80000, opt: 0x80000, option: 0x80000, ctrl: 0x40000, control: 0x40000 };
const NAMED = {
  return: 36, enter: 36, kp_enter: 76, tab: 48, space: 49, backspace: 51, delete: 117, escape: 53, esc: 53,
  left: 123, right: 124, down: 125, up: 126, home: 115, end: 119, page_up: 116, prior: 116, page_down: 121, next: 121,
};
const CHARS = "asdfhgzxcv\0bqweryt123465=97-80]ou[ip\rlj'k;\\,/nm.\0 `"; // index = macOS virtual key code
const SHIFTED = { "!": "1", "@": "2", "#": "3", $: "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0", _: "-", "+": "=", "{": "[", "}": "]", "|": "\\", ":": ";", '"': "'", "<": ",", ">": ".", "?": "/", "~": "`" };

// An xdotool-style key spec ("Return", "cmd+a", "ctrl+shift+Tab") -> [macOS key code, flags].
export function parseKey(spec) {
  const parts = String(spec).split("+").map((s) => s.trim()).filter(Boolean);
  const token = parts.pop();
  if (!token) throw new Error("empty key spec");
  let flags = 0;
  for (const m of parts) {
    if (!(m.toLowerCase() in FLAGS)) throw new Error(`unknown modifier: ${m}`);
    flags |= FLAGS[m.toLowerCase()];
  }
  if (token.toLowerCase() in NAMED) return [NAMED[token.toLowerCase()], flags];
  let ch = token.length === 1 ? token : null;
  if (ch && ch in SHIFTED) { ch = SHIFTED[ch]; flags |= FLAGS.shift; }
  if (ch && ch !== ch.toLowerCase()) { ch = ch.toLowerCase(); flags |= FLAGS.shift; }
  const code = ch ? CHARS.indexOf(ch) : -1;
  if (code < 0 || ch === "\0") throw new Error(`unknown key: ${token}`);
  return [code, flags];
}

// argv: mode, target pid, argument. Each post first checks that the target is the front app; a
// click also checks that no other app's window covers the point. "front-lost" / "covered" errors
// mean nothing was posted for that action.
const JXA = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run(argv) {
  const mode = argv[0], pid = Number(argv[1]);
  const src = $.CGEventSourceCreate($.kCGEventSourceStateHIDSystemState);
  const must = () => { const f = $.NSWorkspace.sharedWorkspace.frontmostApplication; if (f.processIdentifier !== pid) throw new Error('front-lost:' + ObjC.unwrap(f.localizedName) + ':'); };
  const key = (code, flags) => {
    const d = $.CGEventCreateKeyboardEvent(src, code, true), u = $.CGEventCreateKeyboardEvent(src, code, false);
    $.CGEventSetFlags(d, flags); $.CGEventSetFlags(u, flags);
    must(); $.CGEventPost($.kCGHIDEventTap, d); delay(0.03); $.CGEventPost($.kCGHIDEventTap, u); delay(0.06);
  };
  if (mode === 'click') {
    const p = JSON.parse(argv[2]);
    // The topmost normal window at the point must be the app's. WeChat answers no AX hit test, so this
    // reads the window list; a window covering a whole display exactly is another tool's click-through
    // overlay (pen.js does the same), not a cover.
    const S = $.NSScreen.screens; const H0 = S.objectAtIndex(0).frame.size.height; const scr = [];
    for (let i = 0; i < S.count; i++) { const r = S.objectAtIndex(i).frame; scr.push([r.origin.x, H0 - r.origin.y - r.size.height, r.size.width, r.size.height]); }
    const overlay = (o) => scr.some((r) => [o.X, o.Y, o.Width, o.Height].every((v, k) => Math.abs(v - r[k]) < 1));
    const wins = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0))) || [];
    const top = wins.find((w) => { const b = w.kCGWindowBounds; return w.kCGWindowLayer === 0 && w.kCGWindowAlpha > 0 && (w.kCGWindowOwnerPID === pid || !overlay(b)) && p[0] >= b.X && p[0] < b.X + b.Width && p[1] >= b.Y && p[1] < b.Y + b.Height; });
    if (!top || top.kCGWindowOwnerPID !== pid) throw new Error('covered');
    for (const t of [$.kCGEventMouseMoved, $.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) {
      must(); $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(src, t, { x: p[0], y: p[1] }, $.kCGMouseButtonLeft)); delay(0.06);
    }
    return 'clicked';
  }
  if (mode === 'keys') { for (const [c, f] of JSON.parse(argv[2])) key(c, f); return 'pressed'; }
  if (mode === 'paste') {
    const pb = $.NSPasteboard.generalPasteboard; const saved = [];
    const items = pb.pasteboardItems;
    for (let i = 0; i < (items.isNil() ? 0 : items.count); i++) {
      const it = items.objectAtIndex(i); const types = it.types; const kept = [];
      for (let j = 0; j < types.count; j++) { const t = types.objectAtIndex(j); const d = it.dataForType(t); if (!d.isNil()) kept.push([t, d]); }
      saved.push(kept);
    }
    pb.clearContents; pb.setStringForType($(argv[2]), $.NSPasteboardTypeString); delay(0.1);
    try { key(9, 0x100000); delay(0.5); } finally {
      pb.clearContents;
      if (saved.length) {
        const out = $.NSMutableArray.array;
        for (const kept of saved) { const it = $.NSPasteboardItem.alloc.init; for (const [t, d] of kept) it.setDataForType(d, t); out.addObject(it); }
        pb.writeObjects(out);
      }
    }
    return 'pasted';
  }
  throw new Error('unknown mode ' + mode);
}`;

function jxa(...args) {
  return new Promise((ok, fail) => execFile("osascript", ["-l", "JavaScript", "-e", JXA, ...args], { timeout: 30000 },
    (e, out, err) => (e ? fail(new Error((err || e.message).trim())) : ok(out.trim()))));
}

// One plan's foreground: start() brings the app up, click/type/key post input, end() gives the
// pointer and the front back. `size` is the frame click pixels were measured on; `window` the
// window that frame shows. deps replace the pen.js helpers and the poster in tests.
export class FrontSession {
  constructor(app, { size, window, deps = {} } = {}) {
    this.app = app;
    this.size = size;
    this.id = window?.id;
    this.d = { bringUp, frontApp, movePointer, pointerAt, restore, stillUp, post: jxa, ...deps };
    this.regains = 0;
  }

  async start() {
    this.was = await this.d.frontApp();
    this.pointer = await this.d.pointerAt();
    this.frame = await this.d.bringUp(this.app, this.id);
    if (!this.frame) throw new Error(`${this.app} did not come to the front; nothing was sent`);
    if (this.size && !sameShape(this.size, this.frame)) throw new Error(`the ${this.app} window in front is not the one the last screenshot shows; take a new screenshot; nothing was sent`);
    return this;
  }

  // The app is still in front with its window where it was, or is brought back once more. deps.check
  // (frontplan.js: the window still has the title the plan named) runs first and throws to stop.
  async ensure() {
    if (this.d.check) await this.d.check();
    if (await this.d.stillUp(this.app, this.frame, this.id)) return;
    if (++this.regains > MAX_REGAINS) throw new Error(`${this.app} kept losing the front; stopped`);
    const again = await this.d.bringUp(this.app, this.id);
    if (!again || !sameFrame(again, this.frame)) throw new Error(`${this.app}'s window moved or was covered; stopped`);
  }

  async send(mode, arg, what) {
    await this.ensure();
    try { return await this.d.post(mode, String(this.frame.pid), arg); } catch (e) {
      const lost = /front-lost:([^:]*):/.exec(e.message);
      if (lost) throw new Error(`another app (${lost[1] || "?"}) took the front before the ${what}; it was not sent`);
      if (/covered/.test(e.message)) throw new Error(`the ${what} point is not on a ${this.app} window (another window covers it); nothing was clicked`);
      throw e;
    }
  }

  click(point) {
    const p = toScreen(point, this.size, this.frame);
    if (!p) throw new Error("click needs [x, y] pixels of the last screenshot");
    return this.send("click", JSON.stringify(p), "click");
  }

  type(text) { return this.send("paste", String(text), "text"); }

  key(spec) { return this.send("keys", JSON.stringify([parseKey(spec)]), `key ${spec}`); }

  async end() {
    if (this.pointer) await this.d.movePointer(this.pointer).catch(() => {});
    await this.d.restore(this.was).catch(() => {});
  }
}
