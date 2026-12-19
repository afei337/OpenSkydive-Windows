// Host-wide FIFO queue for live tests: everything that drives real apps, the real mouse, the
// approvals list or the service on 18790 (test/e2e-*.js, bench/*, `openskydive restart`). Several
// agent tabs work in this checkout at once; without the queue their runs type into the same
// Calculator, move the same pointer and restart the service under each other. Unit tests
// (`npm test`) use fakes, temp dirs and port 0, so they never queue.
//
// Protocol (any implementation that follows it shares the queue):
// - A ticket <13-digit ms>-<pid>.json ({pid, start, label, cwd, at}) orders the waiters; `start` is
//   `LC_ALL=C ps -o lstart= -p <pid>`, trimmed (on Windows the process StartTime in UTC, ISO 8601). A ticket whose process died or whose pid was reused is
//   removed by whoever sees it, so a crash never blocks the queue.
// - Tickets only order. The run itself needs holder.lock ({...ticket, ticket: <name>}), created
//   exclusively with link(2) by the head ticket only. Two processes that stamp their tickets in one
//   moment may each briefly see themselves at the head; only one of them gets the lock.
// - A dead holder's lock is moved aside with rename(2), so two reapers never both remove it.
// - A child of the holder passes straight through: OPENSKYDIVE_QUEUE_HELD holds the ticket name and
//   TEST_QUEUE_HELD (shared with the host `test-queue` tool) holds <dir>/<ticket> paths separated by
//   ':' (';' on Windows, where paths contain ':').
import { linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";
import { platform } from "./platform/index.js";

export const QUEUE_DIR = process.env.OPENSKYDIVE_QUEUE_DIR || join(platform.stateDir(), "live-queue");
export const HELD_ENV = "OPENSKYDIVE_QUEUE_HELD";
export const SHARED_HELD_ENV = "TEST_QUEUE_HELD";
export const HOLDER = "holder.lock";
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const short = (s) => { const one = String(s ?? "").split(/\s+/).filter(Boolean).join(" "); return one.length <= 100 ? one : `${one.slice(0, 99)}…`; };
const readJson = (path) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };

// The process start time guards against pid reuse: a ticket is live only while the same process runs.
export function startOf(pid) { return platform.processStart(pid); }
const SEP = platform.heldSeparator;

function alive(t) {
  try { process.kill(t.pid, 0); } catch (e) { if (e.code !== "EPERM") return false; }
  return startOf(t.pid) === t.start;
}

// Live tickets in queue order; dead ones are removed on the way.
export function listQueue(dir = QUEUE_DIR) {
  let names;
  try { names = readdirSync(dir).filter((n) => n.endsWith(".json")).sort(); } catch { return []; }
  const out = [];
  for (const name of names) {
    const t = readJson(join(dir, name));
    if (!t) continue;
    if (alive(t)) out.push({ ...t, name });
    else try { unlinkSync(join(dir, name)); } catch { /* another waiter removed it */ }
  }
  return out;
}

// The live holder, or null; a dead holder's lock is reaped on the way.
export function holderOf(dir = QUEUE_DIR) {
  const h = readJson(join(dir, HOLDER));
  if (!h || alive(h)) return h;
  const aside = join(dir, `.reap-${process.pid}-${Date.now()}`);
  try { renameSync(join(dir, HOLDER), aside); } catch { return null; }
  const got = readJson(aside);
  // Between the read and the rename a new holder may have taken the lock: put that one back.
  if (got && (got.pid !== h.pid || got.start !== h.start)) try { linkSync(aside, join(dir, HOLDER)); } catch { /* taken again */ }
  try { unlinkSync(aside); } catch { /* gone */ }
  return null;
}

export function tryHold(dir, name, ticket) {
  const tmp = join(dir, `.hold-${name}`);
  writeFileSync(tmp, JSON.stringify({ ...ticket, ticket: name }));
  try { linkSync(tmp, join(dir, HOLDER)); return true; } catch (e) { if (e.code !== "EEXIST") throw e; return false; } finally { try { unlinkSync(tmp); } catch { /* gone */ } }
}

const heldEntry = (dir, name) => `${realpathSync(dir)}/${name}`;
function heldByAncestor(dir) {
  const h = holderOf(dir);
  if (!h) return false;
  if (process.env[HELD_ENV] === h.ticket) return true;
  try { return (process.env[SHARED_HELD_ENV] ?? "").split(SEP).includes(heldEntry(dir, h.ticket)); } catch { return false; }
}

