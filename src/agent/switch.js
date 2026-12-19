// Typed (or spoken) switches in the command bar: "切到 sonnet", "思考强度调到高", "use qwen4",
// "thinking off", "用内置规划器". They change the decider settings at once (RunManager.setDecider),
// with no model turn, so they work even when the current decider is broken or has no key.
// Words are taken only when the whole utterance is a switch: every word left after the targets and
// levels are taken out must be filler ("切到", "把", "模型", "please"). Anything else goes to the
// decider as a task.
import { randomUUID } from "node:crypto";
import { CLAUDE_MODELS, CLAUDE_EFFORTS, reasoningLevels } from "./reasoning.js";

const LEVEL_WORDS = [
  ["xhigh", /\b(xhigh|extra[- ]?high)\b|超高|极高/i],
  ["max", /\b(max|maximum)\b|最高|最大|拉满|最强/i],
  ["off", /\b(off|none|no thinking|disable[ds]?)\b|关闭|关掉|关了|不思考|不要思考|不用思考|关/i],
  ["medium", /\b(medium|mid|normal)\b|中等|适中|中/i],
  ["high", /\b(high|deep)\b|高|深度|深/i],
  ["low", /\b(low|light|minimal)\b|轻度|低|轻/i],
];
const THINKING = /思考强度|思考程度|思考|推理强度|推理|thinking|reasoning|effort/gi;
const RELATIVE = [[1, /调高|提高|加强|增加|更深|多想|\b(higher|more|raise|increase)\b/i], [-1, /调低|降低|减弱|减少|少想|\b(lower|less|decrease|reduce)\b/i]];
const FILLER = /(请|帮我|帮忙|给我|麻烦|把|将|的|一下|吧|呢|啊|了|模型|强度|程度|级别|档|切换到|切换成|切换|切到|切成|换到|换成|换|改成|改为|改到|改|调到|调成|调整为|调整到|调整|调|设为|设成|设置为|设置成|设置|设|用|使用|一点|一些|和|并且|然后|再|成|到|为|\b(please|switch|change|set|use|the|to|model|level|mode|on|at|it|and|a|bit|little)\b|[\s,.!?;:，。！？；：、·\-])/gi;

const take = (s, re) => { const m = s.match(re); return m ? [m, s.replace(re, " ")] : [null, s]; };
const escape = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// { model?, claudeModel?, level?, relative?, thinking?, decider? } when the words are a switch, else null.
export function parseSwitch(text, providers = []) {
  let s = String(text ?? "").trim();
  if (!s || s.length > 60) return null;
  const out = {};
  // Longest names first, so "deepseek-v4.1-flash" wins over "deepseek".
  const names = providers.flatMap((p) => [[p.model, p.name], [p.name, p.name]]).filter(([w]) => w).sort((a, b) => b[0].length - a[0].length);
  for (const [w, name] of names) {
    const [m, rest] = take(s, new RegExp(`(?<![\\w.-])${escape(w)}(?![\\w.-])`, "i"));
    if (m) { out.provider = name; s = rest; break; }
  }
  for (const c of CLAUDE_MODELS) { const [m, rest] = take(s, new RegExp(`\\b${c}\\b`, "i")); if (m) { out.claudeModel = c; s = rest; break; } }
  let m;
  [m, s] = take(s, /内置规划器|内置模型|本地规划器|built[- ]?in planner|built[- ]?in|planner/i);
  if (m) out.decider = "local";
  [m, s] = take(s, /\bclaude( code)?\b/i);
  if (m) out.claude = true;
  [m, s] = take(s, THINKING);
  if (m) out.thinking = true;
  for (const [n, re] of RELATIVE) { [m, s] = take(s, re); if (m) { out.relative = n; break; } }
  if (out.thinking || out.relative) {
    for (const [level, re] of LEVEL_WORDS) { [m, s] = take(s, re); if (m) { out.level = level; break; } }
  }
  if (s.replace(FILLER, "").trim()) return null;
  if (!out.provider && !out.claudeModel && !out.decider && !out.level && !out.relative && !out.claude) return null;
  if ((out.level || out.relative) && !out.thinking && !out.relative) return null;
  if ((out.claude && !out.level && !out.relative) || (out.claudeModel && !out.provider && !out.decider)) out.decider = "mcp";
  return out;
}

