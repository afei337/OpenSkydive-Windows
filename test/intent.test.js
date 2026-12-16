import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyIntent, isFiller, parseVerdict } from "../src/agent/intent.js";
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
