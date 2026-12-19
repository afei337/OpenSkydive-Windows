#!/usr/bin/env node
// Background computer-use comparison: the same tasks through each executor backend, imported
// directly (never through the service on port 18790).
//   node bench/compare/run.js [--backend chatgpt,native,agent-desktop] [--task name,...] [--skip name,...] [--reps 3] [--keep-cursor] [--results <dir>] [--fresh]
//   node bench/compare/run.js --start-cursor   (once: start the throwaway Cursor profile; it takes focus)
// Per task and backend it records success by independent readback, latency per operation,
// pointer, front app and key window before/after, event taps during and after, processes left
// behind and WindowServer CPU. Results go to bench/compare/results/<backend>.json; render the
// table with `node bench/compare/report.js`. Every app state a task changes is restored, apps the
// harness started are quit, and approvals the executor added are revoked. A run waits its turn in
// the host-wide live-test queue (src/live-queue.js) before it touches any app.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { BACKENDS, timed } from "./backends.js";
import { SCRATCH, isRunning, quitIfStarted, run } from "./apps.js";
import { diff, frontWatch, pidsOf, snapshot, wsBaseline } from "./probes.js";
import { TASKS_A } from "./tasks-a.js";
import { TASKS_B } from "./tasks-b.js";
import { listApproved, revoke } from "../../src/executor/approvals.js";
import { enterLiveQueue } from "../../src/live-queue.js";
import { scrub } from "./scrub.js";
import { stamp } from "./stamp.js";

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
const backends = arg("backend", "chatgpt").split(",");
const only = arg("task", "") ? arg("task").split(",") : null;
const reps = Number(arg("reps", "1"));
const skip = arg("skip", "").split(",");
const TASKS = [...TASKS_A, ...TASKS_B].filter((t) => (!only || only.includes(t.name)) && !skip.includes(t.name));
const RESULTS = arg("results") ? new URL(`file://${resolve(arg("results"))}/`) : new URL("./results/", import.meta.url);
mkdirSync(RESULTS, { recursive: true });

const log = [];
let ownFront = null;
const procOf = (t) => t.proc ?? t.app.split(".").pop();
const say = (m) => { console.error(m); };

async function runTask(x, task, rep) {
  const row = { task: task.name, app: task.app, rep };
  if (task.guard) {
    const s0 = await snapshot();
    // A front app our own previous task brought forward (Finder Go to Folder) is not the person using it.
    if (s0.front === task.guard && s0.front !== ownFront) return { ...row, status: "skipped", detail: `${task.guard} is frontmost (in use)` };
  }
  let s;
  try {
    s = (await task.setup()) ?? {};
  } catch (e) {
    const skip = e.message.startsWith("skip:");
    return { ...row, status: skip ? "skipped" : "setup-error", detail: e.message.slice(0, 200) };
  }
  const { x: tx, ops } = timed(x);
  const wsIdlePct = await wsBaseline();
  const ignorePids = await pidsOf(procOf(task));
  const before = await snapshot();
  const stopWatch = frontWatch();
  const t0 = performance.now();
  let out;
  let error = null;
  try {
    out = await task.run(tx, s);
  } catch (e) {
    error = e.message.slice(0, 300);
  }
  const wall = Math.round(performance.now() - t0);
  const frontSeen = await stopWatch();
  const during = await snapshot();
  const r0 = performance.now();
  await x.reset();
  const resetMs = Math.round(performance.now() - r0);
  const after = await snapshot();
  let check = { ok: false, detail: "not checked" };
  try { check = await task.check(s, out); } catch (e) { check = { ok: false, detail: `readback failed: ${e.message.slice(0, 200)}` }; }
  try { await task.cleanup(x, s); } catch (e) { say(`  cleanup of ${task.name} failed: ${e.message}`); row.cleanupError = e.message.slice(0, 200); }
  await x.reset();
  await new Promise((r) => setTimeout(r, 1000)); // short-lived helpers exit; what is left stays
  const settled = await snapshot();
  const effects = diff(before, settled, { targetApp: task.app, ignorePids: [...ignorePids, ...(await pidsOf(procOf(task)))] });
  return {
    ...row,
    status: error?.startsWith("skip:") ? "skipped" : check.ok ? "pass" : "fail",
    detail: check.detail,
    error,
    wallMs: wall,
    resetMs,
    ops,
    tapsDuring: during.taps,
    // Every front app seen while the task ran, with how long it stayed (100 ms sampling).
    frontSeen,
    tapsAfterReset: after.taps,
    wsIdlePct,
    ...effects,
  };
}

