#!/usr/bin/env node
// Every agent × tool × task × rep of the token comparison, one queued run each (so other live tests
// interleave), tools alternating within a rep so host load drifts hit both sides alike.
//   node bench/tokens/drive.js [--agent claude,codex,antigravity] [--task calculator,textedit,settings] [--tool osd,sky,ad,cua] [--claude-models a,b] [--codex-models a] [--agy-models a] [--reps 3] [--out file] [--resume]
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TASKS } from "./tasks.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const agents = arg("agent", "claude,codex,antigravity").split(",");
const tasks = TASKS.filter((t) => arg("task", TASKS.map((x) => x.name).join(",")).split(",").includes(t.name));
const reps = Number(arg("reps", 3));
const toolList = arg("tool", "osd,sky").split(",");
// Models per agent CLI (comma list); each model is a separate column of the comparison.
const models = { claude: arg("claude-models", process.env.CLAUDE_MODEL ?? ""), codex: arg("codex-models", process.env.CODEX_MODEL ?? ""), antigravity: arg("agy-models", process.env.AGY_MODEL ?? "") };
const ENV = { claude: "CLAUDE_MODEL", codex: "CODEX_MODEL", antigravity: "AGY_MODEL" };
const out = arg("out", fileURLToPath(new URL("./results/runs.jsonl", import.meta.url)));
const once = fileURLToPath(new URL("./once.js", import.meta.url));
// --resume: skip every cell whose run already finished in the out file (a setup failure has no ms and runs again).
const done = new Set();
if (process.argv.includes("--resume") && existsSync(out)) for (const l of readFileSync(out, "utf8").split("\n").filter(Boolean)) {
  const r = JSON.parse(l);
  if (r.ms != null) done.add(`${r.agent}|${r.model ?? ""}|${r.tool}|${r.task}|${r.rep}`);
}

for (let rep = 1; rep <= reps; rep++) {
  for (const agent of agents) for (const model of (models[agent] || "").split(",")) for (const task of tasks) {
    // Rotate the tool order each rep so host load drifts hit every tool alike.
    const k = (rep - 1) % toolList.length;
    const tools = [...toolList.slice(k), ...toolList.slice(0, k)];
    for (const tool of tools) {
      if (done.has(`${agent}|${model}|${tool}|${task.name}|${rep}`)) continue;
      const env = model ? { ...process.env, [ENV[agent]]: model } : process.env;
      const r = spawnSync("openskydive", ["queue", "--app", task.app, "--", process.execPath, once, "--agent", agent, "--tool", tool, "--task", task.name, "--rep", String(rep), "--out", out], { encoding: "utf8", env });
      process.stdout.write((r.stdout || "").split("\n").filter((l) => l.startsWith("{")).join("\n") + "\n");
      if (r.status) process.stderr.write(r.stderr.slice(-500));
    }
  }
}
