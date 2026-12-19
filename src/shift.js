// The act step {shift: {...}}: move an element (a clip on a timeline, a slider knob) by an amount in
// the app's own unit, precisely, without a screenshot. A pixel estimate alone lands wide: in 剪映 a
// 10 s drag landed at 9.07 s from a ruler misread and at 10.67 s from snapping. So the step is a
// closed loop:
//   1. find the element by its AX text and read the readout (a timecode in the AX tree), if any;
//   2. click `toggle` (for example the timeline's snapping switch) so nothing snaps;
//   3. drag the element by `by` x points-per-unit, read where it went, and correct the remainder
//      with another drag (at most 3 drags) until it is within `tolerance`;
//   4. click `toggle` again, so the switch is as it was.
// The readout is the truth when it changes (剪映's totalProgress moves when the clip ends the
// project); then the measured points-per-unit replaces the given one, and is kept per element for
// the next shift (resident follow-ups). Otherwise the element's own displacement is used, read with
// the given scale, which is then not kept.
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const MIN_DRAG = 12; // points: shorter drags may stay under the app's drag threshold
const BACKOFF = 24; // points past the target for a short correction
const calibrations = new WeakMap(); // executor -> Map("app\ntarget" -> points per unit)

// The first time in `text`, in seconds: "00:02:17:01" (h:m:s:frames at fps), "01:02:03" (h:m:s),
// "2:17" (m:s) or a plain number. Null when the text holds none.
export function parseTime(text, fps = 30) {
  const m = /(\d+):(\d{2}):(\d{2}):(\d{2})/.exec(text ?? "");
  if (m) return +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / fps;
  const hms = /(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(text ?? "");
  if (hms) return +hms[1] * 3600 + +hms[2] * 60 + +hms[3];
  const ms = /(\d+):(\d{2}(?:\.\d+)?)/.exec(text ?? "");
  if (ms) return +ms[1] * 60 + +ms[2];
  const n = /-?\d+(?:\.\d+)?/.exec(text ?? "");
  return n ? +n[0] : null;
}

export function calibration(x, app, target) { return calibrations.get(x)?.get(`${app}\n${target}`) ?? null; }
function calibrate(x, app, target, v) {
  if (!calibrations.has(x)) calibrations.set(x, new Map());
  calibrations.get(x).set(`${app}\n${target}`, v);
}

// An element's label as the AX dump prints it ("Description: adsorb") names the element "adsorb".
const bare = (s) => (typeof s === "string" ? s.replace(/^\s*(Description|Value|Title):\s*/, "") : s);

// Validated options of a shift step; throws with a message the agent can act on.
export function shiftOptions(s) {
  if (!s || typeof s !== "object") throw new Error("shift needs {target, by, px_per_unit | pt_per_unit}");
  if (typeof s.target !== "string" || !s.target) throw new Error("shift.target: the AX text of the element to move (unique in the tree)");
  if (!Number.isFinite(s.by) || s.by === 0) throw new Error("shift.by: a non-zero number of units (negative moves left or up)");
  const axis = s.axis ?? "x";
  if (!["x", "y"].includes(axis)) throw new Error("shift.axis must be x or y");
  return { target: bare(s.target), by: s.by, axis, readout: bare(s.readout) ?? null, toggle: bare(s.toggle) ?? null, fps: s.fps ?? 30,
    tolerance: s.tolerance ?? 0.1, px: s.px_per_unit ?? null, pt: s.pt_per_unit ?? null, unit: s.unit ?? "s" };
}

// Points per unit: one measured by an earlier shift of this element, else pt_per_unit, else
// px_per_unit converted from the last screenshot's pixels. With no frame captured since the service
// started, the plan's max_width (the width the model's screenshot was taken at) sets that space: a
// fixed 640 px guess turned 8.8 px/s on a 1600 px screenshot into 35 pt/s instead of 14.
async function pointsPerUnit(x, app, o, maxWidth) {
  const known = calibration(x, app, o.target);
  if (known) return known;
  if (Number.isFinite(o.pt) && o.pt > 0) return o.pt;
  if (!(Number.isFinite(o.px) && o.px > 0)) throw new Error("shift needs px_per_unit (screenshot pixels per unit) or pt_per_unit");
  if (!x.lastSize?.(app)) await x.frame(app, { maxWidth: maxWidth ?? 640 });
  const size = x.lastSize?.(app);
  const win = await x.windowFrame(app);
  if (!size || !win) throw new Error(`no window of ${app} to measure px_per_unit in`);
  return (o.px * win.width) / size.width;
}

export async function shiftStep(x, app, raw, { signal, onStep, maxWidth } = {}) {
  const o = shiftOptions(raw);
  if (!x.elementCentre || !x.dragPoints) throw new Error("shift needs the native executor");
  const k = o.axis === "x" ? 0 : 1;
  const where = async () => {
    const c = await x.elementCentre(app, { text: o.target });
    if (!c) throw new Error(`shift: no element "${o.target}" in ${app}; observe again and use its exact AX text`);
    return c.point;
  };
  const read = async () => (o.readout ? parseTime(await x.elementLabel(app, o.readout), o.fps) : null);
  let ptpu = await pointsPerUnit(x, app, o, maxWidth);
  const start = await where();
  const r0 = await read();
  // The plan's HUD cursor follows the element: onto it before each drag and to where it was dropped
  // (points in the window's own point space), so several cursors shifting at once show where each works.
  const win = onStep && x.windowFrame ? await x.windowFrame(app).catch(() => null) : null;
  const label = `shift ${o.target} by ${o.by} ${o.unit}`;
  const cursor = (p) => onStep?.({ app, action: "drag", point: win ? [p[0] - win.x, p[1] - win.y] : null, size: win ? { width: win.width, height: win.height } : null, label });
  await cursor(start);
  const toggle = async () => { if (o.toggle) await x.clickText(app, o.toggle); };
  await toggle();
  let moved = 0, drags = 0, truth = "element";
  try {
    let at = start;
    while (drags < 3) {
      if (signal?.aborted) break;
      const left = (o.by - moved) * ptpu;
      const mods = raw.modifiers ? { modifiers: raw.modifiers } : undefined;
      // A drag shorter than the app's drag threshold does not move anything (in 剪映, 4 pt moved
      // 0.1 s or nothing): go past the target by BACKOFF and come back, two drags above it.
      const legs = Math.abs(left) < MIN_DRAG ? [left + Math.sign(left || 1) * BACKOFF, -Math.sign(left || 1) * BACKOFF] : [left];
      for (const d of legs) {
        const to = [...at];
        to[k] += d;
        await x.dragPoints(app, at, to, mods);
        await cursor(to);
        at = to;
      }
      drags++;
      await sleep(120);
      at = await where();
      const dpt = at[k] - start[k];
      const r1 = await read();
      if (r0 != null && r1 != null && Math.abs(r1 - r0) > 1e-6) {
        moved = r1 - r0;
        truth = o.readout;
        if (Math.abs(dpt) >= 4) ptpu = dpt / moved;
      } else {
        moved = dpt / ptpu;
        truth = "element";
      }
      if (Math.abs(o.by - moved) <= o.tolerance) break;
    }
  } finally { await toggle(); }
  // Only a readout measures the scale: a displacement read with the given scale would keep a wrong
  // pt_per_unit for later shifts, even after the model sends a corrected one.
  if (truth !== "element") calibrate(x, app, o.target, ptpu);
  const off = +(moved - o.by).toFixed(3);
  const ok = Math.abs(off) <= o.tolerance;
  const note = `moved "${o.target}" by ${moved.toFixed(2)} ${o.unit} (wanted ${o.by}, off ${off}, measured by ${truth}, ${drags} drag(s), ${ptpu.toFixed(3)} pt/${o.unit})`;
  if (!ok) throw new Error(`${note}: not within ${o.tolerance} ${o.unit}`);
  return note;
}
