// Per-run agent settings, re-read from config.json at the start of every run so the app's
// Settings take effect without a restart:
//   agent.speed         fast | balanced | thorough: planner reasoning effort and the hard cap on
//                       model turns (a run that stalls ends sooner; see budget.js)
//   agent.instructions  custom instructions appended to the system prompt
//   agent.memoryProvider  provider for the observer and reflector (default: the planner's)
// and the agent memory (~/.local/state/openskydive/agent-memory.json): the last runs and the
// current thread, shown to the planner as context. POST /agent/memory/reset clears it.
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadConfig } from "../config.js";
import { SYSTEM_PROMPT } from "./tools.js";

export const DECIDERS = ["auto", "mcp", "local"];
export const SPEEDS = {
  fast: { reasoning: "off", maxTurns: 40 },
  balanced: { reasoning: "low", maxTurns: 60 },
  thorough: { reasoning: "high", maxTurns: 100 },
};
const MEMORY_RUNS = 8;

export function agentSettings(rt) {
  let agent = rt.cfg.agent ?? {};
  if (rt.cfg.file) {
    try { agent = loadConfig({ ...process.env, OPENSKYDIVE_CONFIG: rt.cfg.file }).agent ?? agent; } catch (e) { rt.log?.(`agent: config not re-read: ${e.message}`); }
  }
  const speed = SPEEDS[agent.speed] ? agent.speed : "fast";
  return { ...agent, speed, ...SPEEDS[speed], maxTurns: agent.maxTurns ?? SPEEDS[speed].maxTurns };
}

// Persist decider settings (decider, provider, claudeModel) to config.json while preserving
// unrelated keys, and mirror them onto rt.cfg.agent so tests without a file work the same way.
export function saveAgentSettings(rt, patch = {}) {
  const next = { ...(rt.cfg.agent ?? {}) };
  if (rt.cfg.file && existsSync(rt.cfg.file)) {
    try { Object.assign(next, JSON.parse(readFileSync(rt.cfg.file, "utf8")).agent ?? {}); } catch { /* ignore */ }
  }
  if (patch.decider !== undefined) {
    if (!DECIDERS.includes(patch.decider)) throw new Error(`decider must be one of ${DECIDERS.join(", ")}`);
    next.decider = patch.decider;
  }
  if (patch.provider !== undefined) {
    const name = String(patch.provider).trim();
    if (!name) delete next.provider;
    else if (!rt.cfg.providers?.some((p) => p.name === name)) throw new Error(`unknown provider "${name}"`);
    else next.provider = name;
  }
  if (patch.claudeModel !== undefined) {
    const m = String(patch.claudeModel).trim();
    if (!m) delete next.claudeModel;
    else next.claudeModel = m;
  }
  rt.cfg.agent = next;
  if (rt.cfg.file) {
    const root = existsSync(rt.cfg.file) ? JSON.parse(readFileSync(rt.cfg.file, "utf8")) : {};
    root.agent = next;
    mkdirSync(dirname(rt.cfg.file), { recursive: true });
    writeFileSync(rt.cfg.file, JSON.stringify(root, null, 2) + "\n");
  }
  return agentSettings(rt);
}

// Provider config for the planner at this speed. Reasoning is set only where the provider
// already speaks chat_template_kwargs.reasoning_effort (oMLX, vLLM, SGLang); a hosted gateway
// would reject the unknown field.
export function plannerConfig(p, settings) {
  const body = p.agentExtraBody ?? p.extraBody ?? {};
  if (body.chat_template_kwargs?.reasoning_effort === undefined) return p;
  return { ...p, agentExtraBody: { ...body, chat_template_kwargs: { ...body.chat_template_kwargs, reasoning_effort: settings.reasoning } } };
}

// The agent memory file: the last runs of every thread (instruction, steers, answer, state) and
// the current thread's observations (thread.js). Stopped and steered runs count too: switching
// tasks is the common case.
export class AgentMemory {
  constructor(dir) { this.file = join(dir, "agent-memory.json"); }

  read() {
    try { return existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) : {}; } catch { return {}; }
  }

  write(v) { writeFileSync(this.file, JSON.stringify(v, null, 1)); }

  load() { return this.read().runs ?? []; }

  loadThread() { return this.read().thread ?? null; }

  saveThread(thread) { this.write({ ...this.read(), thread }); }

  remember(run) {
    if (!run.result) return;
    const said = run.said ?? [run.instruction];
    const entry = { at: new Date().toISOString(), instruction: said.join(" / "), answer: run.result.text, ok: run.result.ok, state: run.result.state, ...(run.threadId && { thread: run.threadId }) };
    const v = this.read();
    this.write({ ...v, runs: [...(v.runs ?? []), entry].slice(-MEMORY_RUNS) });
  }

  reset() { rmSync(this.file, { force: true }); }
}

// `past`: runs to show as recent tasks (an array, or an AgentMemory to read them from).
export function systemPrompt(settings, past = []) {
  let s = SYSTEM_PROMPT;
  const runs = Array.isArray(past) ? past : past.load();
  if (runs.length) {
    s += `\n\nRecent tasks, newest last (context only; do not redo them unless asked):\n` +
      runs.map((r) => `- "${r.instruction}" -> ${r.state === "stopped" ? "(stopped by the user)" : `${r.ok ? "" : "(not finished) "}${String(r.answer).slice(0, 200)}`}`).join("\n");
  }
  if (typeof settings.instructions === "string" && settings.instructions.trim()) {
    s += `\n\nThe user's standing instructions:\n${settings.instructions.trim().slice(0, 4000)}`;
  }
  return s;
}
