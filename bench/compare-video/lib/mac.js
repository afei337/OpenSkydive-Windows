// macOS state the takes read and change: on-screen windows, which apps are shown or hidden, the
// front app, the appearance (Light, Dark or Auto) and the pointer. JXA only reads and sets these;
// nothing here types or clicks inside an app.
import { jxa, applescript, asq, run, cliclick } from "./sh.js";

// On-screen windows front to back, desktop elements excluded: {owner, pid, layer, name, x, y, w, h, alpha}.
const WINDOWS = `ObjC.import('CoreGraphics');
function run() {
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo((1 << 0) | (1 << 4), 0))) || [];
  return JSON.stringify(list.map((w) => ({ owner: w.kCGWindowOwnerName, pid: w.kCGWindowOwnerPID, layer: w.kCGWindowLayer,
    name: w.kCGWindowName || "", x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, w: w.kCGWindowBounds.Width,
    h: w.kCGWindowBounds.Height, alpha: w.kCGWindowAlpha })));
}`;
export const windows = async () => JSON.parse(await jxa(WINDOWS));

// Regular (Dock) apps: {bundle, name, pid, hidden, front, path}.
const APPS = `ObjC.import('AppKit');
function run() {
  const a = $.NSWorkspace.sharedWorkspace.runningApplications, out = [];
  for (let i = 0; i < a.count; i++) {
    const x = a.objectAtIndex(i);
    if (Number(x.activationPolicy) !== 0) continue;
    out.push({ bundle: ObjC.unwrap(x.bundleIdentifier) || null, name: ObjC.unwrap(x.localizedName), pid: x.processIdentifier,
      hidden: x.hidden, front: x.active, path: ObjC.unwrap(x.bundleURL.path) || null });
  }
  return JSON.stringify(out);
}`;
export const apps = async () => JSON.parse(await jxa(APPS));

// hide or unhide apps by pid; neither activates anything. NSRunningApplication's hide/unhide
// answer NO even when they work, so the result is every pid asked about that is still running.
const SHOW = `ObjC.import('AppKit');
function run(argv) {
  const hide = argv[0] === "hide", done = [];
  for (const p of argv.slice(1)) {
    const x = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(p));
    if (x.isNil()) continue;
    if (hide) x.hide; else x.unhide;
    done.push(Number(p));
  }
  return JSON.stringify(done);
}`;
export const hidePids = async (pids) => (pids.length ? JSON.parse(await jxa(SHOW, ["hide", ...pids.map(String)])) : []);
export const unhidePids = async (pids) => (pids.length ? JSON.parse(await jxa(SHOW, ["unhide", ...pids.map(String)])) : []);

// Brings an app to the front (a focus take: only for restoring the front app after a take).
const ACTIVATE = `ObjC.import('AppKit');
function run(argv) {
  const a = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]);
  return a.count ? String(a.objectAtIndex(0).activateWithOptions(0)) : "false";
}`;
export const activate = (bundle) => jxa(ACTIVATE, [bundle]);
export const frontApp = async () => (await apps()).find((a) => a.front)?.bundle ?? null;
// Any running app with this bundle id, menu-bar (accessory) apps included.
const RUNNING = `ObjC.import('AppKit');
function run(argv) { return String($.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]).count > 0); }`;
export const isRunning = async (bundle) => (await jxa(RUNNING, [bundle])) === "true";

// Appearance through SkyLight, the same switch System Settings > Appearance flips, including Auto.
const APPEARANCE = `ObjC.import('Foundation');
function run(argv) {
  $.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/SkyLight.framework').load;
  ObjC.bindFunction('SLSGetAppearanceThemeSwitchesAutomatically', ['bool', []]);
  ObjC.bindFunction('SLSSetAppearanceThemeSwitchesAutomatically', ['void', ['bool']]);
  ObjC.bindFunction('SLSGetAppearanceThemeLegacy', ['int', []]);
  ObjC.bindFunction('SLSSetAppearanceThemeLegacy', ['void', ['int']]);
  if (argv[0] === 'auto') $.SLSSetAppearanceThemeSwitchesAutomatically(true);
  else if (argv[0] === 'dark' || argv[0] === 'light') {
    $.SLSSetAppearanceThemeSwitchesAutomatically(false);
    $.SLSSetAppearanceThemeLegacy(argv[0] === 'dark' ? 1 : 0);
  }
  return JSON.stringify({ auto: $.SLSGetAppearanceThemeSwitchesAutomatically(), dark: $.SLSGetAppearanceThemeLegacy() === 1 });
}`;
export const appearance = async (set) => JSON.parse(await jxa(APPEARANCE, set ? [set] : []));
// The setting a later appearance(…) call restores: "auto", "dark" or "light".
export const appearanceSetting = (a) => (a.auto ? "auto" : a.dark ? "dark" : "light");

