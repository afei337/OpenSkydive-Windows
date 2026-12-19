#!/usr/bin/env node
// One token-comparison run: set the task's app up, let one agent CLI do the task through one
// computer-use MCP server, read the result back independently, restore the app, append a JSON line.
//   node bench/tokens/once.js --agent claude|codex|antigravity --tool osd|sky|ad|cua --task <name> [--rep n] [--out file]
// Run it inside `openskydive queue --app <bundle id> -- …` (drive.js does), so the app is approved
// for the computer-use runtime and no other live test drives it meanwhile.
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENTS, TOOLS, prompt } from "./agents.js";
import { TASKS } from "./tasks.js";
import { SCRATCH } from "../compare/apps.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const agent = arg("agent"), tool = arg("tool"), rep = Number(arg("rep", 1));
const task = TASKS.find((t) => t.name === arg("task"));
if (!AGENTS[agent] || !TOOLS.includes(tool) || !task) throw new Error(`usage: --agent claude|codex|antigravity --tool ${TOOLS.join("|")} --task <name>`);
const out = arg("out", new URL("./results/runs.jsonl", import.meta.url).pathname);
mkdirSync(join(out, ".."), { recursive: true });
const dir = join(SCRATCH, "tokens");
mkdirSync(dir, { recursive: true });

// Host power while the agent works (macmon, 500 ms): the local side of the run's energy.
const power = [];
const mon = spawn("macmon", ["pipe", "-i", "500"], { stdio: ["ignore", "pipe", "ignore"] });
let mb = "";
mon.stdout.on("data", (d) => { mb += d; const ls = mb.split("\n"); mb = ls.pop(); for (const l of ls) { try { const j = JSON.parse(l); power.push({ t: Date.now(), all: j.all_power, cpu: j.cpu_power, gpu: j.gpu_power }); } catch {} } });

// The requested model, so a run that fails in setup still says which cell it belongs to.
const wanted = { claude: process.env.CLAUDE_MODEL, codex: process.env.CODEX_MODEL, antigravity: process.env.AGY_MODEL }[agent];
const row = { at: new Date().toISOString(), agent, tool, task: task.name, rep, ...(wanted && { model: wanted }) };
let s;
try {
  s = await task.setup();
  const base = power.slice(-4);
  const t0 = Date.now();
  const r = await AGENTS[agent](tool, prompt(tool, task.prompt(s)), dir);
  const during = power.filter((p) => p.t >= t0);
  const avg = (a, k) => (a.length ? a.reduce((x, p) => x + p[k], 0) / a.length : null);
  const check = await task.check(s, r.answer);
  Object.assign(row, { ok: check.ok, detail: check.detail, ms: r.ms, timedOut: r.timedOut, exit: r.code, model: r.model, turns: r.turns,
    usage: r.usage, costUsd: r.costUsd, tools: r.tools, otherTools: r.otherTools, stepTypes: r.stepTypes,
    answer: String(r.answer).slice(-300), err: r.code ? r.err.slice(-600) : undefined,
    hostW: { all: avg(during, "all"), cpu: avg(during, "cpu"), gpu: avg(during, "gpu"), baseAll: avg(base, "all"), samples: during.length } });
  if (process.env.TOKBENCH_RAW) writeFileSync(join(dir, `${agent}-${tool}-${task.name}-${rep}.out`), r.out);
} catch (e) {
  Object.assign(row, { ok: false, error: e.message });
} finally {
  try { if (s !== undefined) await task.cleanup(s); } catch (e) { row.cleanupError = e.message; }
  mon.kill();
}
appendFileSync(out, `${JSON.stringify(row)}\n`);
console.log(JSON.stringify({ agent, tool, task: task.name, rep, ok: row.ok, ms: row.ms, usage: row.usage, tools: row.tools?.length, other: row.otherTools, error: row.error, detail: row.detail }));
