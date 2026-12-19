#!/usr/bin/env node
// Medians per agent × task × tool from results/runs.jsonl (or --in file): success, input/output tokens,
// tool calls, wall time, host energy above the idle baseline. Prints Markdown, or JSON with --json.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const file = arg("in", fileURLToPath(new URL("./results/runs.jsonl", import.meta.url)));
const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => !r.error?.startsWith("skip"));
const med = (a) => { const v = a.filter(Number.isFinite).sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const sum = (a) => a.reduce((x, y) => x + y, 0);

const groups = {};
for (const r of rows) (groups[`${r.agent}|${r.task}|${r.tool}`] ??= []).push(r);
const out = Object.entries(groups).map(([k, rs]) => {
  const [agent, task, tool] = k.split("|");
  const e = (r) => (r.hostW?.all != null && r.hostW?.baseAll != null ? (r.hostW.all - r.hostW.baseAll) * r.ms / 1000 : null);
  return { agent, task, tool, runs: rs.length, ok: rs.filter((r) => r.ok).length,
    input: med(rs.map((r) => r.usage?.input)), uncached: med(rs.map((r) => (r.usage?.input ?? NaN) - (r.usage?.cached ?? 0))),
    output: med(rs.map((r) => r.usage?.output)),
    reasoning: med(rs.map((r) => r.usage?.reasoning ?? 0)),
    // Codex and agy count reasoning inside output (reasoning is a breakdown), so it is not added again.
    total: med(rs.map((r) => (r.usage?.input ?? NaN) + (r.usage?.output ?? 0))),
    calls: med(rs.map((r) => r.tools?.length)), other: sum(rs.map((r) => r.otherTools ?? 0)),
    secs: med(rs.map((r) => r.ms / 1000)), costUsd: med(rs.map((r) => r.costUsd ?? NaN)), hostJ: med(rs.map(e)),
    raw: rs.map((r) => ({ rep: r.rep, ok: r.ok, input: r.usage?.input, cached: r.usage?.cached, output: r.usage?.output, reasoning: r.usage?.reasoning, calls: r.tools?.length, secs: r.ms && +(r.ms / 1000).toFixed(1), detail: r.detail ?? r.error })) };
});
if (process.argv.includes("--json")) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
const f = (x, d = 0) => (x == null ? "—" : Number(x).toFixed(d));
console.log("| 代理 | 任务 | 工具 | 成功 | 输入 token | 未缓存输入 | 输出 | 思考 | 工具调用 | 耗时 s | 本机能耗 J | 费用 USD |\n|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const g of out.sort((a, b) => `${a.agent}${a.task}${a.tool}`.localeCompare(`${b.agent}${b.task}${b.tool}`)))
  console.log(`| ${g.agent} | ${g.task} | ${g.tool} | ${g.ok}/${g.runs} | ${f(g.input)} | ${f(g.uncached)} | ${f(g.output)} | ${f(g.reasoning)} | ${f(g.calls)} | ${f(g.secs, 1)} | ${f(g.hostJ)} | ${f(g.costUsd, 3)} |`);
