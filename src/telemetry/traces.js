// Local run traces (docs/run-traces.md): every run's events as JSONL on this machine, an index of
// finished runs, and each built-in run's text-free trajectory for the usage log. Writing never
// throws into a run; traces never leave the machine from here.
import { appendFileSync, mkdirSync, readdirSync, rmSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

export const KEEP_DAYS = 30;
export const MAX_BYTES = 200 * 1024 * 1024;
const MAX_INSTRUCTION = 200;
const MAX_OPEN = 100; // the newest runs, finished or not, whose later events still find their file

const pad = (n) => String(n).padStart(2, "0");
export const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const clock = (d) => `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

export class TraceLog {
  // dir: the traces folder; lookup(run_id): {instruction, provider, model, thread_id, kind} of a known run;
  // info: {app_version, executor}; deps (tests): {now}.
  constructor({ dir, lookup = () => null, info = {}, log = () => {}, deps = {} }) {
    Object.assign(this, { dir, lookup, info, log });
    this.now = deps.now ?? (() => new Date());
    this.open = new Map(); // run_id -> {file, start, text, turn, steps, apps}
    this.done = new WeakMap(); // AgentRun.result -> {id, trace}
  }

  write(rel, obj) {
    try {
      const path = join(this.dir, rel);
      mkdirSync(join(path, ".."), { recursive: true });
      appendFileSync(path, `${JSON.stringify(obj)}\n`, { mode: 0o600 });
    } catch (e) { this.log(`traces: not written: ${e.message}`); }
  }

  // One event of RunManager.publish. MCP step events (no run_id) are left to action().
  event(ev) {
    try {
      if (!ev?.run_id) return;
      const r = this.run(ev.run_id);
      const at = new Date(ev.t ?? Date.now()).toISOString();
      if (ev.type === "text") { r.text += ev.delta ?? ""; return; }
      if (ev.type === "turn") {
        this.flushText(r, at);
        r.steps.push({ t: "turn", n: ev.n, model_ms: ev.ms, first_token_ms: ev.first_token_ms, calls: ev.tool_calls?.length ?? 0 });
        r.turn = ev.n + 1;
      }
      if (ev.type === "tool") this.tool(r, ev);
      const { seq, run_id, t, delta, ...rest } = ev;
      this.put(r, { ...rest, at });
      if (ev.type === "final") this.finish(ev.run_id, r, ev, at);
    } catch (e) { this.log(`traces: event dropped: ${e.message}`); }
  }

  run(id) {
    let r = this.open.get(id);
    if (r) return r;
    const d = this.now();
    r = { file: join(dayOf(d), `${clock(d)}-${id}.jsonl`), start: d, text: "", turn: 1, steps: [], apps: [], pending: new Map(), k: {}, held: [] };
    this.open.set(id, r);
    if (this.open.size > MAX_OPEN) this.open.delete(this.open.keys().next().value);
    // A run's first event comes before RunManager has listed it: the header waits one tick for it.
    const head = () => {
      if (!r.held) return;
      r.k = this.lookup(id) ?? {};
      const k = r.k;
      this.write(r.file, { type: "run_start", at: d.toISOString(), run_id: id, thread_id: k.thread_id ?? null, kind: k.kind ?? "agent",
        instruction: k.instruction ?? null, provider: k.provider ?? null, model: k.model ?? null, ...this.info });
      const held = r.held;
      r.held = null;
      for (const x of held) this.write(r.file, x);
    };
    r.head = head;
    setImmediate(head);
    return r;
  }

  put(r, obj) { if (r.held) r.held.push(obj); else this.write(r.file, obj); }

  // Tool calls of one turn may overlap: a started call waits under its name until it ends.
  tool(r, ev) {
    if (ev.state === "started") {
      const q = r.pending.get(ev.name) ?? [];
      q.push(ev.args?.app ?? null);
      r.pending.set(ev.name, q);
      return;
    }
    const app = r.pending.get(ev.name)?.shift() ?? null;
    if (app && !r.apps.includes(app)) r.apps.push(app);
    r.steps.push({ t: "tool", n: r.turn, tool: ev.name, app, ok: ev.state === "done", error: ev.note ?? "", ms: ev.ms });
  }

  flushText(r, at) {
    if (r.text) this.put(r, { type: "text", at, turn: r.turn, text: r.text });
    r.text = "";
  }

  finish(id, r, ev, at) {
    this.flushText(r, at);
    r.head(); // a run that ended within its first tick
    // Kept open: the status event after final belongs to the same file (evicted past MAX_OPEN).
    const run = this.lookup(id);
    if (run?.result) this.done.set(run.result, { id, trace: r.steps });
    const outcome = run?.result?.state ?? (ev.ok ? "done" : "error");
    this.write("index.jsonl", { run_id: id, at: r.start.toISOString(), ms: ev.ms ?? null, kind: r.k.kind ?? "agent", provider: r.k.provider ?? null,
      instruction: (r.k.instruction ?? "").slice(0, MAX_INSTRUCTION), outcome, turns: ev.turns ?? null, tool_calls: ev.tool_calls ?? null,
      apps: r.apps, file: r.file });
  }

  // The finished run's id and raw trajectory, by its result object (UsageLog.run gets only the result).
  trajectoryOf(result) { return result ? this.done.get(result) ?? null : null; }

  // One action an MCP client sent (the raw fields UsageLog.action gets).
  action(f) {
    const d = new Date(f.at ?? Date.now());
    this.write(join(dayOf(d), "mcp.jsonl"), { type: "action", at: d.toISOString(), client: f.client ?? null, tool: f.tool, app: f.app ?? null,
      steps: f.steps ?? null, ok: !!f.ok, failed: f.failed ?? null, error: f.error ?? null, ms: f.ms ?? null });
  }

  lifecycle(record) { this.write(join(dayOf(new Date(record.at)), "lifecycle.jsonl"), record); }

  // Day folders past KEEP_DAYS go, then the oldest while the folder is over MAX_BYTES.
  prune() {
    try {
      if (!existsSync(this.dir)) return;
      const cut = dayOf(new Date(this.now().getTime() - KEEP_DAYS * 86400_000));
      const days = readdirSync(this.dir).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort();
      for (const n of days.filter((n) => n < cut)) rmSync(join(this.dir, n), { recursive: true, force: true });
      const left = days.filter((n) => n >= cut).map((n) => ({ n, bytes: folderBytes(join(this.dir, n)) }));
      let total = left.reduce((s, x) => s + x.bytes, 0);
      while (total > MAX_BYTES && left.length > 1) { const x = left.shift(); rmSync(join(this.dir, x.n), { recursive: true, force: true }); total -= x.bytes; }
    } catch (e) { this.log(`traces: prune failed: ${e.message}`); }
  }
}

function folderBytes(dir) {
  let n = 0;
  for (const f of readdirSync(dir)) { try { n += statSync(join(dir, f)).size; } catch { /* gone */ } }
  return n;
}
