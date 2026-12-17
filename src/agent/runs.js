// Agent runs for the HUD: one active run at a time (one UI), an event log that late SSE
// subscribers can replay (Last-Event-ID), brain selection per run, and the thread the runs
// continue (thread.js), with its observational memory (observer.js). When an MCP agent is attached
// over the channel (channel.js), runs are delegated to it: its model decides, this service executes.
import { randomUUID } from "node:crypto";
import { AgentRun } from "./loop.js";
import { ChatBrain } from "./chat.js";
import { RealtimeBrain } from "./realtime.js";
import { agentSettings, saveAgentSettings, plannerConfig, systemPrompt, AgentMemory } from "./settings.js";
import { Threads } from "./thread.js";
import { limitsFor } from "./projection.js";
import { scheduleObservation } from "./observer.js";
import { contextTokens } from "../config.js";
import { Channel } from "./channel.js";
import { wantsDraw, drawNote } from "./tools.js";
import { isLocal } from "../status.js";
import { agentName } from "../step.js";
import { classifyIntent } from "./intent.js";
import { Resident } from "./resident.js";

const KEEP_EVENTS = 2000;
const KEEP_RUNS = 50;
const MODES = ["continue", "new", "same"];
const EFFORTS = ["none", "low", "high", "max"];

export class RunManager {
  // `brains` (tests): { planner(provider) -> brain, memory() -> brain } in place of real ones.
  constructor(rt, brains = {}) {
    this.rt = rt;
    this.brains = brains;
    this.events = [];
    this.seq = 0;
    this.subs = new Set();
    this.runs = new Map();
    this.active = null;
    this.memory = new AgentMemory(rt.cfg.logDir);
    this.threads = new Threads(this.memory);
    this.channel = new Channel(rt, this);
    this.resident = new Resident(rt, this); // same edit, new amount: no model turn (resident.js)
    if (rt && !rt.onStep) rt.onStep = (ev) => this.publish(ev);
  }

  publish(e) {
    const ev = { seq: ++this.seq, ...e };
    this.events.push(ev);
    if (this.events.length > KEEP_EVENTS) this.events.splice(0, this.events.length - KEEP_EVENTS);
    for (const s of this.subs) s(ev);
    if (e.source === "mcp") this.rt.log?.(`mcp-step ${e.agent ?? "unknown"} ${e.action ?? "step"}`);
    else this.rt.log?.(`agent ${e.run_id} ${e.type}${e.state ? ` ${e.state}` : ""}${e.name ? ` ${e.name}` : ""}`);
  }

