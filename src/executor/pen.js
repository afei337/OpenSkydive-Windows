// Foreground drawing with the real mouse. A background drag from the computer-use runtime reaches
// a PencilKit canvas (Notes drawings and Markup, Freeform) as a tap, so it draws nothing. Here the
// app comes to the front, each polyline is drawn as real HID events (down, many small drags, up)
// posted through CoreGraphics from JXA, then the pointer goes back where it was and the app that
// was in front before is brought back. Posting HID events needs the Accessibility permission the
// service already has. Lines arrive in window frame pixels (the screenshot's space) and become
// screen points only once the window has settled in front: activating an app whose window lives on
// another Space (beside a full-screen app) slides Spaces first, and until then the window is off
// screen or reports a passing frame.
import { execFile } from "node:child_process";
import { toScreen } from "./window.js";

const STEP_PT = 3; // drag event spacing along a segment: PencilKit smooths between samples
const EVENT_S = 0.004; // pause between drag events
const CHUNK = 6; // polylines per osascript call: an interrupt lands between chunks
const OWN_BUNDLE = "fun.brezza.openskydive.app";
const SETTLE_MS = 4000;
const SETTLE_READS = 3; // equal reads in a row
const AFTER_SETTLE_MS = 250; // the Space slide ends a moment after the frame stops changing
const WARM_MS = 300;
const MIN_PT = 200; // smaller than this, the window is still a Stage Manager thumbnail

