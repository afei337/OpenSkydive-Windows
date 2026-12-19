// 剪映 operations on the editor: add media cards to the timeline and read or set snapping. Each
// finds its control by AX name (names.js) and clicks a global screen point computed from it, in
// the background (the native helper posts the clicks to 剪映's window; focus never moves).
import { parseTime } from "../shift.js";
import { decodePng } from "../executor/native/png.js";
import { ADD_MODES, addPoints, snapColour, toFrame } from "./geometry.js";
import { PROGRESS, SNAP, cardLabel, clipGuess, clips } from "./names.js";

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const stores = new WeakMap(); // executor -> Map(app -> state)

// What the steps learned about one app in this service: the timeline scale (cal), each clip's AX
// label and start, which add mode worked, the snapping state before the steps turned it off.
export function stateOf(x, app) {
  if (!stores.has(x)) stores.set(x, new Map());
  const m = stores.get(x);
  const k = String(app).toLowerCase();
  if (!m.has(k)) m.set(k, { cal: null, labels: new Map(), starts: new Map(), mode: null, snapBefore: null, lock: Promise.resolve() });
  return m.get(k);
}

// Runs fn alone among this app's 剪映 operations: a card click and its "+" click must follow each
// other, and other cursors' plans run at the same time.
export function exclusive(st, fn) {
  const run = st.lock.then(fn, fn);
  st.lock = run.catch(() => {});
  return run;
}

export function needs(x) {
  if (!x.elementCentre || !x.elementLabel || !x.clickPoint || !x.windowFrame) throw new Error("剪映 steps need the native executor on macOS");
}

export async function playhead(x, app, fps) {
  return parseTime(await x.elementLabel(app, PROGRESS), fps);
}

// The playhead time once it differs from `before` (or after `ms`, when it does not change).
export async function nextPlayhead(x, app, before, fps, ms = 1000) {
  const end = Date.now() + ms;
  let t = await playhead(x, app, fps);
  while (t === before && Date.now() < end) { await sleep(60); t = await playhead(x, app, fps); }
  return t;
}

// Click a global screen point, moving the plan's cursor on the HUD there first.
export async function clickAt(x, app, g, hooks, label) {
  const win = await x.windowFrame(app);
  if (!win) throw new Error(`no window of ${app}`);
  if (g[0] < win.x || g[1] < win.y || g[0] > win.x + win.width || g[1] > win.y + win.height) throw new Error(`${label}: [${g.map(Math.round)}] is outside ${app}'s window`);
  await hooks.onStep?.({ app, action: "click", point: [g[0] - win.x, g[1] - win.y], size: { width: win.width, height: win.height }, label });
  await x.clickPoint(app, g);
}

// The AX label of file `name`'s clip once it is on the timeline, or null after ms.
async function appeared(x, app, name, ms) {
  const end = Date.now() + ms;
  const guess = clipGuess(name);
  while (Date.now() < end) {
    if (await x.elementCentre(app, { text: guess })) return guess;
    await sleep(100);
  }
  return clips(await x.ax(app))[name] ?? null;
}

// {add: [file names]}: each card's file goes on the timeline at the playhead, on a new track.
export async function add(x, app, names, { fps, onStep, appearMs = 3000 }) {
  const list = Array.isArray(names) ? names.map(String) : [String(names)];
  const st = stateOf(x, app);
  const dump = await x.ax(app);
  const there = clips(dump);
  const notes = [];
  for (const name of list) {
    if (there[name]) { st.labels.set(name, there[name]); notes.push(`${name}: already on the timeline`); continue; }
    const label = cardLabel(dump, name);
    await exclusive(st, async () => {
      const c = await x.elementCentre(app, { text: label });
      if (!c) throw new Error(`剪映: the card "${name}" is not reachable; scroll the media panel so it shows`);
      const at = await playhead(x, app, fps);
      for (const mode of st.mode ? [st.mode, ...ADD_MODES.filter((m) => m !== st.mode)] : ADD_MODES) {
        const p = addPoints(c.point, mode);
        await clickAt(x, app, p.card, { onStep }, `card ${name}`);
        await clickAt(x, app, p.plus, { onStep }, `+ ${name}`);
        const clip = await appeared(x, app, name, appearMs);
        if (!clip) continue;
        st.mode = mode;
        st.labels.set(name, clip);
        st.starts.set(name, at ?? 0);
        notes.push(`${name}: on the timeline at ${(at ?? 0).toFixed(3)} s`);
        return;
      }
      throw new Error(`剪映: clicking the card "${name}" and its "+" added no clip; observe with a screenshot and check the media panel`);
    });
  }
  return notes.join("; ");
}

// "on", "off" or null (cannot tell) from the switch's colour in a frame captured at the plan's own
// max_width, so the model's coordinate space (the last screenshot's size) stays the same.
export async function snapState(x, app, centre, maxWidth) {
  const width = maxWidth ?? x.lastSize?.(app)?.width;
  const img = decodePng(await x.frame(app, width ? { maxWidth: width } : undefined));
  const win = await x.windowFrame(app);
  const [px, py] = toFrame(centre, win, img);
  return snapColour(img, px, py, Math.max(3, (8 * img.width) / win.width));
}

async function snapSwitch(x, app) {
  const c = await x.elementCentre(app, { text: SNAP });
  if (!c) throw new Error(`剪映: no snapping switch "${SNAP}"; open a draft first`);
  return c.point;
}

// Sets snapping to target ("on" or "off") and returns what it was.
export async function setSnap(x, app, target, { maxWidth, onStep }) {
  const at = await snapSwitch(x, app);
  const now = await snapState(x, app, at, maxWidth);
  if (!now) throw new Error("剪映: cannot tell whether snapping is on; observe with a screenshot (teal: on, white: off) and click the switch yourself");
  if (now === target) return now;
  await clickAt(x, app, at, { onStep }, `snapping ${target}`);
  await sleep(250);
  const after = await snapState(x, app, at, maxWidth);
  if (after !== target) throw new Error(`剪映: snapping is still ${after ?? "unknown"} after one click on "${SNAP}"`);
  return now;
}

// {snapping: "read" | "on" | "off" | "restore"}: restore puts back the state the last on or off found.
export async function snapping(x, app, want, ctx) {
  if (!["read", "on", "off", "restore"].includes(want)) throw new Error("snapping must be read, on, off or restore");
  const st = stateOf(x, app);
  if (want === "read") return `snapping is ${(await snapState(x, app, await snapSwitch(x, app), ctx.maxWidth)) ?? "unknown (the switch is teal when on, white when off)"}`;
  if (want === "restore") {
    if (!st.snapBefore) return "snapping: nothing to restore";
    const target = st.snapBefore;
    st.snapBefore = null;
    const was = await setSnap(x, app, target, ctx);
    return was === target ? `snapping was already ${target}` : `snapping turned ${target} again`;
  }
  const was = await setSnap(x, app, want, ctx);
  st.snapBefore ??= was;
  return was === want ? `snapping was already ${want}` : `snapping turned ${want}`;
}
