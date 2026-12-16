// Delegated runs: the command bar's words go to the big model of an MCP agent (Claude Code over a
// channel, src/channel/bridge.js) instead of the built-in planner. That agent makes every
// decision; this service only executes its observe/act/open_app calls (local vision grounding,
// local waits) and reports them to the HUD as the same status/tool/step/text/final events.
// A channel message reaches a busy agent only on its next turn, so steer and stop act here:
//   steer  aborts the act in flight and returns the user's words as its tool result; a call that
//          starts while words are unread is not run and returns them instead; words nobody picked
//          up in STEER_PUSH_MS are pushed over the channel
//   stop   aborts the act in flight and ends the run; later calls for it are refused
// Like a built-in run, a delegated run works on a thread (thread.js): its instruction, steers, tool
// calls with their results and its answer join the thread log (carry.js), and the task sent to the
// agent carries the thread's memory when the agent may not have it (channel.js taskFor).
import { withContext } from "./thread.js";
import { logCall } from "./carry.js";
import { openApp, openSettings, wantsDraw } from "./tools.js";
import { agentName, resolveStep } from "../step.js";

export const CLIENT = "claude-code-channel"; // log name of calls that come through the bridge
const STEER_PUSH_MS = 4000;
const IDLE_MS = 180000; // no tool call and no reply for this long: the agent has dropped the task
const STOPPED = "(Stopped by the user before finishing.)";
const text = (t, isError = false) => ({ content: [{ type: "text", text: t }], ...(isError && { isError: true }) });

export class DelegateRun {
  constructor({ id, instruction, context, hub, rt, emit, thread = null }) {
    Object.assign(this, { id, instruction, context, hub, rt, thread, threadId: thread?.id ?? null, provider: undefined });
    this.emit = (e) => emit({ ...e, run_id: id, t: Date.now() });
    this.said = [instruction];
    this.inbox = [];
    this.latest = new Map(); // app -> newest AX text, for naming element targets in step events
    this.stats = { turns: 0, tool_calls: 0, model_ms: 0, started: Date.now() };
    this.settled = new Promise((ok) => (this.settle = ok));
  }

  status(state, message) { this.emit({ type: "status", state, ...(message && { message }) }); }

  start(after) {
    const go = async () => {
      if (after) await after.catch(() => {});
      if (this.result) return;
      const fresh = this.joinThread();
      if (!this.hub.attached()) await this.hub.waitAttach();
      if (this.result) return;
      this.status("planning", this.hub.label());
      if (!this.hub.sendTask(this, fresh)) {
        return this.finish(false, "No MCP agent is attached to the command bar. Start one with `openskydive claude`.", "error");
      }
      this.arm();
    };
    return go().then(() => this.settled, (e) => this.finish(false, `Error: ${e.message}`, "error"));
  }

  // Take the thread (the previous run on it has settled) and log the instruction. Returns whether
  // the thread had no history before this run.
  joinThread() {
    const t = this.thread;
    if (!t) return false;
    t.busy = true;
    t.lastActive = Date.now();
    t.activate();
    const fresh = !t.log.length && !t.observations && !t.currentTask;
    this.runStart = t.log.length;
    t.push({ role: "user", content: withContext(this.instruction, this.context) }, { kind: "instruction", run: this.id });
    return fresh;
  }

  // Watchdog: an agent that neither calls a tool nor replies has dropped the task.
  arm() {
    clearTimeout(this.idle);
    if (!this.result) this.idle = setTimeout(() => this.finish(false, "The MCP agent stopped answering.", "error"), IDLE_MS).unref();
  }

  steer(t, context) {
    if (this.result) return;
    this.said.push(t);
    this.inbox.push(withContext(t, context));
    this.thread?.push({ role: "user", content: withContext(t, context) }, { kind: "steer", run: this.id });
    this.status("planning", "steered");
    if (this.ctl) return this.ctl.abort(new Error("steered by the user"));
    clearTimeout(this.push);
    this.push = setTimeout(() => {
      if (this.result || !this.inbox.length) return;
      if (this.ctl) return this.ctl.abort(new Error("steered by the user"));
      this.hub.send({ type: "steer", run_id: this.id, text: this.takeInbox() });
    }, STEER_PUSH_MS).unref();
  }

  stop() {
    if (this.result) return;
    this.stopped = true;
    this.ctl?.abort(new Error("stopped by the user"));
    this.finish(false, "Stopped.", "stopped");
  }

  takeInbox() { return this.inbox.splice(0).join("\n"); }

