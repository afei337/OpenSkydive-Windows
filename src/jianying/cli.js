// openskydive jianying schedule <source> [--only a,b]   print the schedule a source gives
// openskydive jianying plan <source> [--cursors 4] [--app 剪映]   print the rebuild's calls
// openskydive jianying rebuild <source> [--cursors 4] [--app 剪映] [--port 18790] [--report file.md]
//                                       [--dry-run]   run the rebuild through the service, then print
//                                       (or write) the frame report; exit 1 when a clip is off its frame
// <source>: a schedule JSON file, a draft_content.json, a draft folder or a draft's name. The draft
// must be open in 剪映's editor with its media panel holding the files. Each cursor of act_together
// is its own MCP client named after the cursor, so the HUD shows one named cursor per group.
import { writeFileSync } from "node:fs";
import { DEFAULT_APP, callsText, rebuildCalls, report, verifyRows } from "./rebuild.js";
import { loadSchedule } from "./schedule.js";

function flags(args) {
  const out = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a.startsWith("--")) out[a.slice(2)] = args[++i];
    else out._.push(a);
  }
  return out;
}

// call(name, args, client) over MCP HTTP: one session per client name, kept for the run.
export function mcpCaller(base) {
  const sessions = new Map();
  const open = async (client) => {
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
    const c = new Client({ name: client, version: "1" });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
    return c;
  };
  const call = async (name, args, client) => {
    if (!sessions.has(client)) sessions.set(client, open(client));
    return (await sessions.get(client)).callTool({ name, arguments: args }, undefined, { timeout: 600000 });
  };
  call.close = async () => { for (const s of sessions.values()) await (await s).close().catch(() => {}); };
  return call;
}

const textOf = (r) => r?.content?.find((c) => c.type === "text")?.text ?? "";
const errorOf = (r) => { try { return JSON.parse(textOf(r)).failed?.error ?? textOf(r); } catch { return textOf(r); } };
const notesOf = (r) => { try { return JSON.parse(textOf(r)).events?.map((e) => e.note) ?? []; } catch { return []; } };

// One call of the rebuild; act_together runs its plans as parallel act calls, one client each.
async function send(call, c) {
  const plans = c.tool === "act_together" ? c.args.plans : [{ cursor: "剪映", ...c.args }];
  const results = await Promise.all(plans.map(({ cursor, ...plan }) => call("act", plan, `${cursor}`)));
  const failed = results.map((r, i) => (r.isError ? `[${plans[i].cursor}] ${errorOf(r).slice(0, 600)}` : null)).filter(Boolean);
  return { ok: !failed.length, error: failed.join("\n"), notes: results.flatMap(notesOf) };
}

// Runs the calls in order and stops after a failed start (nothing can be placed without the scale);
// a failed build still gets its verify, so the report shows what landed. Returns {phases, rows}.
export async function runRebuild(calls, call, log = () => {}) {
  const phases = [];
  let rows = null, broken = false;
  for (const c of calls) {
    if (broken && c.phase !== "restore" && c.phase !== "verify") continue;
    const t0 = Date.now();
    let r = await send(call, c);
    if (!r.ok && c.phase === "align") { log(`align: retrying once\n${r.error}`); r = await send(call, c); }
    phases.push({ phase: c.phase, ok: r.ok, ms: Date.now() - t0, error: r.error });
    log(`${c.phase}: ${r.ok ? "ok" : "failed"} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    if (c.phase === "verify") rows = r.notes.map(verifyRows).find(Boolean) ?? null;
    if (!r.ok && (c.phase === "add" || c.phase === "prepare" || c.phase === "start")) broken = c.phase === "start" ? "all" : true;
    if (broken === "all") break;
  }
  return { phases, rows };
}

export async function jianyingCommand(args, { env = process.env, call: given, out = console.log, err = console.error } = {}) {
  const f = flags(args);
  const [sub, src] = f._;
  const app = f.app ?? DEFAULT_APP;
  const cursors = Number(f.cursors ?? 4);
  if (!["schedule", "plan", "rebuild"].includes(sub) || !src) {
    err("usage: openskydive jianying schedule|plan|rebuild <schedule.json | draft folder | draft name> [--only a,b] [--cursors 4] [--app 剪映] [--port 18790] [--report file.md] [--dry-run]");
    return 2;
  }
  let schedule;
  try { schedule = loadSchedule(src, { env, only: f.only ? f.only.split(",").map((s) => s.trim()) : undefined }); } catch (e) { err(e.message); return 1; }
  if (sub === "schedule") { out(JSON.stringify(schedule, null, 1)); return 0; }
  if (sub === "plan" || f.dryRun) { out(callsText(schedule, { app, cursors })); return 0; }
  const call = given ?? mcpCaller(`http://127.0.0.1:${f.port ?? env.OPENSKYDIVE_PORT ?? 18790}`);
  const t0 = Date.now();
  try {
    const { phases, rows } = await runRebuild(rebuildCalls(schedule, { app, cursors }), call, err);
    const md = report({ schedule, phases, rows, app }) + `\nTotal: ${((Date.now() - t0) / 1000).toFixed(1)} s.\n`;
    if (f.report) { writeFileSync(f.report, md); out(`report written to ${f.report}`); } else out(md);
    return phases.every((p) => p.ok) && rows?.length && rows.every((r) => r.frames === 0) ? 0 : 1;
  } finally { await call.close?.(); }
}
