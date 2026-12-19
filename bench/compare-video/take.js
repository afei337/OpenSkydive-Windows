#!/usr/bin/env node
// One recorded take: one scenario, one tool.
//
//   node bench/compare-video/take.js <scenario> <osd|skydive|freefall> [--out <dir>] [--timeout <s>] [--rehearse]
//
// It queues itself on the host-wide live queue (`openskydive queue --app <each scenario app>`)
// with FOCUS_STEAL_OK=1, then: silence the other tools -> clean frame (lib/clean.js) -> scenario
// setup -> park its windows in the recorded region -> readback must fail -> record -> tool.start
// (t0 = Return, or the POST for OpenSkydive) -> readback every 250 ms until it passes or the
// timeout (180 s; 10 s after the tool says it is done) -> stop the tool -> 3.5 s tail -> stop
// recording -> reset, restore -> append a row to <out>/results.json and write a contact sheet.
// Pass is the scenario's own readback, never the tool's answer; ms runs from t0 to the start of
// the readback that passed. --rehearse does everything up to typing the prompt, then clears it:
// no recording, no Return, no row.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TOOLS } from "./drivers/index.js";
import { TOOL_BUNDLES, TOOL_OWNERS, silence, unsilence } from "./drivers/common.js";
import { RECT, frameWatch, park, preflight, privacyMasks, restore } from "./lib/clean.js";
import { appNames, apps, hidePids, mainDisplay, windows } from "./lib/mac.js";
import { Recorder } from "./lib/recorder.js";
import { appendRow, outDir } from "./lib/results.js";
import { loadScenario } from "./lib/scenarios.js";
import { contactSheet } from "./lib/sheet.js";
import { sleep } from "./lib/sh.js";

// Window owners of the tool being recorded. The other tools' windows count as dirty: another session's
// OpenSkydive observe reopened its command bar, listening, in the middle of a Freefall take.
const ownOwners = (id) => TOOL_OWNERS.filter((o) => (/^Freefall/.test(o) ? "freefall" : /^Skydive/.test(o) ? "skydive" : "osd") === id);
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const positional = args.filter((a, i) => !a.startsWith("--") && !["--out", "--timeout"].includes(args[i - 1]));
const [scenarioId, toolId] = positional;
const rehearse = args.includes("--rehearse");
const timeoutS = Number(flag("--timeout") ?? 180);