// Pointer position in global points (top-left origin of the main display).
const POINTER = `ObjC.import('AppKit');
function run() {
  const p = $.NSEvent.mouseLocation, h = $.NSScreen.screens.objectAtIndex(0).frame.size.height;
  return JSON.stringify({ x: Math.round(p.x), y: Math.round(h - p.y) });
}`;
export const pointer = async () => JSON.parse(await jxa(POINTER));
export const movePointer = (x, y) => cliclick(`m:${Math.round(x)},${Math.round(y)}`);

// Main display size in points and pixels.
const DISPLAY = `ObjC.import('AppKit');
function run() {
  const s = $.NSScreen.screens.objectAtIndex(0);
  return JSON.stringify({ w: s.frame.size.width, h: s.frame.size.height, scale: s.backingScaleFactor });
}`;
export const mainDisplay = async () => JSON.parse(await jxa(DISPLAY));

// Window 1 of an app: get or set its frame through System Events (no activation). With several
// processes of one bundle id (browser gateways run Chrome copies) the installed copy, under
// /Applications or /System/Applications, is the one meant.
// System Events reports one application file for all copies, so the copy is picked by pid here.
async function PROC(bundle) {
  const all = (await apps()).filter((a) => a.bundle === bundle);
  const pick = all.find((a) => /^\/(System\/)?Applications\//.test(a.path ?? "")) ?? all[0];
  const who = pick ? `first process whose unix id is ${pick.pid}` : `first process whose bundle identifier is ${asq(bundle)}`;
  // "w" is the front standard window: a browser bubble ("Translate this page?") can be window 1.
  return `tell application "System Events"
  tell (${who})
    set w to missing value
    try
      set w to first window whose subrole is "AXStandardWindow"
    end try
    if w is missing value and (count of windows) > 0 then set w to window 1`;
}
export async function windowFrame(bundle) {
  const out = await applescript(`${await PROC(bundle)}
    if w is missing value then return ""
    set {px, py} to position of w
    set {sw, sh} to size of w
    return (px as text) & "," & (py as text) & "," & (sw as text) & "," & (sh as text)
  end tell
end tell`).catch(() => "");
  if (!out) return null;
  const [x, y, w, h] = out.split(",").map(Number);
  return { x, y, w, h };
}
// Size first, then position (twice): a window with a fixed width is otherwise re-placed by the
// size change.
export const setWindowFrame = async (bundle, f) => applescript(`${await PROC(bundle)}
    if w is missing value then return
    set size of w to {${Math.round(f.w)}, ${Math.round(f.h)}}
    set position of w to {${Math.round(f.x)}, ${Math.round(f.y)}}
    delay 0.2
    set position of w to {${Math.round(f.x)}, ${Math.round(f.y)}}
  end tell
end tell`).catch(() => null);

// Quits an app by bundle id and waits for it to go; `open -g` starts one in the background.
export async function quit(bundle, timeout = 15000) {
  await applescript(`tell application id ${asq(bundle)} to quit`, timeout).catch(() => null);
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (!(await isRunning(bundle))) return true; await new Promise((r) => setTimeout(r, 250)); }
  return false;
}
export const launch = (bundle) => run("open", ["-g", "-b", bundle]);

// Whether two rectangles {x, y, w, h} overlap.
export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Process names (the window owner names) of apps by bundle id: running copies' names and the bundle's.
const NAMES = `ObjC.import('AppKit');
function run(argv) {
  const out = [];
  for (const b of argv) {
    // Running copies first: their names are the window owner names. LaunchServices may resolve
    // the bundle id to another copy whose CFBundleName differs ("Chrome" for "Google Chrome").
    const run = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(b);
    for (let i = 0; i < run.count; i++) out.push(ObjC.unwrap(run.objectAtIndex(i).localizedName));
    const u = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(b);
    if (u.isNil()) continue;
    const n = $.NSBundle.bundleWithURL(u).infoDictionary.objectForKey('CFBundleName');
    out.push(n.isNil() ? ObjC.unwrap(u.lastPathComponent).replace(/\\.app$/, '') : ObjC.unwrap(n));
  }
  return JSON.stringify([...new Set(out.filter(Boolean))]);
}`;
export const appNames = async (bundles) => (bundles.length ? JSON.parse(await jxa(NAMES, bundles)) : []);

// Keyboard input source: the current id, after selecting argv[0] when given (an input method such
// as a pinyin IME would turn typed English into other text, so takes type with ABC).
const INPUT = `ObjC.import('Carbon'); ObjC.import('Foundation');
function run(argv) {
  const id = (s) => ObjC.unwrap(ObjC.castRefToObject($.TISGetInputSourceProperty(s, $.kTISPropertyInputSourceID)));
  if (argv[0]) {
    const list = ObjC.castRefToObject($.TISCreateInputSourceList($({}), false));
    for (let i = 0; i < list.count; i++) if (id(list.objectAtIndex(i)) === argv[0]) { $.TISSelectInputSource(list.objectAtIndex(i)); break; }
  }
  return id($.TISCopyCurrentKeyboardInputSource());
}`;
export const inputSource = (select) => jxa(INPUT, select ? [select] : []);
export const ENGLISH_INPUT = "com.apple.keylayout.ABC";