// Waits until this process holds the queue; resolves a release function. Releases on exit, and
// unless `signals` is false on SIGINT/SIGTERM/SIGHUP (then re-raises the signal).
export async function enterLiveQueue(label, { dir = QUEUE_DIR, pollMs = 500, log = (m) => console.error(m), signals = true } = {}) {
  if (heldByAncestor(dir)) return () => {};
  mkdirSync(dir, { recursive: true });
  const ticket = { pid: process.pid, start: startOf(process.pid), label, cwd: process.cwd(), at: new Date().toISOString() };
  const name = `${String(Date.now()).padStart(13, "0")}-${process.pid}.json`;
  const path = join(dir, name);
  writeFileSync(`${path}.tmp`, JSON.stringify(ticket));
  renameSync(`${path}.tmp`, path);
  const shared = process.env[SHARED_HELD_ENV];
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (readJson(join(dir, HOLDER))?.ticket === name) try { unlinkSync(join(dir, HOLDER)); } catch { /* gone */ }
    try { unlinkSync(path); } catch { /* already gone */ }
    if (process.env[HELD_ENV] === name) delete process.env[HELD_ENV];
    if (shared === undefined) delete process.env[SHARED_HELD_ENV]; else process.env[SHARED_HELD_ENV] = shared;
    process.off("exit", release);
    for (const sig of SIGNALS) process.off(sig, onSignal);
  };
  const onSignal = (sig) => { release(); process.kill(process.pid, sig); };
  process.on("exit", release);
  if (signals) for (const sig of SIGNALS) process.once(sig, onSignal);
  const t0 = Date.now();
  let shown = null;
  for (;;) {
    const q = listQueue(dir);
    const i = q.findIndex((t) => t.name === name);
    if (i < 0) { release(); throw new Error(`live queue ticket ${path} vanished`); }
    const h = holderOf(dir);
    if (i === 0 && !h && tryHold(dir, name, ticket)) break;
    const ahead = h && h.ticket !== name ? h : q[0];
    if (shown !== (ahead.ticket ?? ahead.name)) {
      shown = ahead.ticket ?? ahead.name;
      log(`openskydive queue: waiting behind "${short(ahead.label)}" (pid ${ahead.pid}, since ${ahead.at}); position ${i + 1} of ${q.length}`);
    }
    await sleep(pollMs);
  }
  if (shown) log(`openskydive queue: running "${short(label)}" after ${Math.round((Date.now() - t0) / 1000)} s`);
  process.env[HELD_ENV] = name;
  process.env[SHARED_HELD_ENV] = [shared, heldEntry(dir, name)].filter(Boolean).join(SEP);
  return release;
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

// `openskydive queue`: with no command, print the queue; with one, run it holding the queue (for a
// sequence the scripts do not queue themselves, such as `openskydive queue -- sh -c "a && b"`).
// `--app <app>` (repeatable; a bundle id or .app on macOS, an image name, .exe path or AUMID on
// Windows, keyed as `openskydive trust` keys it) approves that app for the run and starts it in the
// background once the queue is held (macOS `open -g`; on Windows the helper starts it, without
// activating it, on the run's first observe or act), and revokes the approvals this run added when
// the command exits, so a live run outside test/e2e-*.js needs no hand `trust allow` or revoke trap.
export async function queueCommand(args, { dir = QUEUE_DIR, approvals, launch, os = platform } = {}) {
  const apps = [];
  let rest = args;
  while (rest[0] === "--app" && rest[1]) {
    try { apps.push(os.appId(rest[1])); } catch (e) { console.error(`openskydive queue: ${e.message}`); return 2; }
    rest = rest.slice(2);
  }
  const cmd = rest[0] === "--" ? rest.slice(1) : rest;
  if (!cmd.length) {
    if (apps.length) { console.error("openskydive queue: --app needs a command after --"); return 2; }
    const h = holderOf(dir);
    const q = listQueue(dir).filter((t) => t.name !== h?.ticket);
    if (!h && !q.length) console.log("live queue: empty");
    [...(h ? [h] : []), ...q].forEach((t, i) => console.log(`${t === h ? "running" : `waiting ${h ? i : i + 1}`}  pid ${t.pid}  since ${t.at}  ${short(t.label)}  (${t.cwd})`));
    return 0;
  }
  const { spawn, execFileSync } = await import("node:child_process");
  // The wrapper outlives its child: signals go to the child, and the ticket goes when the child exits.
  const release = await enterLiveQueue(cmd.join(" "), { dir, signals: false });
  const unapprove = apps.length ? await approveApps(apps, approvals, launch ?? os.startInBackground ?? ((id) => execFileSync("open", ["-g", "-b", id]))) : null;
  if (unapprove?.refused) { unapprove(); release(); return 2; }
  const child = spawn(cmd[0], cmd.slice(1), { stdio: "inherit" });
  const forward = (sig) => child.kill(sig);
  for (const sig of SIGNALS) process.on(sig, forward);
  const code = await new Promise((ok) => {
    child.on("error", (e) => { console.error(`openskydive queue: ${e.message}`); ok(127); });
    child.on("exit", (c, sig) => ok(c ?? 128 + (constants.signals[sig] ?? 0)));
  });
  unapprove?.();
  release();
  return code;
}

// Approve and start the apps of `--app`; returns the cleanup that revokes what this run added.
async function approveApps(apps, path, launch) {
  const { approve, listApproved, revoke } = await import("./executor/approvals.js");
  const before = new Set(listApproved(path));
  const added = [];
  const cleanup = () => { for (const id of added.splice(0)) try { revoke(id, path); } catch { /* best effort */ } };
  for (const id of apps) {
    if (before.has(id)) continue;
    if (!approve(id, path)) { console.error(`openskydive queue: ${id} is high-risk and is never approved`); cleanup.refused = true; return cleanup; }
    added.push(id);
  }
  const started = apps.map((id) => launch(id)).every((r) => r !== false);
  console.log(`openskydive queue: apps ${apps.join(", ")} approved and ${started ? "started" : "left for the helper to start in the background"}${added.length ? `; ${added.join(", ")} revoked on exit` : ""}`);
  return cleanup;
}
