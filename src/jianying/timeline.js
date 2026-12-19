// 剪映 timeline operations: measure the timeline's scale, move clips to their times, and estimate
// each clip's start from its on-screen position.
//   calibrate  clicks the time ruler at several points and reads the playhead (currentProgress, a
//              frame-exact timecode): a least-squares fit gives points per second and the x of 0 s.
//              On 2026-12-16 a scale guessed from a screenshot (14.03 pt/s) was 1.5% off the measured
//              13.825 and landed clips 2-3 frames late at 70 s. Ruler clicks ignore snapping.
//   align      moves each clip by (target - start) with the shift step's closed loop at that scale.
//   verify     a clip's start from its AX centre, the scale and its duration (about +-1 frame at a
//              fitted view); split pieces of one file share a label and are counted instead.
import { parseTime, shiftStep } from "../shift.js";
import { RULER_BELOW_SNAP, fitRuler, spread, timecode, toFrames } from "./geometry.js";
import { SNAP, TOTAL, clipGuess, clips } from "./names.js";
import { clickAt, nextPlayhead, playhead, stateOf } from "./ops.js";

const MIN_SPAN = 120; // points between the outer ruler clicks

async function centreX(x, app, label) {
  const c = await x.elementCentre(app, { text: label });
  return c ? c.point[0] : null;
}

// {calibrate: true}: needs a clip on the timeline (the ruler is read across it). It leaves the
// playhead at 0 s.
export async function calibrate(x, app, ctx) {
  const { fps } = ctx;
  const st = stateOf(x, app);
  const snap = await x.elementCentre(app, { text: SNAP });
  if (!snap) throw new Error(`剪映: no "${SNAP}" switch; open a draft first`);
  const win = await x.windowFrame(app);
  const labels = Object.values(clips(await x.ax(app)));
  const xs = (await Promise.all(labels.map((l) => centreX(x, app, l)))).filter((v) => v != null);
  if (!xs.length) throw new Error("剪映 calibrate: put a clip on the timeline first ({jianying: {place: [{name, at: 0}]}})");
  const total = parseTime(await x.elementLabel(app, TOTAL), fps);
  const c = Math.min(Math.max(...xs), win.x + win.width - 40);
  const read = async (px, y, before) => { await clickAt(x, app, [px, y], ctx, "ruler"); return nextPlayhead(x, app, before, fps, 700); };
  // The ruler's height: the first candidate below the snapping switch that moves the playhead.
  let t = await playhead(x, app, fps), y = null;
  for (const dy of RULER_BELOW_SNAP) {
    const t1 = await read(c, snap.point[1] + dy, t);
    if (t1 !== t) { y = snap.point[1] + dy; t = t1; break; }
  }
  if (y == null || !(t > 0)) throw new Error("剪映 calibrate: ruler clicks below the snapping switch did not move the playhead; is the timeline panel open?");
  // A rough scale from a second click left of the first (closer when that one lands before 0 s).
  let rough = null;
  for (const d of [200, 100, 50]) {
    const t2 = await read(c - d, y, t);
    if (t2 > 0.5 / fps && t2 < t) { rough = d / (t - t2); break; }
  }
  if (!rough) throw new Error("剪映 calibrate: the ruler readings did not change with the click position");
  const xa = c - (t - 0.5) * rough;
  const xb = Math.min(c + ((total ?? t) - 0.5 - t) * rough, win.x + win.width - 30);
  if (xb - xa < MIN_SPAN) throw new Error(`剪映 calibrate: the clips span only ${Math.round(xb - xa)} pt on screen; zoom the timeline in and try again`);
  const points = [];
  let now = await playhead(x, app, fps);
  for (const px of spread(xa, xb, 5)) {
    now = await read(px, y, now);
    if (now > 0 && (total == null || now < total - 1 / fps)) points.push({ x: px, t: now });
  }
  const fit = fitRuler(points);
  if (fit.residual > 1.5 / fps) throw new Error(`剪映 calibrate: ruler readings are not linear (off by up to ${fit.residual.toFixed(3)} s): ${points.map((p) => `${Math.round(p.x)} pt -> ${p.t.toFixed(3)} s`).join(", ")}`);
  st.cal = { ...fit, y, fps, win };
  await read(fit.x0 - 3, y, now); // the playhead back at 0 s
  return `timeline: ${fit.pps.toFixed(3)} pt/s, 0 s at x ${fit.x0.toFixed(1)}, ruler at y ${y.toFixed(1)} (${points.length} readings, residual ${(fit.residual * fps).toFixed(2)} frames)`;
}

