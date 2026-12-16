// One agent run: plan with a streaming brain, execute each tool call as soon as it is complete,
// feed results back, repeat until the model answers without a tool call. Interrupts:
//   steer(text)  aborts the model stream and the running step, then replans with the new message
//   stop()       aborts and ends the run
// A run works on a thread (thread.js): its messages join the thread's append-only log, and each
// request is a projection of that log (projection.js). Every action goes through Runtime.run,
// so runs and MCP clients share its per-app lanes (lanes.js): the tool calls of one turn on
// different apps run at the same time, those on one app in order, and the turn ends with one
// reset per app it touched.
import { SYSTEM_PROMPT, toPlan, openApp, openSettings, toolsFor, wantsFront, wantsSettings } from "./tools.js";
import { resolveStep } from "../step.js";
import { DEFAULT_CONTEXT_TOKENS } from "../config.js";
import { RealtimeBrain } from "./realtime.js";
import { Thread, withContext } from "./thread.js";
import { limitsFor } from "./projection.js";
import { record } from "./record.js";
import { Budget, wrapUp } from "./budget.js";
import { observeApp } from "../screentext.js";
import { laneOf } from "../tools.js";

const KEEP = { reset: false };
const STOPPED = "(Stopped by the user before finishing.)";

export class AgentRun {
  // canDraw: the planner may get the draw tool; drawing: the thread was already about a picture.
  constructor({ id, instruction, brain, rt, emit, maxTurns = 12, system = SYSTEM_PROMPT, thread, limits, context, canDraw = false, drawing = false, agent = "OpenSkydive" }) {
    Object.assign(this, { id, instruction, brain, rt, maxTurns, system, context, canDraw, drawing, agent });
    this.thread = thread ?? new Thread();
    this.threadId = this.thread.id;
    this.limits = limits ?? limitsFor(DEFAULT_CONTEXT_TOKENS);
    // A realtime session is stateful and indexes what it was sent: it gets the raw messages of
    // this run (append-only), with the thread's observations in its system prompt.
    this.stateful = brain instanceof RealtimeBrain;
    this.emit = (e) => emit({ ...e, run_id: id, t: Date.now() });
    this.said = [instruction]; // the user's own words in this run (no context lines)
    this.inbox = [];
    this.stopped = false;
    this.ctl = null;
    this.seen = new Map(); // app -> last AX state shown to the model
    this.latest = new Map(); // app -> newest AX state read, for naming element targets
    this.stats = { turns: 0, tool_calls: 0, model_ms: 0, started: Date.now() };
  }

  // Start once `after` (the previous run on this thread) has settled: the log is touched by one
  // run at a time.
  start(after) {
    this.done = (async () => { if (after) await after.catch(() => {}); return this.loop(); })()
      .catch((e) => this.finish(false, `Error: ${e.message}`, "error", e.message));
    return this.done;
  }

  steer(text, context) {
    this.said.push(text);
    this.inbox.push(withContext(text, context));
    this.emit({ type: "status", state: "planning", message: "steered" });
    this.ctl?.abort(new Error("steered"));
  }

  stop() {
    this.stopped = true;
    this.ctl?.abort(new Error("stopped"));
  }

  status(state, message) { this.emit({ type: "status", state, ...(message && { message }) }); }

  finish(ok, text, state = ok ? "done" : "error", message) {
    if (this.result) return this.result;
    this.brain.close?.(); // a realtime brain holds a session per run
    const t = this.thread;
    if (this.runStart !== undefined) t.push({ role: "assistant", content: state === "stopped" ? STOPPED : text }, { kind: "answer", run: this.id });
    t.busy = false;
    t.lastActive = Date.now();
    const ms = Date.now() - this.stats.started;
    this.result = { ok, text, state, ...this.stats, ms };
    this.emit({ type: "final", ok, text, turns: this.stats.turns, tool_calls: this.stats.tool_calls, ms, thread_id: t.id });
    this.status(state, message);
    return this.result;
  }

