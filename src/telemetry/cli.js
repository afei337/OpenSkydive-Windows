// `openskydive traces` (docs/run-traces.md): list the newest runs from the index, print one run's
// trace, or print the folder. Reads files only; the service need not run.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const lines = (file) => existsSync(file)
  ? readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } })
  : [];

// The trace file of a run id or id prefix: the index first, then the day folders (a run still going).
export function findTrace(dir, id) {
  const hit = lines(join(dir, "index.jsonl")).reverse().find((x) => String(x.run_id).startsWith(id));
  if (hit) return join(dir, hit.file);
  if (!existsSync(dir)) return null;
  for (const day of readdirSync(dir).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort().reverse()) {
    const f = readdirSync(join(dir, day)).find((n) => n.slice(7).startsWith(id));
    if (f) return join(dir, day, f);
  }
  return null;
}

export function tracesCommand(cfg, args, out = console.log) {
  const dir = cfg.traces;
  if (!dir) { out('traces are off ("traces": false in config.json)'); return 1; }
  const [sub, id] = args;
  const json = args.includes("--json");
  if (sub === "path") { out(dir); return 0; }
  if (sub === "show") {
    const file = id && findTrace(dir, id);
    if (!file) { out(`no trace for run ${id ?? "(none given)"} in ${dir}`); return 1; }
    if (json) { out(readFileSync(file, "utf8").trimEnd()); return 0; }
    out(file);
    for (const e of lines(file)) out(describe(e));
    return 0;
  }
  const i = args.indexOf("--limit");
  const limit = i >= 0 ? Math.max(1, Number(args[i + 1]) || 20) : 20;
  const rows = lines(join(dir, "index.jsonl")).slice(-limit);
  if (json) { for (const r of rows) out(JSON.stringify(r)); return 0; }
  if (!rows.length) { out(`no runs yet in ${dir}`); return 0; }
  for (const r of rows) out(`${r.at}  ${String(r.run_id).slice(0, 8)}  ${String(r.outcome).padEnd(7)} ${r.turns ?? "?"}t ${r.tool_calls ?? "?"}c  ${r.instruction}`);
  return 0;
}

function describe(e) {
  const t = String(e.at ?? "").slice(11, 23);
  switch (e.type) {
    case "run_start": return `${t} start   ${e.provider ?? "?"} (${e.model ?? "?"}) ${e.instruction ?? ""}`;
    case "text": return `${t} text    [turn ${e.turn}] ${e.text}`;
    case "turn": return `${t} turn ${e.n}  ${e.ms ?? "?"} ms, first token ${e.first_token_ms ?? "?"} ms, calls ${(e.tool_calls ?? []).join(", ") || "none"}`;
    case "tool": return e.state === "started" ? `${t} tool    ${e.name} ${JSON.stringify(e.args ?? {})}` : `${t} tool    ${e.name} ${e.state} ${e.ms ?? "?"} ms: ${e.note ?? ""}`;
    case "final": return `${t} final   ok=${e.ok} ${e.turns} turns, ${e.tool_calls} calls, ${e.ms} ms: ${e.text ?? ""}`;
    case "status": return `${t} status  ${e.state}${e.message ? ` (${e.message})` : ""}`;
    default: return `${t} ${e.type}  ${JSON.stringify(e)}`;
  }
}
