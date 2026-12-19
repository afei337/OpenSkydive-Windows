#!/usr/bin/env node
// Fixed cost of carrying each computer-use server: the same agent setup answering "OK" without any
// app, so the tokens are the system prompt plus the server's tool definitions. No app is driven.
//   node bench/tokens/baseline.js [--agent claude,codex,antigravity] [--reps 3] [--out file]
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENTS } from "./agents.js";
import { SCRATCH } from "../compare/apps.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const agents = arg("agent", "claude,codex,antigravity").split(",");
const reps = Number(arg("reps", 3));
const out = arg("out", fileURLToPath(new URL("./results/baseline.jsonl", import.meta.url)));
const dir = join(SCRATCH, "tokens");
mkdirSync(dir, { recursive: true });

for (let rep = 1; rep <= reps; rep++) for (const agent of agents) for (const tool of ["osd", "sky"]) {
  const r = await AGENTS[agent](tool, "Reply with the single word OK. Do not call any tool.", dir);
  const row = { at: new Date().toISOString(), agent, tool, rep, usage: r.usage, ms: r.ms, model: r.model, tools: r.tools, answer: String(r.answer).slice(0, 80) };
  appendFileSync(out, `${JSON.stringify(row)}\n`);
  console.log(JSON.stringify({ agent, tool, rep, input: r.usage.input, output: r.usage.output }));
}
