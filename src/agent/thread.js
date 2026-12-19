// A thread is the unit of continuation: it spans runs, so "one more sentence" after a run (or
// while it works) continues the same conversation instead of starting over. It owns
//   log            every message of its runs, append-only (images included, until pruned)
//   observedUntil  log[0, observedUntil) has been turned into observations and leaves requests
//   observations   dated, prioritised notes written by the observer (observer.js)
//   currentTask    the observer's view of what the user wants now
// Observations, the current task and the last activity time are persisted with the agent memory
// (agent-memory.json), so a service restart keeps them; the raw log is not.
import { randomUUID } from "node:crypto";
import { tag, project, prune, projectedTokens, compact, tokens } from "./projection.js";
import { withPlaybooks } from "./playbooks.js";

export const IDLE_MS = 15 * 60 * 1000;

export class Thread {
  constructor({ id = randomUUID(), observations = "", currentTask = "", past = [], lastActive = Date.now(), save } = {}) {
    Object.assign(this, { id, observations, currentTask, past, lastActive });
    this.save = save ?? (() => {});
    this.log = [];
    this.observedUntil = 0;
    this.pruned = new Set();
    this.pending = null; // a finished observation, applied at the start of the next run
    this.observing = null; // the observer call in progress
    this.busy = false;
  }

  get from() { return this.observedUntil; }

  idle(now = Date.now()) { return !this.busy && now - this.lastActive > IDLE_MS; }

  push(m, info = {}) {
    this.log.push(tag(m, { at: Date.now(), ...info }));
    return m;
  }

  // Observations and the current task, appended to the system prompt.
  memoryBlock() {
    let s = "";
    if (this.observations) {
      s += "\n\nYour observations from earlier in this conversation, oldest first (the messages they came from are no longer shown):" +
        `\n<observations>\n${this.observations}\n</observations>`;
    }
    if (this.currentTask) s += `\n\n<current-task>\n${this.currentTask}\n</current-task>`;
    if (s) s += "\n\nThe newest user message decides what to do now: it may continue the current task, correct it, or start a new one.";
    return s;
  }

  project(system) { return project({ system: system + this.memoryBlock(), log: this.log, from: this.from, pruned: this.pruned }); }

  prune(system, limits) {
    return prune(this, { high: limits.pruneHigh, low: limits.pruneLow, base: tokens(system + this.memoryBlock()) });
  }

  unobservedTokens() { return projectedTokens(this); }

  // Apply a finished observation, only if it still describes the log as it is: the observer saw
  // log[from, cut) on top of `base`; anything else means it is stale, and raw history stays.
  activate() {
    const p = this.pending;
    this.pending = null;
    if (!p || p.from !== this.observedUntil || p.base !== this.observations || p.cut > this.log.length) return false;
    this.observations = p.observations;
    if (p.currentTask) this.currentTask = p.currentTask;
    this.observedUntil = p.cut;
    compact(this);
    this.save(this);
    return true;
  }

  compact() { compact(this); }

  snapshot() {
    return { id: this.id, observations: this.observations, current_task: this.currentTask, last_active: new Date(this.lastActive).toISOString() };
  }
}

// The current thread, restored from and saved to the agent memory.
export class Threads {
  constructor(memory) {
    this.memory = memory;
    const s = memory.loadThread();
    this.current = s?.id ? this.make(s) : null;
  }

  make(s = {}) {
    const id = s.id ?? randomUUID();
    const last = Date.parse(s.last_active ?? "");
    return new Thread({
      id, observations: s.observations ?? "", currentTask: s.current_task ?? "",
      lastActive: Number.isFinite(last) ? last : Date.now(),
      past: this.memory.load().filter((r) => r.thread !== id), // earlier threads' runs, frozen for this thread
      save: (t) => { if (t === this.current) this.memory.saveThread(t.snapshot()); },
    });
  }

  // "continue" joins the current thread unless it has been idle too long; "same" joins it anyway
  // (a follow-up to a run of this thread); "new" starts a fresh one.
  pick(mode = "continue") {
    if (mode === "new" || !this.current || (mode === "continue" && this.current.idle())) this.current = this.make();
    return this.current;
  }

  reset() {
    this.memory.reset();
    this.current = null;
  }
}

// The HUD's context at the moment the user started speaking or typing, as one line before the
// user's words, so the planner can resolve "this", "here", "这个" deictically.
const clean = (s, n = 80) => String(s).replace(/[\s[\]]+/g, " ").trim().slice(0, n);
const quoted = (s) => `"${clean(s).replace(/"/g, "'")}"`;
const has = (v) => (typeof v === "string" && v.trim() ? v : null);

export function renderContext(c) {
  if (!c || typeof c !== "object") return "";
  const parts = [];
  const name = has(c.app_name) && clean(c.app_name);
  const app = has(c.app) && clean(c.app);
  if (name || app) parts.push(`over ${name && app ? `${name} (${app})` : name || app}`);
  const el = c.element && typeof c.element === "object" ? c.element : {};
  const e = [has(el.role) && clean(el.role, 40), has(el.label) && quoted(el.label), has(el.value) && `value ${quoted(el.value)}`].filter(Boolean);
  if (e.length) parts.push(e.join(" "));
  if (has(c.window_title)) parts.push(`window ${quoted(c.window_title)}`);
  const p = c.pointer;
  if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) parts.push(`at screen (${Math.round(p.x)}, ${Math.round(p.y)})`);
  return parts.length ? `[Pointer: ${parts.join(", ")}]` : "";
}

// The user's words for the agent: the pointer line first, then the words, then any playbook they name.
export function withContext(text, context) {
  const line = renderContext(context);
  const body = withPlaybooks(text);
  return line ? `${line}\n${body}` : body;
}