async function main() {
  if (!scenarioId || !TOOLS[toolId]) {
    console.error("usage: take.js <scenario> <osd|skydive|freefall> [--out <dir>] [--timeout <s>] [--rehearse]");
    return 2;
  }
  const scenario = await loadScenario(scenarioId);
  if (!process.env.OPENSKYDIVE_QUEUE_HELD) return requeue(scenario);
  const tool = TOOLS[toolId];
  const out = outDir(process.argv);
  const info = await tool.info();
  const dir = join(out, "takes", scenario.id);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${tool.id}.mov`);
  const row = { scenario: scenario.id, scenario_source: scenario.source, tool: tool.id, tool_name: tool.name,
    version: info.version, model: info.model, tool_note: info.note, instruction: scenario.instruction,
    started_at: new Date().toISOString(), timeout_s: timeoutS };
  const live = { state: null, undo: null, rec: null, running: false, done: false };
  // What the clean frame changed, on disk until it is undone: a take that crashed is undone by the next.
  const saved = join(out, ".take-state.json");
  if (existsSync(saved)) {
    console.error(`take: restoring what an earlier take left changed (${saved})`);
    await restore(JSON.parse(readFileSync(saved, "utf8")));
    rmSync(saved, { force: true });
  }

  const cleanup = async () => {
    if (live.done) return;
    live.done = true;
    const errors = [];
    const step = async (name, f) => { try { await f(); } catch (e) { errors.push(`${name}: ${e.message}`); } };
    if (live.running) await step("stop", () => tool.stop());
    if (live.rec) await step("recorder", async () => { live.result = await live.rec.stop(); });
    await step("reset", () => scenario.reset());
    await step("disarm", () => tool.disarm());
    await step("unsilence", () => unsilence(live.undo));
    if (live.state) errors.push(...(await restore(live.state)));
    if (errors.length) row.cleanup_errors = errors;
    else rmSync(saved, { force: true });
  };
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, async () => { row.error = `interrupted (${sig})`; await cleanup(); process.exit(130); });

  try {
    live.undo = await silence(tool.id);
    live.state = await preflight({ keep: [...scenario.apps, ...TOOL_BUNDLES, ...tool.keep], dark: !scenario.ownsAppearance });
    writeFileSync(saved, JSON.stringify(live.state));
    await tool.arm();
    await scenario.setup();
    if (scenario.park !== false) {
      const outside = await park(live.state, scenario.apps);
      if (outside.length) row.parked_outside = outside;
    }
    writeFileSync(saved, JSON.stringify(live.state));
    const masks = [...(await privacyMasks(scenario.apps)), ...(scenario.masks ? await scenario.masks() : [])];
    row.masks = masks.length;
    row.maskRects = masks;
    // Nothing but the scenario apps and the tools may be in the region when recording starts.
    // An app hidden a moment ago can still have a window on screen: hide what is there once more.
    let pw = frameWatch([...ownOwners(tool.id), ...(await appNames(scenario.apps))]);
    await pw.sample(0);
    if (pw.dirty().length) {
      const owners = new Set(pw.dirty().map((d) => d.owner));
      const pids = [...new Set((await windows()).filter((w) => owners.has(w.owner)).map((w) => w.pid))];
      live.state.hidden.push(...(await hidePids(pids)));
      writeFileSync(saved, JSON.stringify(live.state));
      await sleep(1000);
      pw = frameWatch([...ownOwners(tool.id), ...(await appNames(scenario.apps))]);
      await pw.sample(0);
    }
    // A hidden app can leave a window in the list that draws nothing (Shortcuts, measured by
    // screenshot 2026-12-17): those are logged, not refused. A visible app's window still refuses.
    const hiddenOwners = new Set((await apps()).filter((x) => x.hidden).map((x) => x.name));
    const ghosts = pw.dirty().filter((d) => hiddenOwners.has(d.owner));
    if (ghosts.length) row.pre_dirty_hidden = ghosts;
    const stray = pw.dirty().filter((d) => !hiddenOwners.has(d.owner));
    if (stray.length) {
      row.pre_dirty = stray;
      throw new Error(`harness: windows in the region before recording: ${stray.map((d) => d.owner).join(", ")}`);
    }
    const pre = await scenario.readback();
    if (pre.pass) throw new Error(`readback passes before the instruction (${pre.detail}): the setup did not reset the state`);
    if (rehearse) {
      await tool.start(scenario.instruction, { submit: false });
      row.rehearsed = true;
    } else await record(scenario, tool, file, dir, row, live);
  } catch (e) {
    row.error = e.message;
    if (e.stop) row.stopped = true;
  } finally {
    await cleanup();
  }
  if (rehearse) {
    delete row.maskRects;
    console.log(JSON.stringify({ rehearse: row.error ? "failed" : "ok", ...row }, null, 1));
    return row.error ? 1 : 0;
  }
  if (row.file) row.sheet = await contactSheet(row.file, row.file.replace(/\.mov$/, "-sheet.png")).catch((e) => `failed: ${e.message}`);
  appendRow(out, row);
  console.log(JSON.stringify(row, null, 1));
  return row.stopped ? 4 : row.error ? 1 : 0;
}

// The recorded part of a take; fills row.
async function record(scenario, tool, file, dir, row, live) {
  const masks = row.maskRects;
  delete row.maskRects;
  if (existsSync(file)) renameSync(file, join(dir, `${tool.id}-${Date.now()}.mov`));
  const display = await mainDisplay();
  live.rec = new Recorder({ file, crop: RECT, scale: display.scale, masks });
  await live.rec.start();
  const watch = frameWatch([...ownOwners(tool.id), ...(await appNames(scenario.apps))], live.state);
  await sleep(1000);
  live.running = true;
  const t0 = await tool.start(scenario.instruction);
  if (tool.extra) Object.assign(row, tool.extra);
  let last = null, passAt = null, doneAt = null, passReadMs = null, maxReadMs = 0;
  while (Date.now() < t0 + timeoutS * 1000) {
    const at = Date.now();
    const timed = scenario.readback().catch((e) => ({ pass: false, detail: `readback error: ${e.message}` }))
      .then((r) => ({ r, ms: Date.now() - at }));
    const [{ r: rb, ms: readMs }] = await Promise.all([timed, watch.sample(at - t0)]);
    last = rb;
    maxReadMs = Math.max(maxReadMs, readMs);
    // The pass time is the start of the first passing readback; readback_ms (its duration) is the resolution.
    if (rb.pass) { passAt = at; passReadMs = readMs; break; }
    const st = await tool.status().catch(() => null);
    if (st?.state === "done") {
      doneAt ??= Date.now();
      row.tool_answer = String(st.text ?? "").slice(0, 300);
      if (Date.now() - doneAt > 10000) break;
    }
    await sleep(Math.max(0, 250 - (Date.now() - at)));
  }
  const endAt = passAt ?? Date.now();
  await tool.stop();
  live.running = false;
  await sleep(3500);
  await watch.sample(Date.now() - t0);
  const r = await live.rec.stop();
  live.rec = null;
  Object.assign(row, { pass: Boolean(passAt), ms: endAt - t0, detail: last?.detail ?? null, file,
    t0_offset_s: +((t0 - r.startWall) / 1000).toFixed(3), end_offset_s: +((endAt - r.startWall) / 1000).toFixed(3),
      frames: r.frames, duration_s: r.duration, recorder: r.backend, recording_short_s: r.short_s, dirty: watch.dirty(),
    readback_ms: passReadMs, readback_ms_max: maxReadMs });
    if (!passAt) row.failure = doneAt ? "the tool finished but the readback did not pass" : `no pass within ${timeoutS} s`;
}

// Runs this same command again inside the live queue, approving the scenario's apps for it.
function requeue(scenario) {
  const self = fileURLToPath(import.meta.url);
  const q = ["queue", ...scenario.apps.flatMap((a) => ["--app", a]), "--", process.execPath, self, ...args];
  return new Promise((ok) => {
    const child = spawn("openskydive", q, { stdio: "inherit", env: { ...process.env, FOCUS_STEAL_OK: "1" } });
    child.on("exit", (code) => ok(code ?? 1));
  });
}

main().then((code) => process.exit(code), (e) => { console.error(e.stack || e.message); process.exit(1); });
