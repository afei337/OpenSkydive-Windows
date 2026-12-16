// Standby: the channel agent ends a task with reply {standby: true} and keeps waiting inside that
// call, so the user's next command-bar words reach it as the call's result. A follow-up then skips
// what a new prompt costs in the agent's session (prompt hooks, a cold turn: about 4 s per task in
// Claude Code) and starts its model turn within about 0.1 s.
// Unread pushes: a message pushed over the channel while the agent is mid-turn stays queued in its
// session until the agent's next tool result. Until then a call must not run (it was planned
// without the user's newer words), and standby must not wait (the queued words would sit behind it).
export const STANDBY_MS = Number(process.env.OPENSKYDIVE_STANDBY_MS) || 150000; // under the bridge fetch's 300 s header timeout

export const channelTag = (m) =>
  `<channel source="openskydive" run_id="${m.run_id}" kind="${m.type}"${m.thread_id ? ` thread_id="${m.thread_id}"` : ""}>\n${m.text}\n</channel>`;

export class Standby {
  constructor() {
    this.waiter = null; // resolve(msg | null) of the reply call that waits
    this.unread = null; // {type, run_id} pushed over the channel after the agent's last tool result
  }

  get waiting() { return !!this.waiter; }

  // A message for the agent: true when a waiting standby took it, false when it must be pushed.
  offer(msg) {
    const w = this.waiter;
    if (!w) return false;
    this.waiter = null;
    w(msg);
    return true;
  }

  pushed(msg) { this.unread = { type: msg.type, run_id: msg.run_id }; }

  // A tool result went back to the agent: its session delivers what was queued with it.
  returned() { this.unread = null; }

  // Words the agent may not have seen yet. A call for the very task that was pushed has seen it
  // (the push reached an idle session as its prompt); calls carry no run_id except reply, so
  // others count for the active run.
  unseen(args = {}, activeId) {
    const u = this.unread;
    if (!u) return null;
    if (u.type === "task" && String(args.run_id ?? activeId) === String(u.run_id)) return null;
    return u;
  }

  // Resolves with the next message, or null after ms or when signal aborts (the call's connection closed).
  wait(ms = STANDBY_MS, signal) {
    this.offer(null); // one waiter: an older one gives up
    return new Promise((ok) => {
      const done = (m) => { clearTimeout(t); signal?.removeEventListener("abort", gone); ok(m); };
      const gone = () => { if (this.waiter === done) this.waiter = null; done(null); };
      const t = setTimeout(gone, ms);
      t.unref?.();
      signal?.addEventListener("abort", gone, { once: true });
      this.waiter = done;
    });
  }
}