  // Drop what a finished run no longer needs; its messages live on in the thread.
  release() {
    this.seen.clear();
    this.latest.clear();
    this.inbox = [];
    this.thread = null;
  }

  // The request for this turn.
  view() {
    const t = this.thread;
    if (this.stateful) return [{ role: "system", content: this.system + t.memoryBlock() }, ...t.log.slice(this.runStart)];
    t.prune(this.system, this.limits);
    return t.project(this.system);
  }

  async loop() {
    const t = this.thread;
    t.busy = true;
    t.lastActive = Date.now();
    t.activate();
    this.runStart = t.log.length;
    t.push({ role: "user", content: withContext(this.instruction, this.context) }, { kind: "instruction", run: this.id });
    this.status("planning");
    const budget = new Budget(this.maxTurns);
    for (let turn = 1; ; turn++) {
      if (this.stopped) return this.finish(false, "Stopped.", "stopped");
      if (this.inbox.length) budget.reset();
      while (this.inbox.length) t.push({ role: "user", content: this.inbox.shift() }, { kind: "steer", run: this.id });
      if (budget.stalled() || !budget.take()) {
        const end = await this.pause(budget);
        if (end) return end;
        continue; // steered while wrapping up: the steer starts a fresh budget
      }
      this.ctl = new AbortController();
      const signal = this.ctl.signal;
      if (turn > 1) this.status("planning", `turn ${turn}`);
      const execs = [];
      // Calls on one app run in order (a steer cancels the ones still waiting); calls on different
      // apps overlap. A call outside the app lanes (open_app) waits for all before it, and all after wait for it.
      let barrier = Promise.resolve();
      const onApp = new Map(); // app -> its last call this turn
      let r = null;
      let err = null;
      try {
        r = await this.brain.turn({
          messages: this.view(), tools: this.tools(), signal,
          onText: (delta) => this.emit({ type: "text", delta }),
          onRetry: (r) => this.status("planning", `model busy (HTTP ${r.status}), retrying in ${Math.round(r.wait_ms / 1000)} s`),
          onToolCall: (call) => {
            const app = laneApp(call)?.toLowerCase();
            const after = app ? Promise.all([barrier, onApp.get(app)]) : Promise.all(execs);
            const p = after.then(() => this.exec(call, signal));
            execs.push(p);
            if (app) onApp.set(app, p);
            else barrier = p;
          },
        });
      } catch (e) { err = e; }
      const results = await Promise.all(execs);
      // One reset per app the turn touched, each in its lane (a runtime without lanes resets once).
      if (results.length) await (this.rt.endTurn ? this.rt.endTurn(results.map((x) => x.app)) : this.rt.run(async () => {}));
      this.stats.turns++;
      this.stats.tool_calls += results.length;
      if (r) this.stats.model_ms += r.ms;
      this.emit({ type: "turn", n: turn, ms: r?.ms ?? null, first_token_ms: r?.firstTokenMs ?? null, tool_calls: results.map((x) => x.call.function.name), interrupted: signal.aborted });
      if (results.length) record(t, r?.text ?? "", results, this.seen, this.id);
      if (err && !signal.aborted) throw err;
      if (signal.aborted) continue;
      budget.settle(results);
      if (!results.length && !r.text && !this.nudged) {
        // An empty reply is neither an action nor an answer: ask once more.
        this.nudged = true;
        t.push({ role: "user", content: "You replied with nothing. Call the next tool, or answer if the task is done." }, { kind: "nudge", run: this.id });
        continue;
      }
      if (!results.length) return this.finish(!!r.text, r.text || "The model gave no answer.");
    }
  }

