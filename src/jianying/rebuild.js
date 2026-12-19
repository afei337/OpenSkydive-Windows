// The 剪映 rebuild: put every clip of a schedule on the timeline at its time, with up to five cursors
// at once, each clip appearing where its cursor stands. One list of calls serves every caller: a
// deciding agent gets it from {jianying: {plan}} and sends the calls itself; `openskydive jianying
// rebuild` sends them over MCP. The order matters:
//   1. start   the longest clip at 0 s goes in first (at the playhead, which a fresh draft has at
//              0 s); with a clip on it, the timeline can be measured (calibrate)
//              and cut at its cut points while it is alone (the split button cuts every clip under
//              the playhead)
//   2. build   act_together: up to five cursors place the remaining clips at their times; "move the
//              playhead, then add" runs under one lock, so the cursors take turns clip by clip
//   3. verify  each clip's start from its position, and the number of pieces of the cut clip
import { timecode } from "./geometry.js";
import { MAX_CURSORS, split } from "./schedule.js";

export const DEFAULT_APP = "剪映";

const longest = (cs) => cs.reduce((a, b) => ((b.dur ?? 0) > (a.dur ?? 0) ? b : a));

export function rebuildCalls(schedule, { app = DEFAULT_APP, cursors = MAX_CURSORS } = {}) {
  const fps = schedule.fps ?? 30;
  const clips = schedule.clips;
  const at0 = clips.filter((c) => c.at < 0.5 / fps);
  const first = longest(at0.length ? at0 : clips);
  const rest = clips.filter((c) => c !== first);
  const n = Math.max(1, Math.min(MAX_CURSORS, Math.floor(cursors) || 1));
  // The split button cuts every clip under the playhead, so the first clip is cut while it is
  // alone on the timeline (2026-12-16: cuts made after the voice was placed split the voice too).
  const plans = [];
  if (rest.length) for (const g of split(rest, n)) plans.push({ cursor: g.cursor, step: { jianying: { place: g.clips.map((c) => ({ name: c.name, at: c.at })), fps } } });
  const act = (steps) => ({ tool: "act", args: { app, state: "none", steps } });
  // Snapping pulls ruler clicks near a clip's edge onto it (0.333 s read 0 s next to a clip at 0 s), so
  // it is off from the start until after verify.
  const calls = [{ phase: "start", ...act([{ jianying: { place: [{ name: first.name, at: 0 }], fps } }, { jianying: { snapping: "off" } }, { jianying: { calibrate: true, fps } },
    ...(first.cuts?.length ? [{ jianying: { cut: { clip: first.name, at: first.cuts }, fps } }] : [])]) }];
  if (plans.length > 1) calls.push({ phase: "build", tool: "act_together", args: { plans: plans.map((p) => ({ cursor: p.cursor, app, state: "none", steps: [p.step] })) } });
  else if (plans.length) calls.push({ phase: "build", ...act([plans[0].step]) });
  if (first.at >= 0.5 / fps) calls.push({ phase: "align", ...act([{ jianying: { align: [{ clip: first.name, at: first.at, from: 0 }], fps } }]) });
  const checks = clips.map((c) => (c.cuts?.length ? { clip: c.name, pieces: c.cuts.length + 1 } : { clip: c.name, at: c.at, ...(c.dur && { dur: c.dur }) }));
  calls.push({ phase: "verify", ...act([{ jianying: { verify: checks, fps } }, { jianying: { snapping: "restore" } }]) });
  return calls;
}

// The calls as text for a deciding agent: one numbered call per line, to send in this order.
export function callsText(schedule, opts) {
  const calls = rebuildCalls(schedule, opts);
  const skipped = schedule.skipped?.length ? `\nNot rebuilt (place these by hand or leave them): ${schedule.skipped.map((s) => `${s.name} (${s.reason})`).join("; ")}.` : "";
  return `Rebuild of ${schedule.clips.length} clip(s) at ${schedule.fps ?? 30} fps. With the draft open in 剪映's editor and these files in its media panel, send these ${calls.length} calls in order, each as written; ` +
    `when one fails, its error says what to repeat.${skipped}\n` +
    calls.map((c, i) => `${i + 1}. ${c.phase}: ${c.tool} ${JSON.stringify(c.args)}`).join("\n");
}

// The verify rows of a verify step's note ("JSON [...]" on its last line), or null.
export function verifyRows(text) {
  const m = /^JSON (\[.*\])$/m.exec(String(text ?? ""));
  try { return m ? JSON.parse(m[1]) : null; } catch { return null; }
}

// A Markdown report of a rebuild: the schedule, each phase's time, and the frame check.
export function report({ schedule, phases, rows, app }) {
  const fps = schedule.fps ?? 30;
  const tc = (t) => (t == null ? "?" : timecode(t, fps));
  const ok = (rows ?? []).filter((r) => r.frames === 0).length;
  const pieces = (rows ?? []).filter((r) => r.pieces);
  const lines = [
    `# 剪映 rebuild report`,
    "",
    `App: ${app}. Clips: ${schedule.clips.length}. Frame rate: ${fps} fps. On the target frame: ${ok}/${rows?.length ?? 0}.`,
    "",
    "| Phase | Result | Time |",
    "|---|---|---|",
    ...phases.map((p) => `| ${p.phase} | ${p.ok ? "ok" : `failed: ${p.error.replace(/\|/g, "/").slice(0, 200)}`} | ${(p.ms / 1000).toFixed(1)} s |`),
    "",
    "| Clip | Target | Found | Frames off | Read from |",
    "|---|---|---|---|---|",
    ...(rows ?? []).filter((r) => !r.pieces).map((r) => `| ${r.clip} | ${tc(r.target)} | ${tc(r.found)} | ${r.frames ?? "?"} | ${r.by} |`),
    ...pieces.map((r) => `\n${r.clip}: ${r.found} of ${r.pieces} pieces on the timeline.`),
  ];
  if (schedule.skipped?.length) lines.push("", "Not rebuilt:", ...schedule.skipped.map((s) => `- ${s.name}: ${s.reason}`));
  return lines.join("\n") + "\n";
}