function scale(x, app) {
  const cal = stateOf(x, app).cal;
  if (!cal) throw new Error("剪映: measure the timeline first: {jianying: {calibrate: true}}");
  return cal;
}

// {align: [{clip, at, from?}]}: from (the clip's start now) defaults to where add put it, else 0 s.
export async function align(x, app, list, ctx) {
  const { fps } = ctx;
  const st = stateOf(x, app);
  const cal = scale(x, app);
  const done = [], failed = [];
  for (const e of list) {
    const name = String(e.clip ?? e.name ?? "");
    const label = st.labels.get(name) ?? clipGuess(name);
    const start = Number.isFinite(e.from) ? e.from : st.starts.get(name) ?? 0;
    const at = typeof e.at === "number" ? e.at : parseTime(String(e.at), fps);
    if (!name || !Number.isFinite(at)) { failed.push(`${name || "?"}: needs clip and at`); continue; }
    if (Math.abs(at - start) < 0.5 / fps) { done.push(`${name} already at ${timecode(at, fps)}`); continue; }
    const before = await centreX(x, app, label);
    if (before == null) { failed.push(`${name}: no clip "${label}" on the timeline`); continue; }
    try {
      await shiftStep(x, app, { target: label, by: +(at - start).toFixed(4), pt_per_unit: cal.pps, tolerance: 1 / fps }, ctx);
    } catch (err) {
      failed.push(`${name}: ${err.message}`);
    }
    const after = await centreX(x, app, label);
    const now = after == null ? start : start + (after - before) / cal.pps;
    st.starts.set(name, now);
    done.push(`${name} at ${timecode(now, fps)}`);
  }
  if (failed.length) throw new Error(`${failed.join("; ")}. Aligned: ${done.join(", ") || "none"}. Align a failed clip again: its start is kept`);
  return done.join(", ");
}

// {verify: [{clip, at, dur}]}: one row per clip, JSON on the last line for scripts. A clip's start is
// its AX centre less half its duration (dur, seconds); without dur the start add or place recorded.
// Pieces of a split file share one label: {clip, pieces: n} checks their number instead.
export async function verify(x, app, list, ctx) {
  const { fps } = ctx;
  const st = stateOf(x, app);
  const cal = scale(x, app);
  const dump = await x.ax(app);
  const rows = [];
  for (const e of list) {
    const name = String(e.clip ?? e.name ?? "");
    const label = st.labels.get(name) ?? clips(dump)[name] ?? clipGuess(name);
    if (e.pieces) {
      const n = dump.split("\n").filter((l) => l.includes(`Description: ${label}`)).length;
      rows.push({ clip: name, pieces: e.pieces, found: n, frames: n === e.pieces ? 0 : null, by: "AX pieces" });
      continue;
    }
    const at = typeof e.at === "number" ? e.at : parseTime(String(e.at), fps);
    const cx = await centreX(x, app, label);
    const est = cx != null && Number(e.dur) > 0 ? (cx - cal.x0) / cal.pps - e.dur / 2 : null;
    // place confirmed the playhead on its frame before adding: that frame is the start. The AX
    // position (about one frame either way) is the fallback for clips placed some other way.
    const placed = st.starts.get(name);
    const found = placed ?? est ?? null;
    rows.push({ clip: name, target: at, found, frames: found == null ? null : toFrames(found, fps) - toFrames(at, fps),
      by: placed != null ? "playhead frame" : est != null ? "AX position" : "none", ...(est != null && { ax: +est.toFixed(3) }) });
  }
  const line = (r) => (r.pieces ? `${r.frames === 0 ? "OK " : "OFF"} ${r.clip}: ${r.found} of ${r.pieces} pieces [${r.by}]`
    : `${r.frames === 0 ? "OK " : "OFF"} ${r.clip}: target ${timecode(r.target, fps)}, found ${r.found == null ? "?" : timecode(r.found, fps)}` +
      `${r.frames ? ` (${r.frames > 0 ? "+" : ""}${r.frames} frame(s))` : ""} [${r.by}]`);
  const ok = rows.filter((r) => r.frames === 0).length;
  return [`verify: ${ok}/${rows.length} on target`, ...rows.map(line), `JSON ${JSON.stringify(rows)}`].join("\n");
}