// mode "frame" (argv[1] = bundle id or name, argv[2] = CGWindowID or "") -> that on-screen window of
// the app (without an id, its largest), or null, with top: no other app's window covers its centre;
// "lift" (argv[1], argv[2]) -> AXRaise on that window (matched by its bounds), then activates the app;
// "hit" (argv[1] = JSON points) -> per point the owner pid of the topmost window there (win) and the
// AX roles from the element there up (a canvas may live in another process, e.g. PaperKitExtension);
// "front" -> {pid, bundle} of the front app; "wait" (argv[1] = bundle id or name) -> whether
// it became the front app within 3 s; "draw" (argv[1] = JSON lines) -> segments drawn; "point"
// -> pointer location; "move" (argv[1] = JSON [x, y]); "raise" (argv[1] = pid) -> activates it.
const JXA = `ObjC.import('AppKit'); ObjC.import('CoreGraphics'); ObjC.import('ApplicationServices');
function front() { const a = $.NSWorkspace.sharedWorkspace.frontmostApplication; return { pid: a.processIdentifier, bundle: ObjC.unwrap(a.bundleIdentifier), name: ObjC.unwrap(a.localizedName) }; }
function post(type, p) { $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent($(), type, { x: p[0], y: p[1] }, $.kCGMouseButtonLeft)); }
function run(argv) {
  const mode = argv[0];
  if (mode === 'front') return JSON.stringify(front());
  if (mode === 'frame' || mode === 'lift') {
    const want = argv[1].toLowerCase(); const apps = [];
    const all = $.NSWorkspace.sharedWorkspace.runningApplications;
    for (let i = 0; i < all.count; i++) { const a = all.objectAtIndex(i); if ((ObjC.unwrap(a.bundleIdentifier) || '').toLowerCase() === want || (ObjC.unwrap(a.localizedName) || '').toLowerCase() === want) apps.push(a); }
    const pids = apps.map((a) => a.processIdentifier); const id = Number(argv[2] || 0);
    const cg = (opt) => ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(opt, 0))) || [];
    if (mode === 'lift') {
      const t = id ? cg($.kCGWindowListExcludeDesktopElements).find((w) => w.kCGWindowNumber === id) : null;
      const nums = (v) => (ObjC.unwrap(ObjC.castRefToObject(v).description).match(/-?\\d+(\\.\\d+)?/g) || []).slice(-2).map(Number);
      for (const pid of pids) {
        const r = Ref(); if ($.AXUIElementCopyAttributeValue($.AXUIElementCreateApplication(pid), $('AXWindows'), r) !== 0) continue;
        const W = ObjC.castRefToObject(r[0]); let best = null, area = 0, exact = null;
        for (let i = 0; i < W.count; i++) {
          const w = W.objectAtIndex(i); const z = Ref(), o = Ref();
          if ($.AXUIElementCopyAttributeValue(w, $('AXSize'), z) !== 0) continue;
          const n = nums(z[0]);
          if (n.length === 2 && n[0] * n[1] > area) { area = n[0] * n[1]; best = w; }
          if (t && $.AXUIElementCopyAttributeValue(w, $('AXPosition'), o) === 0) {
            const p = nums(o[0]); const b = t.kCGWindowBounds;
            if ([p[0] - b.X, p[1] - b.Y, n[0] - b.Width, n[1] - b.Height].every((d) => Math.abs(d) < 2)) exact = w;
          }
        }
        best = exact || best;
        if (best) $.AXUIElementPerformAction(best, $('AXRaise'));
      }
      for (const a of apps) a.activateWithOptions(3);
      return 'ok';
    }
    const list = cg($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements).filter((w) => w.kCGWindowLayer === 0 && w.kCGWindowAlpha > 0);
    const own = list.filter((w) => pids.includes(w.kCGWindowOwnerPID));
    const mine = id ? own.find((w) => w.kCGWindowNumber === id)
      : own.sort((a, b) => b.kCGWindowBounds.Width * b.kCGWindowBounds.Height - a.kCGWindowBounds.Width * a.kCGWindowBounds.Height)[0];
    if (!mine) return 'null';
    const b = mine.kCGWindowBounds; const cx = b.X + b.Width / 2, cy = b.Y + b.Height / 2;
    // A window that covers a whole display exactly is an overlay (another tool's click-through layer), not a cover.
    const S = $.NSScreen.screens; const H0 = S.objectAtIndex(0).frame.size.height; const scr = [];
    for (let i = 0; i < S.count; i++) { const r = S.objectAtIndex(i).frame; scr.push([r.origin.x, H0 - r.origin.y - r.size.height, r.size.width, r.size.height]); }
    const overlay = (w) => { const o = w.kCGWindowBounds; return scr.some((r) => [o.X, o.Y, o.Width, o.Height].every((v, k) => Math.abs(v - r[k]) < 1)); };
    const above = list.slice(0, list.indexOf(mine)).filter((w) => !pids.includes(w.kCGWindowOwnerPID) && !overlay(w)).some((w) => {
      const o = w.kCGWindowBounds; return cx >= o.X && cx < o.X + o.Width && cy >= o.Y && cy < o.Y + o.Height;
    });
    return JSON.stringify({ x: b.X, y: b.Y, width: b.Width, height: b.Height, top: !above, pid: mine.kCGWindowOwnerPID, id: mine.kCGWindowNumber });
  }
  if (mode === 'hit') {
    const sys = $.AXUIElementCreateSystemWide(); const out = [];
    const wins = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0))).filter((w) => w.kCGWindowLayer === 0 && w.kCGWindowAlpha > 0);
    const owner = (p) => { const w = wins.find((w) => { const b = w.kCGWindowBounds; return p[0] >= b.X && p[0] < b.X + b.Width && p[1] >= b.Y && p[1] < b.Y + b.Height; }); return w ? w.kCGWindowOwnerPID : 0; };
    const attr = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? r[0] : null; };
    const role = (el) => { const v = attr(el, 'AXRole'); return v ? ObjC.unwrap(ObjC.castRefToObject(v)) : ''; };
    const words = (el) => { const v = attr(el, 'AXValue'); const u = v ? ObjC.unwrap(ObjC.castRefToObject(v)) : ''; return typeof u === 'string' ? u.replace(/[\\s\\uFFFC]/g, '').length : 0; };
    for (const p of JSON.parse(argv[1])) {
      const r = Ref();
      if ($.AXUIElementCopyElementAtPosition(sys, p[0], p[1], r) !== 0) { out.push({ win: owner(p), roles: [] }); continue; }
      const roles = []; let el = r[0]; const text = role(r[0]) === 'AXTextArea' ? words(r[0]) : 0;
      for (let d = 0; el && d < 10; d++) { roles.push(role(el)); const up = attr(el, 'AXParent'); el = up ? ObjC.castRefToObject(up) : null; }
      out.push({ win: owner(p), roles, text });
    }
    return JSON.stringify(out);
  }
  if (mode === 'point') { const at = $.CGEventGetLocation($.CGEventCreate($())); return JSON.stringify([at.x, at.y]); }
  if (mode === 'move') { post($.kCGEventMouseMoved, JSON.parse(argv[1])); return 'ok'; }
  if (mode === 'raise') {
    const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(argv[1]));
    return String(a.isNil() ? false : a.activateWithOptions(0));
  }
  if (mode === 'wait') {
    const want = argv[1].toLowerCase();
    for (let i = 0; i < 60; i++) {
      const f = front();
      if ((f.bundle || '').toLowerCase() === want || (f.name || '').toLowerCase() === want) return 'true';
      delay(0.05);
    }
    return 'false';
  }
  let n = 0;
  for (const line of JSON.parse(argv[1])) {
    post($.kCGEventMouseMoved, line[0]); delay(0.05);
    post($.kCGEventLeftMouseDown, line[0]); delay(0.05);
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / ${STEP_PT}));
      for (let j = 1; j <= k; j++) { post($.kCGEventLeftMouseDragged, [a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]); delay(${EVENT_S}); }
      n++;
    }
    post($.kCGEventLeftMouseUp, line[line.length - 1]); delay(0.15); // a quicker next press joins or drops
  }
  return String(n);
}`;

