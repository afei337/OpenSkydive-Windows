// The titled windows of an app, for apps whose content cannot be read or captured (WeChat 4.x sets
// its windows' sharing type to none, and its AX tree is empty). A WeChat chat opened as its own
// window (double-click in the chat list) is titled with the chat's name, so act {window: title}
// can aim keys and text at one chat without a screenshot (frontplan.js). macOS only.
import { execFile } from "node:child_process";
import { platform } from "./platform/index.js";

const JXA = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run(argv) {
  const want = argv[0].toLowerCase(); const pids = [];
  const all = $.NSWorkspace.sharedWorkspace.runningApplications;
  for (let i = 0; i < all.count; i++) { const a = all.objectAtIndex(i); if ((ObjC.unwrap(a.bundleIdentifier) || '').toLowerCase() === want || (ObjC.unwrap(a.localizedName) || '').toLowerCase() === want) pids.push(a.processIdentifier); }
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, 0))) || [];
  return JSON.stringify(list.filter((w) => pids.includes(w.kCGWindowOwnerPID) && w.kCGWindowLayer === 0 && w.kCGWindowName && w.kCGWindowBounds.Width > 200 && w.kCGWindowBounds.Height > 200)
    .map((w) => ({ id: w.kCGWindowNumber, title: w.kCGWindowName, onscreen: !!w.kCGWindowIsOnscreen, capturable: w.kCGWindowSharingState !== 0, x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, width: w.kCGWindowBounds.Width, height: w.kCGWindowBounds.Height })));
}`;

// [{id, title, onscreen, capturable, x, y, width, height}] for `app` (bundle id or name); [] elsewhere.
export function appWindows(app) {
  if (platform.name !== "darwin") return Promise.resolve([]);
  const name = String(app).split("/").filter(Boolean).pop().replace(/\.app$/i, "");
  return new Promise((ok) => execFile("osascript", ["-l", "JavaScript", "-e", JXA, name], { timeout: 5000 },
    (e, out) => { try { ok(e ? [] : JSON.parse(out.trim())); } catch { ok([]); } }));
}

// One line per on-screen titled window, for observe.
export function describeWindows(app, wins) {
  const shown = wins.filter((w) => w.onscreen);
  if (!shown.length) return "";
  return `Windows of ${app} (act {window: "<title>"} sends text and keys to that window; a chat opened as its own window is titled with the chat's name):\n` +
    shown.map((w) => `- ${JSON.stringify(w.title)}${w.capturable ? "" : " (the app blocks screenshots of it)"}`).join("\n");
}
