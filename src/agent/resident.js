// Resident mode: once the deciding agent has made an edit with a {shift} step (move the BGM clip
// 10 s later), the same edit with a new amount ("再往后 5 秒", "向前10秒") runs here at once,
// with no model turn: the service replays that step with the new amount (followup.js parses the
// words). The decider's turn, its prompt hooks and its observe are what made a follow-up take
// 10-15 s; the move itself takes about 1 s.
// It only takes words when it is sure: the thread is the one the edit was made on and is not idle,
// no run is in progress (a delegated run's calls are attributed to the active run), the edit is
// recent, and the words are nothing but a direction and an amount (plus words the first task used).
// Anything else goes to the decider. The run is logged on the thread like a delegated run, and
// thread.localNotes tells the decider, with its next task, what was done without it.
import { randomUUID } from "node:crypto";
import { logCall } from "./carry.js";
import { withContext } from "./thread.js";
import { parseFollowup } from "./followup.js";

export const RESIDENT_MS = 15 * 60 * 1000;
export const CLIENT = "resident";

const lastUserWords = (t) => {
  for (let i = t.log.length - 1; i >= 0; i--) {
    const m = t.log[i];
    if (m.role === "user" && typeof m.content === "string") return m.content.split("\n").filter((l) => !l.startsWith("[Pointer")).join(" ");
  }
  return "";
};

export class Resident {
  constructor(rt, runs, { enabled = () => rt.cfg?.agent?.resident !== false } = {}) {
    this.rt = rt;
    this.runs = runs;
    this.enabled = enabled;
    this.edit = null; // {app, step, thread, words, sign} of the last shift a run made
  }

  // The rt.lastShift the deciding agent (or this class) made, bound to the thread it was made on.
  // Called before each start: the shift belongs to the thread that was current when it ran.
  bind() {
    const s = this.rt.lastShift;
    const t = this.runs.threads.current;
    if (!s || !t || s === this.edit?.source) return;
    const by = Number(s.step.shift?.by);
    // A resident replay keeps the words of the task that set the edit up ("BGM" stays allowed).
    const words = s.client === CLIENT && this.edit ? this.edit.words : lastUserWords(t);
    this.edit = { source: s, app: s.app, step: s.step, thread: t.id, words, sign: Math.sign(by) || 0, at: s.at };
  }

  // The fast run for these words, or null when they go to the agent as usual.
  tryStart(instruction, { context, thread = "continue", provider } = {}) {
    if (!this.enabled() || provider || thread === "new") return null;
    this.bind();
    const e = this.edit;
    const t = this.runs.threads.current;
    const a = this.runs.active;
    if (!e || !t || t.id !== e.thread || (thread === "continue" && t.idle())) return null;
    if (Date.now() - e.at > RESIDENT_MS || (a && !a.result)) return null;
    const f = parseFollowup(instruction, { previous: e.words, lastSign: e.sign });
    if (!f) return null;
    const fps = e.step.shift.fps ?? 30;
    const by = f.unit === "frames" && (e.step.shift.unit ?? "s") === "s" ? f.by / fps : f.by;
    const run = new ResidentRun({ id: randomUUID(), instruction, context, thread: t, rt: this.rt, emit: (ev) => this.runs.publish(ev), edit: e, by });
    run.closed = run.start().then(() => { try { t.save(t); } catch { /* best effort */ } run.release(); });
    this.runs.runs.set(run.id, run);
    this.runs.active = run;
    this.rt.log?.(`resident ${run.id} ${e.app} by ${by} from "${instruction.slice(0, 40)}"`);
    return run;
  }
}

export class ResidentRun {
  constructor({ id, instruction, context, thread, rt, emit, edit, by }) {
    Object.assign(this, { id, instruction, context, thread, threadId: thread.id, rt, edit, by, provider: undefined });
    this.emit = (ev) => emit({ ...ev, run_id: id, t: Date.now() });
    this.said = [instruction];
    this.ctl = new AbortController();
    this.result = null;
  }

  status(state, message) { this.emit({ type: "status", state, ...(message && { message }) }); }

  async start() {
    const t = this.thread;
    const t0 = Date.now();
    t.busy = true;
    t.lastActive = Date.now();
    t.push({ role: "user", content: withContext(this.instruction, this.context) }, { kind: "instruction", run: this.id });
    const shift = { ...this.edit.step.shift, by: this.by };
    const step = { ...this.edit.step, shift };
    const args = { app: this.edit.app, steps: [step], state: "none" };
    this.status("acting", "act");
    this.emit({ type: "tool", name: "act", args, state: "started" });
    const result = await this.rt.call("act", args, CLIENT, { signal: this.ctl.signal, onStep: (s) => this.emit({ type: "step", ...s, agent: "OpenSkydive", agent_id: CLIENT }) });
    const text = result.content?.find((c) => c.type === "text")?.text ?? "";
    let r = {};
    try { r = JSON.parse(text); } catch { /* error text */ }
    const ok = !result.isError && r.ok;
    const note = ok ? r.events?.[0]?.note ?? "moved" : r.failed?.error ?? text;
    this.emit({ type: "tool", name: "act", state: ok ? "done" : "failed", ms: Date.now() - t0, note: note.slice(0, 300) });
    logCall(t, this.id, "act", args, result);
    const answer = ok ? `${this.by > 0 ? "+" : ""}${+this.by.toFixed(2)} s: ${note}` : `Could not move it: ${note}`;
    (t.localNotes ??= []).push(`${this.instruction} -> handled by OpenSkydive without you (resident follow-up): ${answer}`);
    return this.finish(ok, answer, Date.now() - t0);
  }

  finish(ok, answer, ms, state = ok ? "done" : "error") {
    if (this.result) return this.result;
    const t = this.thread;
    if (t) {
      t.push({ role: "assistant", content: answer }, { kind: "answer", run: this.id });
      t.busy = false;
      t.lastActive = Date.now();
    }
    this.result = { ok, text: answer, state, turns: 0, tool_calls: 1, ms };
    this.emit({ type: "final", ok, text: answer, turns: 0, tool_calls: 1, ms, thread_id: this.threadId, resident: true });
    this.status(state);
    return this.result;
  }

  // A correction stops the move between drags; the words then start a normal run (RunManager.steer
  // on a finished run).
  steer() { this.ctl.abort(new Error("steered by the user")); }
  stop() { this.ctl.abort(new Error("stopped by the user")); }
  release() { this.thread = null; }
}