async function runBackend(name) {
  let x;
  try {
    x = await BACKENDS[name]((m) => log.push(`${new Date().toISOString()} ${m}`));
  } catch (e) {
    say(`${name}: ${e.message}`);
    return { backend: name, unavailable: e.message, rows: [] };
  }
  // The runtime or helper is expected to live for the whole session: start it before the first
  // task, so it is not counted as that task's leftover.
  await x.connect?.().catch((e) => say(`${name}: connect failed: ${e.message}`));
  const start = await snapshot();
  const rows = [];
  const t0 = Date.now();
  try {
    for (let rep = 1; rep <= reps; rep++) {
      for (const task of TASKS) {
        say(`${name} ${task.name} #${rep}`);
        const r = await runTask(x, task, rep);
        say(`  ${r.status} ${r.wallMs ?? ""} ms ${r.detail ?? ""}${r.error ? ` error: ${r.error}` : ""}`);
        if (r.frontToTarget) ownFront = r.frontAfter; else if (r.frontAfter && r.frontAfter !== ownFront) ownFront = null;
        rows.push(r);
      }
    }
  } finally {
    await x.close().catch((e) => say(`close failed: ${e.message}`));
  }
  await new Promise((r) => setTimeout(r, 1500));
  const end = await snapshot();
  const appPids = (await Promise.all(TASKS.map((t) => pidsOf(procOf(t))))).flat();
  const closing = diff(start, end, { ignorePids: appPids });
  return { backend: name, at: new Date(t0).toISOString(), durationS: Math.round((Date.now() - t0) / 1000), reps, rows,
    afterClose: { leftover: closing.leftover, tapsBefore: start.taps, tapsAfter: end.taps } };
}

await enterLiveQueue(`bench/compare/run.js ${process.argv.slice(2).join(" ")}`.trim());

if (process.argv.includes("--start-cursor")) {
  const p = `${SCRATCH}/cursor-profile`;
  const file = `${SCRATCH}/bench-cursor.txt`;
  writeFileSync(file, "");
  await run("open", ["-g", "-n", "-a", "Cursor", "--args", "--user-data-dir", p, "--extensions-dir", `${p}-ext`, "--new-window", file]);
  say("started the throwaway Cursor profile; it may have taken focus");
  process.exit(0);
}

// A run of some tasks replaces only those tasks' rows in the backend's results; the rest stay,
// each row stamped with the run it came from.
function merge(backend, res) {
  for (const r of res.rows) r.runAt = res.at;
  if (!res.rows.length || process.argv.includes("--fresh")) return res; // --fresh: publish one run only
  let old = null;
  try { old = JSON.parse(readFileSync(new URL(`${backend}.json`, RESULTS), "utf8")); } catch { return res; }
  const ran = new Set(res.rows.filter((r) => r.status !== "skipped").map((r) => r.task));
  const fresh = res.rows.filter((r) => ran.has(r.task));
  const kept = (old.rows ?? []).filter((r) => !ran.has(r.task)).map((r) => ({ ...r, runAt: r.runAt ?? old.at }));
  return { ...res, rows: [...kept, ...fresh], runs: [...new Set([...(old.runs ?? [old.at]), res.at])] };
}

const approvedBefore = new Set(listApproved());
const wasRunning = Object.fromEntries(await Promise.all([...new Set(TASKS.map((t) => t.app))].map(async (a) => [a, await isRunning(a)])));
try {
  for (const b of backends) {
    if (!BACKENDS[b]) { say(`unknown backend ${b}`); continue; }
    const res = await runBackend(b);
    // A backend that did not start keeps its published results: an empty run must never replace them.
    if (res.unavailable) { say(`${b}: unavailable, results/${b}.json left as it was`); process.exitCode = 1; continue; }
    res.host = { macos: await run("sw_vers", ["-productVersion"]), log: log.splice(0).slice(-200) };
    res.stamp = await stamp();
    // Results are published: scrub app names, paths and the executor log before writing.
    writeFileSync(new URL(`${b}.json`, RESULTS), `${JSON.stringify(scrub(merge(b, res)), null, 1)}\n`);
    const pass = res.rows.filter((r) => r.status === "pass").length;
    say(`${b}: ${pass}/${res.rows.length} passed; results/${b}.json`);
  }
} finally {
  for (const id of listApproved()) if (!approvedBefore.has(id)) { revoke(id); say(`revoked approval: ${id}`); }
  for (const [app, was] of Object.entries(wasRunning)) {
    if (app === "com.todesktop.230313mzl4w4u92") continue;
    await quitIfStarted(app, was);
  }
  if (!process.argv.includes("--keep-cursor")) {
    for (const pid of await pidsOf(`${SCRATCH}/cursor-profile`)) { try { process.kill(pid); } catch { /* gone */ } }
  }
}
