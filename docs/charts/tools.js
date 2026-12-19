// Three computer-use tools on the same background tasks, read from the comparison harness results
// (bench/compare/results/tools/<backend>.json, written by
// `node bench/compare/run.js --backend native,chatgpt,agent-desktop --results bench/compare/results/tools`).
import { readFileSync } from "node:fs";

export const TOOLS = ["native", "chatgpt", "agent-desktop"];
export const TOOL_COLOR = { native: "#257de0", chatgpt: "#f47230", "agent-desktop": "#00b894" };
const median = (a) => { const s = [...a].sort((p, q) => p - q); return s.length ? s[Math.floor(s.length / 2)] : null; };

// Per backend and task: median wall ms over the runs that ran, passes, runs and side effects.
export function loadTools(dir) {
  const out = {};
  const runs = [];
  for (const b of TOOLS) {
    const res = JSON.parse(readFileSync(new URL(`${b}.json`, dir), "utf8"));
    runs.push(res);
    const by = {};
    for (const r of res.rows.filter((x) => x.status === "pass" || x.status === "fail")) (by[r.task] ??= []).push(r);
    out[b] = Object.fromEntries(Object.entries(by).map(([task, rows]) => [task, {
      ms: median(rows.map((r) => r.wallMs)),
      pass: rows.filter((r) => r.status === "pass").length,
      runs: rows.length,
      pointer: rows.some((r) => r.pointerMovedBySoftware),
      front: rows.some((r) => r.frontToTarget),
      taps: Math.max(...rows.map((r) => (r.tapsDuring ?? r.tapsBefore) - r.tapsBefore)),
    }]));
  }
  // Not enumerable, so Object.keys(out) stays the list of tools.
  const newest = runs.map((r) => r.at).sort().at(-1) ?? "";
  const st = runs.find((r) => r.stamp)?.stamp;
  Object.defineProperty(out, "meta", { value: { reps: Math.min(...runs.map((r) => r.reps)), date: newest.slice(0, 10),
    macos: (st?.macos ?? runs[0]?.host?.macos ?? "").split(".")[0], chip: st?.machine?.chip?.replace(/^Apple /, "") ?? "?" } });
  return out;
}

// One row per task, one bar per tool; a run that did not pass every time shows its pass count.
export function toolsChart(t, data, { text, bar, legend, svg, C }) {
  const tasks = Object.keys(data.native);
  const W = 900, L = 250, R = 70, top = 104, row = 58, plot = W - L - R;
  const max = Math.ceil(Math.max(...TOOLS.flatMap((b) => tasks.map((k) => data[b][k]?.ms ?? 0))) / 1000) * 1000;
  const sx = (v) => (v / max) * plot;
  let b = text(24, 36, t.tTitle, { size: 18, weight: 600 }) + text(24, 58, t.tSub, { size: 12, fill: C.muted });
  b += legend(24, 84, TOOLS.map((k) => [t.tools[k], TOOL_COLOR[k]]));
  for (let v = 0; v <= max; v += max > 4000 ? 2000 : 1000) {
    const x = L + sx(v);
    b += `<line x1="${x}" y1="${top - 6}" x2="${x}" y2="${top + tasks.length * row}" stroke="${C.grid}"/>`;
    b += text(x, top + tasks.length * row + 16, `${v} ${t.ms}`, { size: 11, fill: C.muted, anchor: "middle" });
  }
  tasks.forEach((k, i) => {
    const y = top + i * row;
    b += text(L - 12, y + 28, t.tasks[k], { anchor: "end" });
    TOOLS.forEach((tool, j) => {
      const d = data[tool][k];
      if (!d) return;
      const by = y + 4 + j * 16;
      const label = `${d.ms}${d.pass < d.runs ? `  (${d.pass}/${d.runs} ${t.passed})` : ""}`;
      b += bar(L, by, Math.max(sx(d.ms), 2), 13, TOOL_COLOR[tool]);
      b += text(L + Math.max(sx(d.ms), 2) + 6, by + 11, label, { size: 11, fill: j ? C.muted : C.ink, weight: j ? undefined : 600 });
    });
  });
  return svg(W, top + tasks.length * row + 34, b);
}