function jxa(...args) {
  return new Promise((ok, fail) => execFile("osascript", ["-l", "JavaScript", "-e", JXA, ...args], { timeout: 120000 },
    (e, out, err) => (e ? fail(new Error(`pen: ${(err || e.message).trim()}`)) : ok(out.trim()))));
}

function open(target) {
  const args = /^[\w-]+(\.[\w-]+)+$/.test(target) && !target.endsWith(".app") ? ["-b", target] : ["-a", target];
  return new Promise((ok, fail) => execFile("open", args, { timeout: 15000 }, (e) => (e ? fail(new Error(`open ${target}: ${e.message}`)) : ok())));
}

const onScreenFrame = async (app, id) => JSON.parse(await jxa("frame", app, String(id || "")));

// Controls a stroke must never cross: a drag there selects, reorders or deletes (a note row dragged
// in Notes goes to Recently Deleted). The element at a point and its ancestors are checked.
const NOT_CANVAS = /^AX(Row|Cell|Outline|Table|List|Button|MenuButton|PopUpButton|CheckBox|RadioButton|TextField|SearchField|ComboBox|Toolbar|Menu|MenuBar|MenuItem|Slider|ScrollBar|Splitter|TabGroup)$/;

// Refuses before anything is pressed when a sampled point of a stroke (start, middle, end) is not
// on the app's own window or lies on a control. Just after activation AX can still answer with the
// menu bar, so a failed check is repeated a few times. Returns the samples checked.
export async function checkTargets(lines, pid, hit = async (pts) => JSON.parse(await jxa("hit", JSON.stringify(pts))), { tries = 3, gapMs = 250 } = {}) {
  const pts = lines.flatMap((l) => [l[0], l[Math.floor(l.length / 2)], l[l.length - 1]]).slice(0, 240);
  for (let t = 1; ; t++) {
    try { return verdict(pts, await hit(pts), pid); } catch (e) { if (t >= tries) throw e; }
    await pause(gapMs);
  }
}

function verdict(pts, res, pid) {
  res.forEach((r, i) => {
    const p = pts[i].map((v) => Math.round(v));
    if (r.win !== pid) throw new Error(`point ${p} is not on the app's window`);
    const bad = r.roles.find((x) => NOT_CANVAS.test(x));
    if (bad) throw new Error(`point ${p} is on ${bad} (${r.roles.slice(0, 4).join(" < ")}), not on the canvas`);
    // A text area holding text is a document, not a drawing canvas: a drag there selects or moves text.
    if (r.text > 0) throw new Error(`point ${p} is on a text area with ${r.text} character(s) of text, not on a drawing canvas`);
  });
  return pts.length;
}
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

// The app's window `id` (without one, its largest on-screen window) once SETTLE_READS reads 120 ms
// apart agree and it is full size, or null.
export async function settledFrame(app, { id, frameOf = (a) => onScreenFrame(a, id), timeoutMs = SETTLE_MS, after = AFTER_SETTLE_MS } = {}) {
  const same = (a, b) => a && b && ["x", "y", "width", "height"].every((k) => Math.abs(a[k] - b[k]) < 1);
  const end = Date.now() + timeoutMs;
  let last = null;
  let runs = 0;
  while (Date.now() < end) {
    const f = await frameOf(app);
    runs = f && f.top !== false && f.width >= MIN_PT && f.height >= MIN_PT && same(f, last) ? runs + 1 : 0;
    if (runs >= SETTLE_READS - 1) { await pause(after); return f; }
    last = f;
    await pause(120);
  }
  return null;
}

