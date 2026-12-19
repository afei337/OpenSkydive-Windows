// The act step {jianying: {...}}: 剪映 (Jianying Pro for Mac) timeline work by AX name, no pixel
// coordinates from the model. One operation per step:
//   {jianying: {open: "<draft name>"}}                open a draft from the home page by its name
//   {jianying: {place: [{name, at}, ...]}}           each file onto the timeline at its time: the
//                                                    playhead moves there, then the card's "+"
//   {jianying: {cut: {clip, at: [times]}}}           split a clip at each time
//   {jianying: {add: ["voice.wav", ...]}}            cards onto the timeline at the playhead
//   {jianying: {snapping: "read"|"on"|"off"|"restore"}}
//   {jianying: {calibrate: true}}                    measure the timeline's points per second
//   {jianying: {align: [{clip, at, from?}, ...]}}    move clips to their times (seconds or HH:MM:SS:FF)
//   {jianying: {verify: [{clip, at, dur} | {clip, pieces}, ...]}}  each start from its position
//   {jianying: {plan: {draft | file | clips}, cursors?}}  the rebuild's calls for a schedule (no UI)
// fps (default 30) is the draft's frame rate. Every operation but plan is pointer-only, so plans
// of these steps share 剪映 in act_together: several cursors add or align clips at the same time.
import { add, needs, snapping } from "./ops.js";
import { align, calibrate, verify } from "./timeline.js";
import { cut, place } from "./place.js";
import { open } from "./open.js";
import { callsText } from "./rebuild.js";
import { loadSchedule } from "./schedule.js";

export const OPS = ["open", "place", "cut", "add", "snapping", "calibrate", "align", "verify", "plan"];

export const isJianyingStep = (s) => !!s && typeof s === "object" && "jianying" in s;

function listOf(v, what) {
  if (!Array.isArray(v) || !v.length) throw new Error(`jianying.${what} needs a list`);
  return v;
}

// A schedule from a plan spec: {draft: name or folder}, {file: schedule JSON}, or {clips: [...]}.
export function planSchedule(spec, env) {
  if (spec?.clips) return loadSchedule({ fps: spec.fps, clips: spec.clips });
  const src = spec?.draft ?? spec?.file;
  if (!src) throw new Error("jianying.plan needs {draft: name}, {file: path} or {clips: [{name, at}]}");
  return loadSchedule(String(src), { env, only: spec.only });
}

export async function jianyingStep(x, app, raw, { signal, onStep, maxWidth, env } = {}) {
  const spec = raw?.jianying;
  const op = OPS.find((k) => spec && typeof spec === "object" && k in spec);
  if (!op) throw new Error(`jianying needs one of ${OPS.join(", ")}`);
  const fps = Number(spec.fps) > 0 ? Number(spec.fps) : 30;
  if (op === "plan") {
    const s = planSchedule(spec.plan, env);
    return callsText(s, { app, cursors: spec.cursors ?? 4 });
  }
  needs(x);
  const ctx = { fps, signal, onStep, maxWidth };
  if (op === "open") return open(x, app, spec.open, ctx);
  if (op === "place") return place(x, app, listOf(spec.place, "place"), ctx);
  if (op === "cut") return cut(x, app, spec.cut, ctx);
  if (op === "add") return add(x, app, spec.add, ctx);
  if (op === "snapping") return snapping(x, app, String(spec.snapping), ctx);
  if (op === "calibrate") return calibrate(x, app, ctx);
  if (op === "align") return align(x, app, listOf(spec.align, "align"), ctx);
  return verify(x, app, listOf(spec.verify, "verify"), ctx);
}
