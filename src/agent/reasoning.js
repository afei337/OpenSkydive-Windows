// Thinking level ("reasoning effort") of the deciders, picked in the command bar's Agent menu or
// typed into the bar (switch.js).
// Built-in planner: one level per provider, agent.reasoning = {<provider name>: <level>}. A provider
// gets levels only where the way to send them is known, from its `reasoningStyle` (or, for a local
// server whose extraBody already carries chat_template_kwargs.reasoning_effort, "template"):
//   template  chat_template_kwargs.reasoning_effort (oMLX, vLLM, SGLang chat templates)
//   deepseek  thinking {type: enabled|disabled}, the level as reasoning_effort (DeepSeek V4 APIs)
//   openai    reasoning_effort (OpenAI-style reasoning models; no "off")
// With no level picked a provider keeps what it had: agent.speed's level for a template provider,
// the server's own default for the others. The level goes into the planner's request only
// (agentExtraBody), never into the provider's extraBody, which vision grounding sends too.
// Claude Code decider: agent.claudeModel and agent.claudeEffort, read when `openskydive claude`
// starts the session (launch.js); a running session keeps the model and effort it started with.

export const STYLES = {
  template: ["off", "low", "medium", "high"],
  deepseek: ["off", "high", "max"],
  openai: ["low", "medium", "high"],
};
export const CLAUDE_MODELS = ["opus", "sonnet", "haiku"];
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const DEFAULT_CLAUDE_EFFORT = "low";

// Output budget of a planner turn at a level: thinking tokens count against max_tokens, and a turn
// cut off mid-thought never reaches its tool call.
const MAX_TOKENS = { off: 1024, low: 4096, medium: 8192, high: 16384, max: 32768 };

export function reasoningStyle(p) {
  if (STYLES[p?.reasoningStyle]) return p.reasoningStyle;
  const body = p?.agentExtraBody ?? p?.extraBody ?? {};
  return body.chat_template_kwargs?.reasoning_effort !== undefined ? "template" : null;
}

export const reasoningLevels = (p) => STYLES[reasoningStyle(p)] ?? [];

// The level the planner runs at on provider p: the user's pick for it, else (template providers)
// the speed's level, else the provider's reasoningDefault (hosted models: low), else null (send nothing).
export function reasoningLevel(p, settings = {}) {
  const levels = reasoningLevels(p);
  const picked = settings.reasoningBy?.[p.name];
  if (levels.includes(picked)) return picked;
  if (reasoningStyle(p) === "template" && levels.includes(settings.reasoning)) return settings.reasoning;
  return levels.includes(p.reasoningDefault) ? p.reasoningDefault : null;
}

// Provider config with the level in agentExtraBody (and a turn budget that fits it).
export function withReasoning(p, level, { picked = false } = {}) {
  const style = reasoningStyle(p);
  if (!style || !level) return p;
  const body = { ...(p.agentExtraBody ?? p.extraBody ?? {}) };
  if (style === "template") body.chat_template_kwargs = { ...body.chat_template_kwargs, reasoning_effort: level };
  else if (style === "deepseek") {
    body.thinking = { type: level === "off" ? "disabled" : "enabled" };
    if (level === "off") delete body.reasoning_effort;
    else body.reasoning_effort = level;
  } else body.reasoning_effort = level;
  const out = { ...p, agentExtraBody: body };
  // A level the user picked gets room to think; the speed setting keeps the planner's own budget.
  if (picked && p.agentMaxTokens === undefined) out.agentMaxTokens = MAX_TOKENS[level] ?? MAX_TOKENS.high;
  return out;
}

export function checkLevel(p, level) {
  const levels = reasoningLevels(p);
  if (!levels.length) throw new Error(`provider "${p.name}" has no thinking levels (set its reasoningStyle)`);
  if (!levels.includes(level)) throw new Error(`thinking level for "${p.name}" must be one of ${levels.join(", ")}`);
  return level;
}