  // Events after seq `after` (all kept events when undefined), then live ones until unsubscribed.
  subscribe(fn, after) {
    for (const ev of this.events) if (after === undefined || ev.seq > after) fn(ev);
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  provider(name, settings = {}) {
    const cfg = this.rt.cfg;
    const wanted = name ?? settings.provider ?? cfg.agent?.provider ?? cfg.provider.name;
    const p = cfg.providers.find((x) => x.name === wanted);
    if (!p) throw new Error(`unknown provider "${wanted}"`);
    return p;
  }

  brain(p, settings = {}) {
    if (this.brains.planner) return this.brains.planner(p);
    if (p.realtime) {
      if (!this.rt.cfg.agent?.realtime) throw new Error(`provider "${p.name}" is a realtime brain; enable agent.realtime in the config first`);
      return new RealtimeBrain(p);
    }
    return new ChatBrain(plannerConfig(p, settings));
  }

  // Observer and reflector: agent.memoryProvider, else the planner's provider (not a realtime one).
  memoryBrain(settings, planner) {
    if (this.brains.memory) return this.brains.memory();
    const p = this.rt.cfg.providers.find((x) => x.name === (settings.memoryProvider ?? planner.name));
    if (!p || p.realtime) return null;
    return new ChatBrain({ ...plannerConfig(p, { reasoning: "off" }), agentMaxTokens: 2048 });
  }

  // Start a run on a thread ("continue": the current one unless idle; "new"; "same": the current
  // one even if idle). A run in progress is stopped first, and the new run waits for it to settle
  // before it touches the thread log.
  start(instruction, { provider, maxTurns, context, thread = "continue", effort, background = false } = {}) {
    if (typeof instruction !== "string" || !instruction.trim()) throw new Error("instruction is required");
    if (!MODES.includes(thread)) throw new Error(`thread must be "continue" or "new"`);
    if (effort !== undefined && !EFFORTS.includes(effort)) throw new Error(`effort must be one of ${EFFORTS.join(", ")}`);
    const fast = this.resident.tryStart(instruction, { context, thread, provider });
    if (fast) return fast;
    const settings = agentSettings(this.rt);
    if (this.channel.delegates(settings, provider)) return this.delegate(instruction, { context, thread, settings });
    const p = this.provider(provider, settings);
    const brain = this.brain(p, settings);
    const prev = this.active;
    if (prev && !prev.result) prev.stop();
    const t = this.threads.pick(thread);
    const limits = limitsFor(contextTokens(p));
    // A picture needs a planner that can design one: a local model only says so (provider canDraw
    // overrides). "continue" on a drawing task keeps it a drawing task.
    const canDraw = p.canDraw ?? !isLocal(p);
    const drawing = wantsDraw([{ role: "user", content: instruction }, ...t.log.filter((m) => m.role === "user").slice(-4)]);
    const run = new AgentRun({
      id: randomUUID(), instruction, brain, rt: this.rt, emit: (e) => this.publish(e), thread: t, limits, context, canDraw, drawing,
      agent: agentName(p.model || p.name),
      effort,
      background,
      failLimit: Math.min(20, Math.max(1, Number(settings.failLimit) || 3)),
      maxTurns: maxTurns ?? settings.maxTurns,
      system: systemPrompt(settings, p.realtime ? this.memory.load() : t.past) + (drawing ? drawNote(canDraw) : "") +
        (background ? "\n\nBackground mode is ON: never move the mouse, send real keyboard input or bring windows to the front. Foreground tools (draw, activate_app, open_settings) are unavailable. If the task needs drawing or foreground input, tell the user to switch the HUD to 前台运行 (foreground mode)." : ""),
    });
    run.provider = p.name;
    run.closed = run.start(prev?.closed).then(() => this.afterRun(run, settings, p, limits));
    this.runs.set(run.id, run);
    if (this.runs.size > KEEP_RUNS) this.runs.delete(this.runs.keys().next().value);
    this.active = run;
    return run;
  }

  // A run decided by the attached MCP agent, on a thread picked like start() does. The built-in
  // planner's provider sizes the thread's memory and observes it after the run (afterRun).
  delegate(instruction, { context, thread = "continue", settings = agentSettings(this.rt) } = {}) {
    const prev = this.active;
    if (prev && !prev.result) prev.stop();
    const t = this.threads.pick(thread);
    let p = this.rt.cfg.provider;
    try { p = this.provider(undefined, settings); } catch { /* keep the vision provider */ }
    const limits = limitsFor(contextTokens(p));
    const run = this.channel.run({ id: randomUUID(), instruction, context, thread: t, emit: (e) => this.publish(e) });
    run.closed = run.start(prev?.closed).then(() => this.afterRun(run, settings, p, limits));
    this.runs.set(run.id, run);
    if (this.runs.size > KEEP_RUNS) this.runs.delete(this.runs.keys().next().value);
    this.active = run;
    return run;
  }

  // Remember the run, free its images and state, and observe the thread in the background.
  afterRun(run, settings, p, limits) {
    const t = run.thread;
    const log = (s) => this.rt.log?.(s);
    try { this.memory.remember(run); } catch (e) { log(`agent: memory not saved: ${e.message}`); }
    try {
      t.save(t);
      t.compact();
      scheduleObservation(t, this.memoryBrain(settings, p), limits, log);
    } catch (e) { log(`agent: observation not started: ${e.message}`); }
    run.release();
  }

  // Is a voice take meant for the agent (intent.js)? Uses the memory provider, else the planner's,
  // with reasoning off; the task in progress and the agent's last reply give the take its context.
  async intent(text) {
    let brain = null;
    if (this.brains.intent) brain = this.brains.intent();
    else {
      try {
        const settings = agentSettings(this.rt);
        const planner = this.provider(undefined, settings);
        const p = this.rt.cfg.providers.find((x) => x.name === (settings.memoryProvider ?? planner.name));
        const cfg = p && !p.realtime ? plannerConfig(p, { reasoning: "off" }) : null;
        // temperature 0: the same take gets the same verdict (a sampled "false" once dropped a clear command).
        const extra = { ...(cfg?.agentExtraBody ?? cfg?.extraBody ?? {}), temperature: 0 };
        if (cfg) brain = new ChatBrain({ ...cfg, agentExtraBody: extra, agentMaxTokens: 256, timeoutMs: 10000 });
      } catch (e) { this.rt.log?.(`agent: intent check has no model: ${e.message}`); }
    }
    const a = this.active;
    const running = a && !a.result ? (a.said ?? [a.instruction]).join(" / ") : null;
    const lastAnswer = a?.result?.text ?? this.memory.load().at(-1)?.answer ?? null;
    const t0 = Date.now();
    const verdict = await classifyIntent(brain, text, { running, lastAnswer });
    this.rt.log?.(`agent intent ${verdict.instruction ? "instruction" : "ignored"} by ${verdict.by} ${Date.now() - t0}ms${verdict.by === "fallback" ? ` (${verdict.reason})` : ""}`);
    return verdict;
  }

  find(id) { return id ? this.runs.get(id) : this.active; }

  // Steer the run in progress. A finished run continues: the text starts a new run on its thread.
  steer(id, text, context) {
    if (typeof text !== "string" || !text.trim()) throw new Error("text is required");
    const run = this.find(id);
    if (!run) return null;
    if (run.result) {
      const same = run.threadId != null && run.threadId === this.threads.current?.id;
      return this.start(text, { provider: run.provider, context, thread: same ? "same" : "continue" });
    }
    run.steer(text, context);
    return run;
  }

  stop(id) {
    const run = this.find(id);
    if (run && !run.result) run.stop();
    return run;
  }

  resetMemory() { this.threads.reset(); }

  deciderInfo() {
    const s = agentSettings(this.rt);
    const providers = (this.rt.cfg.providers ?? []).map((x) => ({
      name: x.name, model: x.model, kind: x.realtime ? "streaming" : isLocal(x) ? "local" : "hosted",
    }));
    return {
      decider: s.decider ?? "auto",
      provider: s.provider ?? this.rt.cfg.provider.name,
      claude_model: s.claudeModel ?? "",
      delegating: this.channel.delegates(s),
      bridges: this.channel.bridgesInfo(),
      providers,
    };
  }

  setDecider({ decider, provider, bridge_id, claude_model } = {}) {
    if (bridge_id !== undefined) this.channel.select(bridge_id);
    const patch = {};
    if (decider !== undefined) patch.decider = decider;
    if (provider !== undefined) patch.provider = provider;
    if (claude_model !== undefined) patch.claudeModel = claude_model;
    if (Object.keys(patch).length) saveAgentSettings(this.rt, patch);
    return this.deciderInfo();
  }

  threadInfo() {
    const t = this.threads.current;
    if (!t) return { thread_id: null, observations: "", current_task: "", raw_messages: 0, observed_until: 0 };
    return {
      thread_id: t.id, observations: t.observations, current_task: t.currentTask, raw_messages: t.log.length,
      observed_until: t.observedUntil, pruned: t.pruned.size, observing: !!t.observing, idle: t.idle(),
    };
  }
}
