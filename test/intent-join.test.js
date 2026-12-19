// A spoken instruction cut in two at a pause: the first part is judged alone, can look like thinking
// aloud and be left out, and the second part then reaches the agent without its start. The service
// holds a left-out take for a moment and lets the model join it with the next one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HeldTake, classifyIntent, joinTakes, parseVerdict } from "../src/agent/intent.js";
import { RunManager } from "../src/agent/runs.js";
import { ScriptBrain } from "./fake-brain.js";

test("takes join with a space between Latin words only", () => {
  assert.equal(joinTakes("帮我打开计算器", "然后算一下 12 乘 8"), "帮我打开计算器，然后算一下 12 乘 8");
  assert.equal(joinTakes("帮我打开计算器，", "然后算"), "帮我打开计算器，然后算");
  assert.equal(joinTakes("open Notes and", "write a list"), "open Notes and write a list");
  assert.equal(joinTakes("open Notes.", "Then write"), "open Notes. Then write");
});

test("a held take expires after its window and is given out once", () => {
  const h = new HeldTake(6000);
  h.hold("先打开那个", 1000);
  assert.equal(h.take(8000), null);
  h.hold("先打开那个", 1000);
  assert.equal(h.take(5000), "先打开那个");
  assert.equal(h.take(5001), null);
});

test("the model sees the earlier part and can join it", async () => {
  const brain = new ScriptBrain([{ text: '{"instruction": true, "reason": "continues", "joins": true}' }]);
  const v = await classifyIntent(brain, "然后把结果复制到备忘录", { before: "先用计算器算一下 12 乘 8" });
  assert.deepEqual(v, { instruction: true, reason: "continues", by: "model", joined: true, text: "先用计算器算一下 12 乘 8，然后把结果复制到备忘录" });
  assert.match(brain.requests[0].messages[1].content, /moment before.*先用计算器算一下/);
  assert.match(brain.requests[0].messages[0].content, /"joins"/);
  const apart = new ScriptBrain([{ text: '{"instruction": true, "reason": "new task", "joins": false}' }]);
  assert.deepEqual(await classifyIntent(apart, "打开 Safari", { before: "晚上吃什么" }), { instruction: true, reason: "new task", by: "model" });
  assert.equal(parseVerdict('{"instruction": true, "joins": true}').joins, true);
});

test("with rewrite a joined take keeps the model's rewrite of the whole sentence", async () => {
  const brain = new ScriptBrain([{ text: '{"instruction": true, "reason": "continues", "joins": true, "text": "先用计算器算 12×8，再把结果复制到备忘录。"}' }]);
  const v = await classifyIntent(brain, "再把结果复制到备忘录", { before: "先用计算器算十二乘八" }, { rewrite: true });
  assert.equal(v.text, "先用计算器算 12×8，再把结果复制到备忘录。");
  assert.equal(v.joined, true);
});

test("RunManager holds a left-out take and sends the joined instruction", async () => {
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m" };
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, log() {} };
  const brain = new ScriptBrain([
    { text: '{"instruction": false, "reason": "thinking aloud"}' },
    { text: '{"instruction": true, "reason": "continues", "joins": true}' },
    { text: '{"instruction": true, "reason": "task"}' },
  ]);
  const runs = new RunManager(rt, { intent: () => brain });
  assert.equal((await runs.intent("先用计算器算一下 12 乘 8")).instruction, false);
  const v = await runs.intent("然后把结果复制到备忘录");
  assert.equal(v.text, "先用计算器算一下 12 乘 8，然后把结果复制到备忘录");
  assert.match(brain.requests[1].messages[1].content, /先用计算器算一下 12 乘 8/);
  // Given out once: the next take is judged alone.
  await runs.intent("打开 Safari");
  assert.doesNotMatch(brain.requests[2].messages[1].content, /moment before/);
});

test("filler is never held", async () => {
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m" };
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, log() {} };
  const brain = new ScriptBrain([{ text: '{"instruction": true, "reason": "task"}' }]);
  const runs = new RunManager(rt, { intent: () => brain });
  await runs.intent("嗯嗯");
  await runs.intent("打开 Safari");
  assert.doesNotMatch(brain.requests[0].messages[1].content, /moment before/);
});
