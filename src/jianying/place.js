// 剪映 placement at the playhead: a media card's "+" adds its file where the playhead stands, and the
// toolbar's split button (cutoff) cuts the clip under the playhead. The playhead is one for the
// whole editor, so "move the playhead, then add or cut" runs under the app's lock (ops.js
// exclusive): several cursors take turns item by item and never move the playhead under each other.
//   seek   clicks the time ruler at the measured scale, reads currentProgress, and corrects by the
//          error (fractional points) until the playhead stands on the target frame
//   place  seek, then the card and its "+" (no cursor on the media panel: the plan's cursor stays at
//          the target time and moves onto the new clip as it appears, like a cell landing in Excel)
//   cut    seek, then the split button, with the cursor on the cut
import { ADD_MODES, PLUS_OFFSET, addPoints, timecode, toFrames } from "./geometry.js";
import { SNAP, cardLabel, cards, clipGuess, clips } from "./names.js";
import { clickAt, exclusive, nextPlayhead, playhead, stateOf } from "./ops.js";

export const CUT = "cutoff";
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const HANDLE = 14; // points around the playhead where a ruler click grabs its handle
const PAGE = 309; // points one scroll-bar page moves the media panel (剪映 12.0.0)

// The media panel is a virtual list: only the cards in view are in the AX tree. The card of file
// `name`, in view: its label from the current tree, scrolling the panel's scroll bar (the one after
// the cards; background scroll-wheel events are dropped) down, then up, until it shows.
async function scrollBar(lines) {
  const last = lines.findLastIndex((l) => l.includes("material.library.item"));
  const bar = lines.slice(Math.max(0, last)).find((l) => l.includes("滚动条"));
  const index = Number(bar?.trim().split(" ")[0]);
  return Number.isInteger(index) ? index : null;
}

async function findCard(x, app, name, st) {
  const cached = st.cards?.get(name);
  const snap0 = cached && (await x.elementCentre(app, { text: SNAP }));
  if (cached && snap0) {
    const c = await x.elementCentre(app, { text: cached });
    if (c && c.point[1] <= snap0.point[1] - 70 && c.point[1] >= snap0.point[1] - 600) return c;
  }
  const steps = ["down", "down", "down", "down", "up", "up", "up", "up", "up", "up", "up", "up"];
  for (let i = 0; ; i++) {
    const dump = await x.ax(app);
    let label = null;
    (st.cards ??= new Map());
    for (const c of cards(dump)) st.cards.set(c.name, c.label);
    try { label = cardLabel(dump, name); } catch (e) { if (i >= steps.length || /2 media cards|\d+ media cards are/.test(e.message)) throw e; }
    const snap = await x.elementCentre(app, { text: SNAP });
    if (label && snap) {
      const c = await x.elementCentre(app, { text: label });
      const bottom = snap.point[1] - 70, top = snap.point[1] - 600;
      if (c && c.point[1] <= bottom && c.point[1] >= top) return c;
      if (c && i < steps.length) {
        const index = await scrollBar(dump.split("\n"));
        if (index == null) return c;
        await x.scroll(app, index, c.point[1] > bottom ? "down" : "up", 1);
        await sleep(250);
        continue;
      }
      return c;
    }
    const index = await scrollBar(dump.split("\n"));
    if (index == null || i >= steps.length) throw new Error(`剪映: no media card "${name}" in the media panel`);
    await x.scroll(app, index, steps[i], 1);
    await sleep(250);
  }
}

function scaleOf(st) {
  if (!st.cal) throw new Error("剪映: measure the timeline first: {jianying: {calibrate: true}}");
  return st.cal;
}

// Moves the HUD cursor to a global point without clicking.
async function show(x, app, g, action, label, onStep) {
  if (!onStep) return;
  const win = await x.windowFrame(app);
  if (win) await onStep({ app, action, point: [g[0] - win.x, g[1] - win.y], size: { width: win.width, height: win.height }, label });
}