// Bring `app` to the front, draw `lines` (window frame pixels measured on a frame of `size`, taken of
// the window `window`: {id, width, height}), then restore the pointer and the app that was in front.
// Stops between chunks when `signal` aborts. Resolves {segments, frame}. Nothing is pressed when a
// stroke would land off the canvas or the window in front is not the one the screenshot shows.
export async function drawFront(app, pixelLines, { size, window, signal } = {}) {
  const id = window?.id;
  const was = JSON.parse(await jxa("front"));
  const pointer = JSON.parse(await jxa("point"));
  const total = pixelLines.reduce((n, l) => n + l.length - 1, 0);
  let done = 0;
  let regained = 0;
  try {
    const frame = await bringUp(app, id);
    if (!frame) throw new Error(`${app}'s window${id ? ` ${id} (the one the screenshot shows)` : ""} did not come to the top of the screen; nothing was drawn`);
    const lines = pixelLines.map((l) => l.map((p) => toScreen(p, size, frame)));
    const where = `window ${frame.id ?? "?"} ${frame.width}x${frame.height} pt at (${frame.x}, ${frame.y}), screenshot ${size.width}x${size.height} px`;
    if (!sameShape(size, frame)) throw new Error(`nothing drawn: the window in front is not the one the last screenshot shows (${where}); take a new screenshot of the window to draw in`);
    try { await checkTargets(lines, frame.pid); } catch (e) { throw new Error(`nothing drawn: ${e.message} (${where})`); }
    // The first press after a Space slide can land before the window takes mouse input (only a
    // dot is drawn): hover over the canvas first. The hover also proves the events arrive: macOS
    // drops posted events silently from a process without Accessibility (a LaunchAgent's node).
    // The first events after the service starts can be dropped while macOS settles its decision,
    // so the hover is tried three times.
    let at = null;
    for (let t = 0; t < 3; t++) {
      if (t) await pause(500);
      await jxa("move", JSON.stringify(lines[0][0]));
      await pause(WARM_MS);
      at = JSON.parse(await jxa("point"));
      if (Math.hypot(at[0] - lines[0][0][0], at[1] - lines[0][0][1]) <= 2) break;
    }
    if (Math.hypot(at[0] - lines[0][0][0], at[1] - lines[0][0][1]) > 2) {
      throw new Error(`nothing drawn: macOS dropped the mouse events because this service process (${process.execPath}) has no Accessibility. Let OpenSkydive.app host the service (it holds Accessibility and its child processes inherit it), or grant Accessibility to that binary`);
    }
    for (let i = 0; i < lines.length; i += CHUNK) {
      if (signal?.aborted) {
        if (done === 0) throw signal.reason instanceof Error ? signal.reason : new Error("aborted");
        throw new Error(`interrupted after drawing ${done} of ${total} segment(s)`);
      }
      // Another app can take the front mid-drawing (a launch, a dialog): strokes would land on it.
      if (!(await stillUp(app, frame, id))) {
        if (++regained > MAX_REGAINS) throw new Error(`${app} kept losing the front; stopped after drawing ${done} of ${total} segment(s)`);
        const again = await bringUp(app, id);
        if (!again || !sameFrame(again, frame)) throw new Error(`${app}'s window moved or was covered after ${done} of ${total} segment(s); stopped`);
      }
      done += Number(await jxa("draw", JSON.stringify(lines.slice(i, i + CHUNK))));
    }
    return { segments: done, where: regained ? `${where}; front regained ${regained} time(s)` : where };
  } finally {
    await jxa("move", JSON.stringify(pointer)).catch(() => {});
    await restore(was);
  }
}

const MAX_REGAINS = 3;
export const sameFrame = (a, b) => ["x", "y", "width", "height"].every((k) => Math.abs(a[k] - b[k]) < 1);
// A screenshot of a window keeps its aspect ratio (scale only); another window's frame does not.
export const sameShape = (size, frame) => Math.abs(size.width / size.height - frame.width / frame.height) <= 0.02 * (frame.width / frame.height);

// Raise and activate the app, then wait for its window to settle on top; the frame or null.
export async function bringUp(app, id) {
  await jxa("lift", app, String(id || ""));
  await open(app);
  if ((await jxa("wait", app)) !== "true") throw new Error(`${app} did not come to the front`);
  return settledFrame(app, { id });
}

// The app is still the front app and its window is still on top where it was.
export async function stillUp(app, frame, id) {
  const f = JSON.parse(await jxa("front"));
  const want = app.toLowerCase();
  if ((f.bundle || "").toLowerCase() !== want && (f.name || "").toLowerCase() !== want) return false;
  const now = await onScreenFrame(app, id);
  return !!now && now.top !== false && sameFrame(now, frame);
}

// The app in front before drawing comes back. `activateWithOptions` keeps its windows as they
// were; `open` (a reopen event) is the fallback, never for our own app, which reopens its settings.
export async function restore(was) {
  if (!was?.pid) return;
  await jxa("raise", String(was.pid)).catch(() => {});
  const back = await jxa("wait", was.bundle || was.name).catch(() => "false");
  if (back !== "true" && was.bundle && was.bundle !== OWN_BUNDLE) await open(was.bundle).catch(() => {});
}

// For front-input.js: the front app ({pid, bundle, name}), the pointer, and moving it back.
export const frontApp = async () => JSON.parse(await jxa("front"));
export const pointerAt = async () => JSON.parse(await jxa("point"));
export const movePointer = (p) => jxa("move", JSON.stringify(p));
