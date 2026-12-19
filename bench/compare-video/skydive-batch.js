#!/usr/bin/env node
// A batch of Skydive takes in one hold of the live queue.
//
//   node bench/compare-video/skydive-batch.js <scenario>... [--out <dir>] [--timeout <s>]
//
// Each scenario runs as `take.js <scenario> skydive` (voice route, drivers/skydive.js). The batch
// shares one SKYDIVE_CONTINUE_FILE, so Skydive's usage-pause Continue is pressed at most once in the
// whole batch (drivers/skydive-pause.js). A take that stops on a pause (exit code 4) ends the batch;
// the remaining scenarios are listed as not run. The launcher stays in its voice form for the whole
// batch (switching it back would restart Skydive's helper and bring the pause back); the batch puts
// skydive.launcherInput and the default microphone back on exit, error or signal.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadScenario } from "./lib/scenarios.js";
import { tryRun } from "./lib/sh.js";

const args = process.argv.slice(2);
const ids = args.filter((a, i) => !a.startsWith("--") && !["--out", "--timeout"].includes(args[i - 1]));
const passOn = args.filter((a) => !ids.includes(a));
const self = fileURLToPath(import.meta.url);
const take = new URL("./take.js", import.meta.url).pathname;

const run = (cmd, argv, env = {}) => new Promise((ok) => {
  const child = spawn(cmd, argv, { stdio: "inherit", env: { ...process.env, ...env } });
  child.on("exit", (code) => ok(code ?? 1));
});

async function main() {
  if (!ids.length) { console.error("usage: skydive-batch.js <scenario>... [--out <dir>] [--timeout <s>]"); return 2; }
  const scenarios = await Promise.all(ids.map(loadScenario));
  if (!process.env.OPENSKYDIVE_QUEUE_HELD) {
    const apps = [...new Set(scenarios.flatMap((s) => s.apps))];
    return run("openskydive", ["queue", ...apps.flatMap((a) => ["--app", a]), "--", process.execPath, self, ...args], { FOCUS_STEAL_OK: "1" });
  }
  const before = { pref: (await tryRun("defaults", ["read", "com.openai.sky.dive", "skydive.launcherInput"])) || "text",
    mic: await tryRun("SwitchAudioSource", ["-c", "-t", "input"]) };
  let restored = null;
  const restore = () => (restored ??= (async () => {
    await tryRun("defaults", ["write", "com.openai.sky.dive", "skydive.launcherInput", "-string", before.pref]);
    if (before.mic) await tryRun("SwitchAudioSource", ["-t", "input", "-s", before.mic]);
    const now = { pref: await tryRun("defaults", ["read", "com.openai.sky.dive", "skydive.launcherInput"]), mic: await tryRun("SwitchAudioSource", ["-c", "-t", "input"]) };
    console.log(`skydive-batch: restored launcherInput=${now.pref}, microphone=${now.mic}`);
  })());
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, async () => { await restore(); process.exit(130); });
  const marker = join(tmpdir(), `skydive-continue-${process.pid}.json`);
  rmSync(marker, { force: true });
  const results = [];
  try {
    for (const s of scenarios) {
      if (results.some((r) => r.exit === 4)) { results.push({ scenario: s.id, exit: null, note: "not run: batch stopped" }); continue; }
      const code = await run(process.execPath, [take, s.id, "skydive", ...passOn], { SKYDIVE_CONTINUE_FILE: marker });
      results.push({ scenario: s.id, exit: code });
    }
  } finally {
    await restore();
  }
  const continued = existsSync(marker) ? JSON.parse(readFileSync(marker, "utf8")) : null;
  rmSync(marker, { force: true });
  console.log(JSON.stringify({ batch: results, continue_pressed: continued }, null, 1));
  return results.every((r) => r.exit === 0) ? 0 : results.some((r) => r.exit === 4) ? 4 : 1;
}

main().then((c) => process.exit(c), (e) => { console.error(e.stack || e.message); process.exit(1); });
