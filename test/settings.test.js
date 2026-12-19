import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentSettings, saveAgentSettings, plannerConfig, systemPrompt, AgentMemory } from "../src/agent/settings.js";
import { parseAxLine } from "../src/executor/axframe.js";
import { toScreen } from "../src/executor/window.js";

const qwen = { name: "q", baseUrl: "http://x/v1", model: "qwen4", extraBody: { chat_template_kwargs: { reasoning_effort: "off" } } };

test("speed sets the planner's reasoning only where the provider supports it", () => {
  const s = agentSettings({ cfg: { agent: { speed: "thorough" } } });
  assert.equal(s.maxTurns, 100);
  assert.equal(plannerConfig(qwen, s).agentExtraBody.chat_template_kwargs.reasoning_effort, "high");
  const hosted = { name: "g", baseUrl: "https://g/v1", model: "gemma" };
  assert.equal(plannerConfig(hosted, s), hosted, "no unknown fields for a hosted gateway");
  assert.equal(agentSettings({ cfg: { agent: { speed: "nonsense" } } }).speed, "fast");
});

test("instructions and memory reach the system prompt; reset clears memory", () => {
  const mem = new AgentMemory(mkdtempSync(join(tmpdir(), "osd-")));
  mem.remember({ instruction: "compute 2+2", result: { text: "4", ok: true, state: "done" } });
  mem.remember({ instruction: "open Notes", said: ["open Notes", "no, Safari"], result: { text: "Stopped.", ok: false, state: "stopped" } });
  const p = systemPrompt({ instructions: "Answer in French." }, mem);
  assert.match(p, /"compute 2\+2" -> 4/);
  assert.match(p, /"open Notes \/ no, Safari" -> \(stopped by the user\)/, "stopped and steered runs are kept");
  assert.match(p, /Answer in French\./);
  assert.match(p, /may have changed since: look again with a tool before you answer from them/, "a past blocker (locked screen) is not taken as still true");
  mem.reset();
  assert.ok(!existsSync(mem.file));
  assert.doesNotMatch(systemPrompt({}, mem), /Recent tasks/);
});

test("an earlier run with the same words as this request is left out of recent tasks", () => {
  const past = [
    { instruction: "Create a note named Plan.", answer: "I have created the note.", ok: true, state: "done" },
    { instruction: "compute 2+2", answer: "4", ok: true, state: "done" },
  ];
  const p = systemPrompt({}, past, "  create a note named   Plan. ");
  assert.doesNotMatch(p, /I have created the note/);
  assert.match(p, /"compute 2\+2" -> 4/);
  assert.match(p, /not the screen now/);
  assert.doesNotMatch(systemPrompt({}, past.slice(0, 1), "Create a note named Plan."), /Recent tasks/);
});

test("AX lines give the element's identifier, text and label", () => {
  assert.deepEqual(parseAxLine("17 button Description: 5, ID: Five"), { id: "Five", text: "5", label: "5" });
  assert.deepEqual(parseAxLine("11 button Divide"), { id: undefined, text: "Divide", label: "Divide" });
  assert.equal(parseAxLine("33 minimise button").label, "minimise button");
});

test("window pixels map to global screen points on a 2x window", () => {
  assert.deepEqual(toScreen([176, 530], { width: 460, height: 816 }, { x: -1730, y: 719, width: 230, height: 408 }), [-1642, 984]);
  assert.equal(toScreen(null, null, null), null);
});

test("saveAgentSettings updates decider, provider and claudeModel while preserving other config keys", () => {
  const file = join(mkdtempSync(join(tmpdir(), "osd-cfg-")), "config.json");
  writeFileSync(file, JSON.stringify({ provider: "q", pollMs: 300, providers: [qwen] }));
  const rt = { cfg: { file, provider: qwen, providers: [qwen], agent: {} } };
  const s = saveAgentSettings(rt, { decider: "local", provider: "q", claudeModel: "sonnet" });
  assert.equal(s.decider, "local");
  assert.equal(s.provider, "q");
  assert.equal(s.claudeModel, "sonnet");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.pollMs, 300);
  assert.deepEqual(saved.agent, { decider: "local", provider: "q", claudeModel: "sonnet" });
  assert.throws(() => saveAgentSettings(rt, { decider: "invalid" }), /decider must be/);
  assert.throws(() => saveAgentSettings(rt, { provider: "missing" }), /unknown provider/);
});

test("providers saved to config.json without a restart reach the planner; hosted models stay", () => {
  const file = join(mkdtempSync(join(tmpdir(), "osd-")), "config.json");
  const zen = { name: "zen", baseUrl: "https://zen.example/v1", model: "old" };
  writeFileSync(file, JSON.stringify({ providers: [zen], provider: "zen", agent: { provider: "zen" } }));
  const cloud = { name: "openskydive-cloud", baseUrl: "https://cloud/v1", model: "m" };
  const rt = { cfg: { file, provider: zen, providers: [zen, cloud], agent: { provider: "zen" } } };
  writeFileSync(file, JSON.stringify({ providers: [{ ...zen, model: "new" }, { name: "kilo", baseUrl: "https://kilo.example/v1", model: "vl" }], provider: "kilo", agent: { provider: "kilo" } }));
  const s = agentSettings(rt);
  assert.equal(s.provider, "kilo");
  assert.deepEqual(rt.cfg.providers.map((p) => p.name), ["zen", "kilo", "openskydive-cloud"]);
  assert.equal(rt.cfg.providers[0].model, "new", "an edited provider is read again");
  assert.equal(rt.cfg.provider.name, "kilo");
  writeFileSync(file, "{ not json");
  agentSettings(rt);
  assert.equal(rt.cfg.provider.name, "kilo", "an unreadable file keeps the last good providers");
  assert.equal(rt.cfg.providers.length, 3);
  writeFileSync(file, JSON.stringify({ agent: { speed: "fast" } }));
  agentSettings(rt);
  assert.equal(rt.cfg.provider.name, "kilo", "a file without providers does not reset them to the built-in default");
});
