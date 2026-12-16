// Window geometry for the HUD's cursor companion. The computer-use runtime works in window
// frame pixels and exposes no window position, so the window's frame in global screen points
// (top-left origin of the main display, the CoreGraphics convention) comes from
// CGWindowListCopyWindowInfo through JXA. It needs no permission and never activates the app.
import { execFile } from "node:child_process";

const JXA = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run(argv) {
  const want = argv[0]; const pids = [];
  const byId = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(want);
  for (let i = 0; i < byId.count; i++) pids.push(byId.objectAtIndex(i).processIdentifier);
  if (!pids.length) {
    const all = $.NSWorkspace.sharedWorkspace.runningApplications;
    for (let i = 0; i < all.count; i++) {
      const a = all.objectAtIndex(i);
      const name = ObjC.unwrap(a.localizedName);
      const path = ObjC.unwrap(a.bundleURL ? a.bundleURL.path : null);
      if (name === want || path === want || (name && name.toLowerCase() === want.toLowerCase())) pids.push(a.processIdentifier);
    }
  }
  // Front-to-back order. Prefer a visible window; a window on another Space is still reported,
  // skipping display-sized backing windows that some apps keep off screen.
  const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListExcludeDesktopElements, 0)));
  const screens = []; const S = $.NSScreen.screens; for (let i = 0; i < S.count; i++) screens.push(S.objectAtIndex(i).frame.size.width);
  const mine = all.filter((w) => pids.includes(w.kCGWindowOwnerPID) && w.kCGWindowLayer === 0 && w.kCGWindowBounds.Width > 50 && w.kCGWindowBounds.Height > 50);
  const w = mine.find((w) => w.kCGWindowIsOnscreen) ?? mine.find((w) => !screens.includes(w.kCGWindowBounds.Width));
  return w ? JSON.stringify({ x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, width: w.kCGWindowBounds.Width, height: w.kCGWindowBounds.Height, id: w.kCGWindowNumber }) : "null";
}`;

const cache = new Map();

// Frontmost on-screen window of `app` (bundle id, name or .app path), or null. Cached briefly:
// a plan's steps run within a second of each other and windows rarely move meanwhile.
export function windowFrame(app, maxAgeMs = 1500) {
  const hit = cache.get(app);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.value;
  const value = new Promise((ok) => {
    execFile("osascript", ["-l", "JavaScript", "-e", JXA, app], { timeout: 5000 }, (err, out) => {
      if (err) return ok(null);
      try { ok(JSON.parse(out.trim())); } catch { ok(null); }
    });
  });
  cache.set(app, { at: Date.now(), value });
  return value;
}

// Window frame pixels -> global screen points. `size` is the frame the point was measured on.
export function toScreen(point, size, frame) {
  if (!point || !size || !frame) return null;
  const sx = size.width / frame.width;
  const sy = size.height / frame.height;
  return [Math.round((frame.x + point[0] / sx) * 10) / 10, Math.round((frame.y + point[1] / sy) * 10) / 10];
}
