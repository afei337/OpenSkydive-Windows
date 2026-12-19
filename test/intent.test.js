import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acceptRewrite, classifyIntent, isFiller, parseVerdict } from "../src/agent/intent.js";
import { RunManager } from "../src/agent/runs.js";
import { agentRoute } from "../src/agent/http.js";
import { ScriptBrain } from "./fake-brain.js";

test("filler-only takes are dropped without a model call", async () => {
  for (const t of ["嗯", "嗯嗯。", "啊？", "um, uh", "Hmm..."]) assert.equal(isFiller(t), true, t);
  for (const t of ["按等号", "好", "open Safari", "嗯，按等号"]) assert.equal(isFiller(t), false, t);
  const brain = new ScriptBrain([{ text: '{"instruction": true}' }]);
  assert.deepEqual(await classifyIntent(brain, "嗯嗯"), { instruction: false, reason: "filler words", by: "filler" });
  assert.equal(brain.requests.length, 0);
});

test("the model sees the agent's last reply and decides", async () => {
  const brain = new ScriptBrain([{ text: 'Sure. {"instruction": true, "reason": "answers the agent"}' }]);
  const v = await classifyIntent(brain, "按等号", { lastAnswer: "已输入 1,024×1,024，还没按等号" });
  assert.deepEqual(v, { instruction: true, reason: "answers the agent", by: "model" });
  const prompt = brain.requests[0].messages[1].content;
  assert.match(prompt, /last message to the user: 已输入/);
  assert.match(prompt, /latest utterance: 按等号/);
  const no = new ScriptBrain([{ text: '{"instruction": false, "reason": "talking to someone"}' }]);
  assert.equal((await classifyIntent(no, "晚上吃什么")).instruction, false);
});

test("no model, a failure or an unreadable verdict counts the take as an instruction", async () => {
  assert.equal((await classifyIntent(null, "open Notes")).by, "fallback");
  const broken = { turn: async () => { throw new Error("HTTP 503"); } };
  assert.deepEqual(await classifyIntent(broken, "open Notes"), { instruction: true, reason: "check failed: HTTP 503", by: "fallback" });
  assert.equal((await classifyIntent(new ScriptBrain([{ text: "maybe" }]), "open Notes")).instruction, true);
  assert.equal(parseVerdict("nothing"), null);
});

test("POST /agent/intent answers without starting a run", async () => {
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m" };
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, log() {} };
  const brain = new ScriptBrain([{ text: '{"instruction": false, "reason": "chat"}' }]);
  const runs = new RunManager(rt, { intent: () => brain });
  const srv = createServer((req, res) => agentRoute(req, res, new URL(req.url, "http://h"), runs));
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const res = await fetch(`${base}/agent/intent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "晚上吃什么" }) });
  assert.deepEqual(await res.json(), { instruction: false, reason: "chat", by: "model" });
  assert.equal(runs.runs.size, 0);
  const bad = await fetch(`${base}/agent/intent`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(bad.status, 400);
  srv.close();
});

test("with rewrite the same call returns the take cleaned up against the vocabulary", async () => {
  const brain = new ScriptBrain([{ text: '{"instruction": true, "reason": "task", "text": "用剪映打开播放器-时间线01，再检查 Antigravity 的日志。"}' }]);
  const heard = "用映打开播放器时间线零一再检查and craft的日子";
  const v = await classifyIntent(brain, heard, {}, { rewrite: true, vocabulary: ["剪映", "Antigravity", "播放器-时间线01"] });
  assert.deepEqual(v, { instruction: true, reason: "task", by: "model", text: "用剪映打开播放器-时间线01，再检查 Antigravity 的日志。" });
  const { messages } = brain.requests[0];
  assert.match(messages[0].content, /"text": "<the rewritten utterance>"/);
  assert.match(messages[1].content, /vocabulary: 剪映, Antigravity, 播放器-时间线01/);
  // Without rewrite neither the vocabulary nor a text field is involved.
  const plain = new ScriptBrain([{ text: '{"instruction": true, "reason": "task", "text": "x"}' }]);
  assert.deepEqual(await classifyIntent(plain, heard, {}, { vocabulary: ["剪映"] }), { instruction: true, reason: "task", by: "model" });
  assert.doesNotMatch(plain.requests[0].messages[1].content, /vocabulary/);
});

test("a missing, truncated or runaway rewrite falls back to the take as heard", async () => {
  const opts = { rewrite: true };
  const truncated = new ScriptBrain([{ text: '{"instruction": true, "reason": "task", "text": "打开计' }]);
  assert.deepEqual(await classifyIntent(truncated, "打开计算器", {}, opts), { instruction: true, reason: "task", by: "model", text: "打开计算器" });
  const failed = { turn: async () => { throw new Error("HTTP 503"); } };
  assert.equal((await classifyIntent(failed, "打开计算器", {}, opts)).text, "打开计算器");
  assert.equal(acceptRewrite("打开计算器", "好的，我已经帮你打开了计算器，并且计算了一些东西，还有很多别的说明文字在这里"), "打开计算器");
  assert.equal(acceptRewrite(" 打开计算器 ", ""), "打开计算器");
  assert.deepEqual(parseVerdict('{"instruction": false, "reason": "he said \\"hi\\"", "text": "hi"}'), { instruction: false, reason: 'he said "hi"', text: "hi" });
});
