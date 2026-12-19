// The desk: a host-wide lock for foreground actions, across every process that drives this Mac or PC.
// One Runtime's lanes (lanes.js) order the requests of every agent connected to that process; the
// desk orders what the lanes of different processes cannot see. Two processes that both draw with
// the real mouse, or one that brings an app to the front while another draws, would land strokes and
// keys in the wrong window. Who takes it (tools.js, Runtime `desk`):
// - the app service ("front"): each exclusive request (draw, bringing an app or Settings to the front);
// - a stand-alone Runtime ("all": `openskydive mcp` while the service is down): every request, so
//   such a process runs one request at a time host-wide and never overlaps the service's foreground.
// Same protocol as the live queue (live-queue.js): tickets <ms>-<pid>-<seq>.json order the waiters,
// holder.lock (link(2)) is the lock, and a dead process's ticket or lock is reaped by whoever sees it.
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { platform } from "./platform/index.js";
import { HOLDER, holderOf, listQueue, startOf, tryHold } from "./live-queue.js";

export const DESK_DIR = process.env.OPENSKYDIVE_DESK_DIR || join(platform.stateDir(), "desk");
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
let seq = 0;
let myStart = null;

// Waits until this request holds the desk; resolves {release, waitedMs, behind}: behind is the label
// of the holder it waited for, if any. A `signal` that aborts while waiting gives the turn up.
export async function holdDesk(label, { dir = DESK_DIR, pollMs = 100, signal = null } = {}) {
  mkdirSync(dir, { recursive: true });
  myStart ??= startOf(process.pid);
  const ticket = { pid: process.pid, start: myStart, label, cwd: process.cwd(), at: new Date().toISOString() };
  const name = `${String(Date.now()).padStart(13, "0")}-${process.pid}-${String(++seq).padStart(6, "0")}.json`;
  const path = join(dir, name);
  writeFileSync(`${path}.tmp`, JSON.stringify(ticket));
  renameSync(`${path}.tmp`, path);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    process.off("exit", release);
    if (holderOf(dir)?.ticket === name) try { unlinkSync(join(dir, HOLDER)); } catch { /* gone */ }
    try { unlinkSync(path); } catch { /* gone */ }
  };
  process.on("exit", release);
  const t0 = Date.now();
  let behind = null;
  try {
    for (;;) {
      if (signal?.aborted) throw new Error("cancelled while waiting for the desk: the client went away, so nothing ran");
      const q = listQueue(dir);
      const i = q.findIndex((t) => t.name === name);
      if (i < 0) throw new Error(`desk ticket ${path} vanished`);
      const h = holderOf(dir);
      if (i === 0 && !h && tryHold(dir, name, ticket)) break;
      const ahead = h && h.ticket !== name ? h : i > 0 ? q[0] : null;
      behind ??= ahead ? `${ahead.label} (pid ${ahead.pid})` : null;
      await sleep(pollMs);
    }
  } catch (e) { release(); throw e; }
  return { release, waitedMs: Date.now() - t0, behind };
}

// Who holds the desk and who waits, for `openskydive queue`.
export function deskStatus(dir = DESK_DIR) {
  const h = holderOf(dir);
  return { holder: h, waiting: listQueue(dir).filter((t) => t.name !== h?.ticket) };
}