// The playhead onto frame round(t * fps). Call it inside the lock. Returns the frame reached.
export async function seek(x, app, t, { fps, onStep }) {
  const st = stateOf(x, app);
  const cal = scaleOf(st);
  const want = toFrames(t, fps);
  let now = await playhead(x, app, fps);
  let px = cal.x0 + (want / fps) * cal.pps;
  await show(x, app, [px, cal.y], "click", timecode(want / fps, fps), onStep);
  // A click within a few points of the playhead grabs its handle instead of moving it: step away first.
  const at = cal.x0 + ((now ?? 0) * cal.pps);
  if (toFrames(now ?? -1, fps) !== want && Math.abs(px - at) < HANDLE) {
    await clickAt(x, app, [px + (px - cal.x0 < 3 * HANDLE ? 3 : -3) * HANDLE, cal.y], {}, "ruler");
    now = await nextPlayhead(x, app, now, fps, 500);
  }
  const first = px;
  for (let i = 0; i < 6 && toFrames(now ?? -1, fps) !== want; i++) {
    const before = now;
    await clickAt(x, app, [px, cal.y], {}, "ruler");
    now = await nextPlayhead(x, app, before, fps, 1200);
    const off = toFrames(now, fps) - want;
    // A reading that did not change, or is far off, is not a measurement of this click: click again.
    if (now === before || Math.abs(off) > 15) continue;
    // A frame is about half a point at a fitted view: after two tries, step half the error so
    // the click does not hop over the frame.
    px -= ((i < 2 ? 1 : 0.5) * off * cal.pps) / fps;
    if (Math.abs(px - first) > 20) px = first;
  }
  const got = toFrames(now, fps);
  if (got !== want) throw new Error(`剪映: the playhead stopped at ${timecode(got / fps, fps)}, not ${timecode(want / fps, fps)}`);
  return got;
}

async function waitClip(x, app, name, ms) {
  const guess = clipGuess(name);
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const c = await x.elementCentre(app, { text: guess });
    if (c) return { label: guess, centre: c.point };
    await sleep(80);
  }
  const label = clips(await x.ax(app))[name];
  const c = label ? await x.elementCentre(app, { text: label }) : null;
  return c ? { label, centre: c.point } : null;
}

// {place: [{name, at}]}: each file onto the timeline at its time.
export async function place(x, app, entries, ctx) {
  const { fps, onStep, appearMs = 3000 } = ctx;
  const st = stateOf(x, app);
  const dump = await x.ax(app);
  const there = clips(dump);
  const notes = [];
  for (const e of entries) {
    const name = String(e.name ?? e.clip ?? "");
    const at = Number(e.at);
    if (there[name]) { notes.push(`${name}: already on the timeline`); continue; }
    await exclusive(st, async () => {
      let card = await findCard(x, app, name, st);
      if (!card) throw new Error(`剪映: the card "${name}" is not reachable; scroll the media panel so it shows`);
      const frame = st.cal || at > 0.5 / fps ? await seek(x, app, at, ctx) : toFrames(await playhead(x, app, fps), fps);
      const modes = st.mode ? [st.mode, st.mode, ...ADD_MODES.filter((m) => m !== st.mode)] : ADD_MODES;
      for (const [k, mode] of modes.entries()) {
        if (k > 0) card = (await findCard(x, app, name, st)) ?? card;
        const p = addPoints(card.point, mode);
        await clickAt(x, app, p.card, {}, `card ${name}`);
        await clickAt(x, app, p.plus, {}, `+ ${name}`);
        const clip = await waitClip(x, app, name, appearMs);
        if (!clip) continue;
        st.mode = mode;
        st.labels.set(name, clip.label);
        st.starts.set(name, frame / fps);
        const left = st.cal ? st.cal.x0 + (frame / fps) * st.cal.pps + PLUS_OFFSET[0] / 4 : clip.centre[0];
        await show(x, app, [left, clip.centre[1]], "drag", name, onStep);
        notes.push(`${name} at ${timecode(frame / fps, fps)}`);
        return;
      }
      throw new Error(`剪映: clicking the card "${name}" and its "+" added no clip; observe with a screenshot and check the media panel`);
    });
  }
  return notes.join(", ");
}

// {cut: {clip, at: [times]}}: split the clip at each time (the clip must lie under the playhead).
export async function cut(x, app, spec, ctx) {
  const { fps, onStep } = ctx;
  const st = stateOf(x, app);
  const name = String(spec?.clip ?? spec?.name ?? "");
  const times = Array.isArray(spec?.at) ? spec.at.map(Number) : [];
  if (!name || !times.length) throw new Error("jianying.cut needs {clip: file name, at: [seconds, ...]}");
  const label = st.labels.get(name) ?? clipGuess(name);
  const done = [];
  for (const t of times) {
    await exclusive(st, async () => {
      const button = await x.elementCentre(app, { text: CUT });
      if (!button) throw new Error(`剪映: no split button "${CUT}"`);
      const clip = await x.elementCentre(app, { text: label });
      if (!clip) throw new Error(`剪映: no clip "${label}" to cut`);
      const frame = await seek(x, app, t, ctx);
      const cal = st.cal;
      await show(x, app, [cal.x0 + (frame / fps) * cal.pps, clip.point[1]], "click", `${name} ${timecode(frame / fps, fps)}`, onStep);
      await clickAt(x, app, button.point, {}, "cut");
      await sleep(120);
      done.push(timecode(frame / fps, fps));
    });
  }
  return `cut ${name} at ${done.join(", ")}`;
}
