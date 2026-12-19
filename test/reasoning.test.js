// Thinking levels (reasoning.js) and typed switches (switch.js): what reaches the planner's request,
// what stays out of grounding, memory and intent requests, and which words switch at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentSettings, saveAgentSettings, plannerConfig } from "../src/agent/settings.js";
import { reasoningLevels } from "../src/agent/reasoning.js";
import { parseSwitch } from "../src/agent/switch.js";
import { RunManager } from "../src/agent/runs.js";

const qwen = { name: "local-qwen4", baseUrl: "http://127.0.0.1:8130/v1", model: "qwen4", extraBody: { chat_template_kwargs: { reasoning_effort: "off" } } };
const ds = { name: "deepseek-aisa", baseUrl: "https://g/v1", model: "deepseek-v4.1-flash", reasoningStyle: "deepseek" };
const plain = { name: "deepseek", baseUrl: "https://d/v1", model: "deepseek-chat" };
const providers = [qwen, ds, plain];

function rt() {
  const dir = mkdtempSync(join(tmpdir(), "osd-r-"));
  return { cfg: { file: join(dir, "config.json"), provider: qwen, providers, agent: {}, logDir: dir }, log() {} };
}

test("each provider offers only the levels it has a known way to send", () => {
  assert.deepEqual(reasoningLevels(qwen), ["off", "low", "medium", "high"]);
  assert.deepEqual(reasoningLevels(ds), ["off", "high", "max"]);
  assert.deepEqual(reasoningLevels(plain), []);
});

test("a picked level reaches the planner request only, with room to think", () => {
  const r = rt();
  saveAgentSettings(r, { reasoning: { provider: "deepseek-aisa", level: "high" } });
  saveAgentSettings(r, { reasoning: { provider: "local-qwen4", level: "medium" } });
  assert.deepEqual(JSON.parse(readFileSync(r.cfg.file, "utf8")).agent.reasoning, { "deepseek-aisa": "high", "local-qwen4": "medium" });
  const s = agentSettings(r);
  const d = plannerConfig(ds, s);
  assert.deepEqual(d.agentExtraBody, { thinking: { type: "enabled" }, reasoning_effort: "high" });
  assert.equal(d.agentMaxTokens, 16384);
  assert.equal(ds.extraBody, undefined, "the provider's own extraBody (vision grounding) is untouched");
  assert.equal(plannerConfig(qwen, s).agentExtraBody.chat_template_kwargs.reasoning_effort, "medium");
  // Memory and intent brains ask for {reasoning: "off"} and get the provider as it was.
  assert.equal(plannerConfig(ds, { reasoning: "off" }), ds);
  assert.equal(plannerConfig(qwen, { reasoning: "off" }).agentExtraBody.chat_template_kwargs.reasoning_effort, "off");
  saveAgentSettings(r, { reasoning: { provider: "deepseek-aisa", level: "off" } });
  assert.deepEqual(plannerConfig(ds, agentSettings(r)).agentExtraBody, { thinking: { type: "disabled" } });
});

test("levels and efforts are checked before they are saved", () => {
  const r = rt();
  assert.throws(() => saveAgentSettings(r, { reasoning: { provider: "deepseek-aisa", level: "low" } }), /off, high, max/);
  assert.throws(() => saveAgentSettings(r, { reasoning: { provider: "deepseek", level: "high" } }), /no thinking levels/);
  assert.throws(() => saveAgentSettings(r, { claudeEffort: "huge" }), /claude effort/);
  assert.equal(saveAgentSettings(r, { claudeEffort: "xhigh" }).claudeEffort, "xhigh");
});

test("switch words are taken only when the whole utterance is a switch", () => {
  const p = (t) => parseSwitch(t, providers);
  assert.deepEqual(p("切到 sonnet"), { claudeModel: "sonnet", decider: "mcp" });
  assert.deepEqual(p("思考强度调到高"), { thinking: true, level: "high" });
  assert.deepEqual(p("思考强度调高"), { thinking: true, relative: 1 });
  assert.deepEqual(p("use qwen4"), { provider: "local-qwen4" });
  assert.deepEqual(p("切换到 deepseek-v4.1-flash"), { provider: "deepseek-aisa" });
  assert.deepEqual(p("thinking off"), { thinking: true, level: "off" });
  for (const t of ["打开计算器", "关闭计算器", "用高", "用 Excel 写一个表", "compute 12+3", "open the high score page"]) assert.equal(p(t), null, t);
});

test("a typed switch changes the decider at once and ends without a model turn", async () => {
  const r = rt();
  const runs = new RunManager(r, { planner: () => { throw new Error("no model turn expected"); } });
  const events = [];
  runs.subscribe((e) => events.push(e));
  const a = runs.start("切换到 deepseek-v4.1-flash");
  assert.equal(a.result.ok, true);
  assert.match(a.result.text, /已切换。内置规划器：deepseek-aisa/);
  const b = runs.start("思考强度调到 max");
  assert.match(b.result.text, /deepseek-aisa 思考强度：max/);
  const info = runs.deciderInfo();
  assert.equal(info.provider, "deepseek-aisa");
  assert.equal(info.providers.find((x) => x.name === "deepseek-aisa").level, "max");
  const c = runs.start("thinking medium");
  assert.equal(c.result.ok, false);
  assert.match(c.result.text, /Not switched: deepseek-aisa thinking levels: off, high, max/);
  const d = runs.start("switch to haiku, thinking xhigh");
  assert.match(d.result.text, /Claude Code model: haiku .*Claude Code thinking: xhigh/);
  assert.equal(runs.deciderInfo().claude_effort, "xhigh");
  await new Promise((ok) => setTimeout(ok, 5));
  assert.ok(events.some((e) => e.run_id === a.id && e.type === "final" && e.ok), "the HUD gets the run's final event");
});

test("a key removed from the file is not written back from memory", () => {
  const r = rt();
  saveAgentSettings(r, { reasoning: { provider: "deepseek-aisa", level: "high" } });
  const root = JSON.parse(readFileSync(r.cfg.file, "utf8"));
  delete root.agent.reasoning;
  writeFileSync(r.cfg.file, JSON.stringify(root));
  saveAgentSettings(r, { decider: "auto" });
  assert.equal(JSON.parse(readFileSync(r.cfg.file, "utf8")).agent.reasoning, undefined);
});