// The settings patch for a parsed switch and the sentence that reports it.
// zh: reply in Chinese (the words had Chinese in them).
export function planSwitch(runs, sw, zh = false) {
  const say = (en, cn) => (zh ? cn : en);
  const info = runs.deciderInfo();
  const patch = {};
  const said = [];
  if (sw.provider) { Object.assign(patch, { decider: "local", provider: sw.provider }); said.push(say(`Built-in planner: ${sw.provider}`, `内置规划器：${sw.provider}`)); }
  else if (sw.decider === "local") { patch.decider = "local"; said.push(say("Built-in planner", "内置规划器")); }
  else if (sw.decider === "mcp") { patch.decider = "auto"; said.push(say("MCP agent (Claude Code)", "MCP 代理（Claude Code）")); }
  if (sw.claudeModel) { patch.claude_model = sw.claudeModel; said.push(say(`Claude Code model: ${sw.claudeModel} (from its next start)`, `Claude Code 模型：${sw.claudeModel}（下次启动生效）`)); }
  if (sw.level || sw.relative) {
    // Claude Code's effort when Claude is named or decides now; else the planner provider's level.
    const claude = sw.claude || sw.claudeModel || (!sw.provider && sw.decider !== "local" && info.delegating);
    const name = patch.provider ?? info.provider;
    const levels = claude ? info.claude_efforts : reasoningLevels(runs.rt.cfg.providers.find((p) => p.name === name));
    const current = claude ? info.claude_effort : info.providers.find((p) => p.name === name)?.level;
    const level = sw.level ?? levels[Math.max(0, Math.min(levels.length - 1, levels.indexOf(current) + sw.relative))];
    if (!levels.includes(level)) {
      throw new Error(levels.length ? `${claude ? "Claude Code" : name} thinking levels: ${levels.join(", ")}` : `${name} has no thinking levels`);
    }
    if (claude) { patch.claude_effort = level; said.push(say(`Claude Code thinking: ${level} (from its next start)`, `Claude Code 思考强度：${level}（下次启动生效）`)); }
    else { Object.assign(patch, { provider: name, reasoning: level }); said.push(say(`${name} thinking: ${level}`, `${name} 思考强度：${level}`)); }
  }
  return { patch, text: said.join(zh ? "；" : "; ") };
}

// A run that applies the switch and ends at once; null when the words are not a switch.
export function switchRun(runs, instruction) {
  const sw = parseSwitch(instruction, runs.rt.cfg.providers ?? []);
  if (!sw) return null;
  const id = randomUUID();
  const zh = /[\u3400-\u9fff]/.test(instruction);
  const t0 = Date.now();
  let ok = true;
  let text;
  try {
    const { patch, text: said } = planSwitch(runs, sw, zh);
    runs.setDecider(patch);
    text = zh ? `已切换。${said}。` : `Switched. ${said}.`;
  } catch (e) { ok = false; text = zh ? `未切换：${e.message}` : `Not switched: ${e.message}`; }
  const run = { id, instruction, threadId: runs.threads.current?.id ?? null, said: [instruction], switched: true, steer() {}, stop() {}, release() {} };
  run.result = { ok, text, state: ok ? "done" : "error", turns: 0, tool_calls: 0, ms: Date.now() - t0 };
  run.closed = Promise.resolve(run.result);
  runs.runs.set(id, run);
  // Published after the HTTP reply, so the HUD that starts listening on the run id gets them.
  setTimeout(() => {
    const emit = (ev) => runs.publish({ ...ev, run_id: id, t: Date.now() });
    emit({ type: "final", ok, text, turns: 0, tool_calls: 0, ms: run.result.ms, thread_id: run.threadId });
    emit({ type: "status", state: run.result.state });
  }, 0);
  runs.rt.log?.(`agent switch ${ok ? "applied" : "refused"}: ${text}`);
  return run;
}