  // The budget ran out: one more request, without acting, for a progress report the user can
  // continue from. Returns the result, or null when a steer arrived meanwhile.
  async pause(budget) {
    const why = budget.reason();
    this.status("planning", "wrapping up");
    this.ctl = new AbortController();
    const signal = this.ctl.signal;
    let text = "";
    try {
      const r = await this.brain.turn({
        messages: [...this.view(), wrapUp(why)], tools: this.tools(), signal,
        onText: (delta) => this.emit({ type: "text", delta }), onToolCall: () => {},
      });
      this.stats.turns++;
      this.stats.model_ms += r.ms ?? 0;
      text = (r.text ?? "").trim();
    } catch (e) {
      if (!signal.aborted) this.rt.log?.(`agent: wrap-up failed: ${e.message}`);
    }
    if (this.stopped) return this.finish(false, "Stopped.", "stopped");
    if (this.inbox.length) return null;
    return this.finish(false, text || `Paused: ${why}. Reply "continue" to resume.`, "error", `paused: ${why}`);
  }

  saidMessages() { return this.said.map((content) => ({ role: "user", content })); }

  tools() { return toolsFor(this.saidMessages(), { canDraw: this.canDraw, drawing: this.drawing }); }

  // Run one tool call; never throws (errors go back to the model as the tool result).
  async exec(call, signal) {
    const name = call.function.name;
    if (signal.aborted) return { call, text: "cancelled: the user interrupted before this ran" };
    let args;
    try { args = JSON.parse(call.function.arguments || "{}"); } catch { return { call, text: "error: arguments are not valid JSON" }; }
    const p = name === "activate_app" && !wantsFront(this.saidMessages())
      ? { error: "the user did not ask to bring an app to the front; operate it in the background" }
      : name === "open_settings" && !wantsSettings(this.saidMessages())
        ? { error: "the user did not ask for settings" }
        : toPlan(name, args);
    this.emit({ type: "tool", name, args, state: "started" });
    this.status("acting", name);
    const t0 = Date.now();
    let out;
    try {
      if (p.error) out = { text: `error: ${p.error}` };
      else if (p.open) {
        await openApp(p.open, { front: p.front });
        out = { text: p.front ? `ok: ${p.open} is now the front app` : `ok: ${p.open} is running in the background` };
      }
      else if (p.settings) {
        await openSettings();
        out = { text: "ok: OpenSkydive Settings is open in front of the user" };
      }
      else if (p.observe) out = await this.rt.run(() => this.observe(p.observe), { ...KEEP, app: p.observe.app });
      else out = await this.rt.run(() => this.plan(p.plan, signal), { ...KEEP, ...laneOf("act", p.plan) });
    } catch (e) {
      out = { text: `error: ${e.message}` };
    }
    if (out.state) this.latest.set(out.app, out.state);
    const ok = !out.text.startsWith("error") && !out.text.startsWith("failed");
    this.emit({ type: "tool", name, state: ok ? "done" : "failed", ms: Date.now() - t0, note: out.text.slice(0, 300) });
    return { call, ...out };
  }

  async observe({ app, screenshot }) {
    const { text: state, png } = await observeApp(this.rt.engine.x, { app, screenshot });
    return { app, text: `ok: state of ${app} follows`, state, image: png };
  }

  async plan(plan, signal) {
    const res = await this.rt.engine.plan(plan, { signal, onStep: (s) => this.onStep(s) });
    const notes = res.events.map((e) => e.note).join("; ");
    const text = res.ok ? `ok: ${notes} (${res.total_ms} ms)` : `failed: ${res.failed.error}`;
    return { app: plan.app, text, state: res.state, image: res.image };
  }

  // Step event for the HUD, with the target in global screen points and the planner's agent name.
  async onStep(step) {
    const ev = await resolveStep(this.rt.engine.x, this.latest.get(step.app), step);
    this.emit({ ...ev, agent: this.agent, agent_id: `planner:${this.agent}` });
  }
}

// The app whose lane a tool call runs in (observe and plan tools), or null (open_app, bad arguments).
function laneApp(call) {
  let args;
  try { args = JSON.parse(call.function.arguments || "{}"); } catch { return null; }
  const p = toPlan(call.function.name, args);
  return p.observe?.app ?? p.plan?.app ?? null;
}
