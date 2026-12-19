// The usage log (docs/usage-log.md): records of a signed-in device wait in a JSONL file in the state
// dir and go to POST /api/openskydive/usage in batches. Recording never blocks or throws into an
// action; signed out, or with the log turned off, nothing is recorded or kept, except install-path
// events made while signed out, which wait (text-free) in `pending` until a sign-in.
import { appendFileSync, readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { actionRecord, runRecord, eventRecord } from "./record.js";

export const MAX_QUEUE = 5000;
const TRIM_AT = MAX_QUEUE + 500; // trimmed back to MAX_QUEUE in one rewrite, not on every record
export const BATCH = 200;
export const MAX_PENDING = 500;
const SOON = 50;
const EVERY_MS = 60_000;
const FIRST_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 30 * 60_000;
const MAX_BODY = 256 * 1024;

export class UsageLog {
  // account: Account (token, store, api.base); device(): the upload's device object;
  // deps (tests): {fetch, now, everyMs}.
  // traces: TraceLog (local run traces, docs/run-traces.md); pending: the file of signed-out events.
  constructor({ account, file, device, log = () => {}, deps = {}, traces = null, pending = null }) {
    Object.assign(this, { account, file, device, log, traces, pending });
    this.fetch = deps.fetch ?? globalThis.fetch;
    this.now = deps.now ?? Date.now;
    this.everyMs = deps.everyMs ?? EVERY_MS;
    this.backoff = 0;
    this.retryAt = 0;
    this.sending = null;
    this.timer = null;
    this.count = null;
  }

  // Signed in and not turned off.
  get enabled() {
    const s = this.account.store.load();
    return !!s.token && s.usage_log !== false;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { this.flush().catch(() => {}); }, this.everyMs);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  action(fields) {
    if (fields?.client !== "agent") this.traces?.action(fields); // a run's own actions are in its trace
    this.add(() => actionRecord(fields));
  }

  // A built-in run: its id and trajectory come from the local trace of the same run.
  run(fields) {
    const t = this.traces?.trajectoryOf(fields.result);
    this.add(() => runRecord({ ...fields, ...(t && { id: t.id, trace: t.trace }) }));
  }

  // An install-path event (record.js eventRecord): queued when on, held when signed out, dropped when turned off.
  event(record) {
    this.traces?.lifecycle(record);
    if (this.enabled) return this.add(() => record);
    if (this.account.token || !this.pending) return;
    try {
      mkdirSync(dirname(this.pending), { recursive: true });
      const held = readLines(this.pending).slice(-(MAX_PENDING - 1));
      writeFileSync(this.pending, [...held, record].map((r) => JSON.stringify(r)).join("\n") + "\n", { mode: 0o600 });
    } catch (e) { this.log(`usage: event not held: ${e.message}`); }
  }

  // Just signed in: the held events join the queue, then the sign-in itself.
  signedIn() {
    const held = this.pending ? readLines(this.pending) : [];
    if (this.pending) rmSync(this.pending, { force: true });
    if (!this.enabled) return;
    for (const r of held) this.add(() => r);
    this.event(eventRecord({ name: "sign_in" }));
  }

  add(build) {
    try {
      if (!this.enabled) return;
      mkdirSync(dirname(this.file), { recursive: true });
      const before = this.size();
      appendFileSync(this.file, `${JSON.stringify(build())}\n`, { mode: 0o600 });
      this.count = before + 1;
      if (this.count > TRIM_AT) this.write(this.read().slice(-MAX_QUEUE));
      if (this.size() >= SOON) this.flush().catch(() => {});
    } catch (e) { this.log(`usage: record dropped: ${e.message}`); }
  }

  read() { return readLines(this.file); }

  // Records waiting; counted from the file once, then kept in memory so recording stays cheap.
  size() {
    this.count ??= existsSync(this.file) ? readFileSync(this.file, "utf8").split("\n").filter(Boolean).length : 0;
    return this.count;
  }

  write(records) {
    if (!records.length) return this.clear();
    writeFileSync(this.file, records.map((r) => JSON.stringify(r)).join("\n") + "\n", { mode: 0o600 });
    this.count = records.length;
  }

  clear() { rmSync(this.file, { force: true }); this.count = 0; }

  setEnabled(enabled) {
    this.account.store.update({ usage_log: !!enabled });
    if (!enabled) this.clear();
    return this.status();
  }

  status() { return { usage_log: this.enabled, usage_queued: this.enabled ? this.size() : 0 }; }

  // Send what is queued, one batch at a time; one flush at a time.
  flush() {
    if (!this.sending) this.sending = this.drain().finally(() => { this.sending = null; });
    return this.sending;
  }

  async drain() {
    let sent = 0;
    if (!this.account.token) { this.clear(); return { sent }; } // signed out: nothing is kept
    while (this.enabled && this.now() >= this.retryAt) {
      const queued = this.read();
      if (!queued.length) break;
      const batch = fit(queued.slice(0, BATCH), this.device());
      const r = await this.post(batch);
      if (r === "retry") {
        this.backoff = this.backoff ? Math.min(this.backoff * 2, MAX_BACKOFF_MS) : FIRST_BACKOFF_MS;
        this.retryAt = this.now() + this.backoff;
        break;
      }
      this.backoff = 0;
      if (r === "signed_out") { this.clear(); break; }
      // Sent or refused: either way this batch leaves the queue (records added meanwhile stay).
      const ids = new Set(batch.map((x) => x.id));
      this.write(this.read().filter((x) => !ids.has(x.id)));
      if (r === "sent") sent += batch.length;
    }
    return { sent };
  }

  async post(records) {
    const token = this.account.token;
    if (!token) return "signed_out";
    let res;
    try {
      res = await this.fetch(`${this.account.api.base}/api/openskydive/usage`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ device: this.device(), records }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      this.log(`usage: upload failed: ${e.message}`);
      return "retry";
    }
    if (res.ok) return "sent";
    if (res.status === 401) return "signed_out";
    if (res.status >= 500 || res.status === 429) return "retry";
    this.log(`usage: batch of ${records.length} refused (HTTP ${res.status})`);
    return "refused";
  }
}

function readLines(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

// The longest head of the batch whose body stays under the server's limit.
function fit(records, device) {
  let n = records.length;
  while (n > 1 && JSON.stringify({ device, records: records.slice(0, n) }).length > MAX_BODY) n = Math.floor(n / 2);
  return records.slice(0, n);
}