  // The user's newer words, appended to a tool result so the agent sees them this turn.
  withInbox(result) {
    if (!this.inbox.length) return result;
    const note = `\n\nThe user said while you were working (follow this; it may change the task):\n${this.takeInbox()}`;
    const content = [...(result.content ?? [])];
    const i = content.findIndex((c) => c.type === "text");
    if (i >= 0) content[i] = { ...content[i], text: content[i].text + note };
    else content.unshift({ type: "text", text: note.trim() });
    return { ...result, content };
  }

  finish(ok, answer, state = ok ? "done" : "error", message) {
    if (this.result) return this.result;
    clearTimeout(this.idle);
    clearTimeout(this.push);
    const ms = Date.now() - this.stats.started;
    const t = this.thread;
    if (t && this.runStart !== undefined) {
      t.push({ role: "assistant", content: state === "stopped" ? STOPPED : answer }, { kind: "answer", run: this.id });
      t.busy = false;
      t.lastActive = Date.now();
    }
    this.result = { ok, text: answer, state, ...this.stats, ms };
    this.emit({ type: "final", ok, text: answer, turns: this.stats.turns, tool_calls: this.stats.tool_calls, ms, thread_id: t?.id ?? null });
    this.status(state, message);
    this.settle(this.result);
    return this.result;
  }

  release() { this.latest.clear(); this.inbox = []; this.thread = null; }

  // One tool call from the agent for this run. A call that is answered while the run is open
  // enters the thread log (before the user's newer words are appended to its result).
  async call(name, args = {}) {
    if (this.stopped) return text("The user stopped this task. Do not continue it and do not call more tools for it.", true);
    this.arm();
    if (name === "reply") return this.reply(String(args.text ?? ""));
    const result = await this.execute(name, args);
    if (this.thread && !this.result) logCall(this.thread, this.id, name, args, result);
    return this.stopped ? text("The user stopped this task. Do not continue it.", true) : this.withInbox(result);
  }

  async execute(name, args) {
    if (this.inbox.length) return text(`not run: the user spoke before this ${name} started.`, true);
    // draw takes the real mouse and the front app: only for a task where the user asked for a picture.
    if (name === "act" && Array.isArray(args.steps) && args.steps.some((s) => s && "draw" in s) && !wantsDraw(this.said.map((content) => ({ role: "user", content })))) {
      return text("not run: draw moves the user's mouse and front app; use it only when the user asks for a drawing.", true);
    }
    this.stats.tool_calls++;
    this.emit({ type: "tool", name, args, state: "started" });
    this.status("acting", name);
    const t0 = Date.now();
    this.ctl = new AbortController();
    const signal = this.ctl.signal;
    let result;
    try {
      result = name === "open_app" ? await this.open(args) : name === "open_settings" ? await this.settings() : await this.rt.call(name, args, CLIENT, { signal, onStep: (s) => this.onStep(s) });
    } catch (e) {
      result = text(`error: ${e.message}`, true);
    } finally { this.ctl = null; }
    if (signal.aborted) result = text(`interrupted: ${signal.reason?.message ?? "aborted"} before the step finished.`, true);
    const note = result.content?.find((c) => c.type === "text")?.text ?? "";
    this.remember(name, args, note);
    this.emit({ type: "tool", name, state: result.isError ? "failed" : "done", ms: Date.now() - t0, note: note.slice(0, 300) });
    if (!this.result) this.status("planning");
    return result;
  }

  // The answer for the command bar. Words the user added since the agent last looked keep the run
  // open: they go back as the result and the agent replies again when it has handled them.
  reply(answer) {
    if (this.result) return text("This task already ended; the reply was not shown.", true);
    if (this.inbox.length) {
      if (answer) this.emit({ type: "text", delta: answer });
      if (answer) this.thread?.push({ role: "assistant", content: answer }, { kind: "note", run: this.id });
      return this.withInbox(text("Not shown as final yet."));
    }
    this.finish(true, answer || "Done.");
    return text("Shown to the user.");
  }

  async open({ app, front = false }) {
    if (!app) return text("error: app is required", true);
    await openApp(String(app), { front: !!front });
    return text(front ? `ok: ${app} is now the front app` : `ok: ${app} is running in the background`);
  }

  async settings() {
    await openSettings();
    return text("ok: OpenSkydive Settings is open in front of the user");
  }

  remember(name, args, note) {
    if (!args.app) return;
    if (name === "observe" && !note.startsWith("openskydive")) this.latest.set(args.app, note);
    if (name === "act") {
      try { const s = JSON.parse(note).state; if (s) this.latest.set(args.app, s); } catch { /* error text */ }
    }
  }

  // Step event in global screen points, with the attached channel agent's name.
  async onStep(step) {
    const ev = await resolveStep(this.rt.engine.x, this.latest.get(step.app), step);
    const raw = this.hub.label();
    this.emit({ ...ev, agent: agentName(raw), agent_id: `channel:${raw}` });
  }
}
