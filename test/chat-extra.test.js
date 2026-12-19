import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fakeLLM, text, call, finish } from "./fake-llm.js";
import { ChatBrain, isThought } from "../src/agent/chat.js";
import { errorCode } from "../src/telemetry/record.js";

// The OpenSkydive gateway renames Google's extra_content.google to extra_content.mars: thought
// parts stay out of the answer, and a tool call's signature goes back unchanged on the next turn.
test("thought parts under any extra_content key stay out of the text; call signatures are kept", async () => {
  const sig = { mars: { thought_signature: "c2ln" } };
  const llm = await fakeLLM([[
    { choices: [{ delta: { content: "planning the click", extra_content: { mars: { thought: true } } } }] },
    text("Done."),
    call(0, { id: "c1", type: "function", extra_content: sig, function: { name: "click", arguments: "{}" } }),
    finish("tool_calls"),
  ]]);
  const thoughts = [];
  const r = await new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m" }).turn({ messages: [], tools: [], onThought: (t) => thoughts.push(t) });
  assert.equal(r.text, "Done.");
  assert.deepEqual(thoughts, ["planning the click"]);
  assert.deepEqual(r.toolCalls[0].extra_content, sig);
  assert.equal(isThought({ google: { thought: true } }), true);
  assert.equal(isThought({ mars: { thought_signature: "x" } }), false);
  assert.equal(isThought(undefined), false);
  llm.close();
});

test("ChatBrain sends configurable toolChoice when tools are non-empty, and honours per-turn override", async () => {
  const llm = await fakeLLM([
    [text("ok"), finish("stop")],
    [text("ok"), finish("stop")],
    [text("wrap up"), finish("stop")],
  ]);
  const brain = new ChatBrain({ name: "fake", baseUrl: llm.url, model: "m", toolChoice: "required" });
  const dummyTool = [{ type: "function", function: { name: "observe", parameters: { type: "object", properties: {} } } }];
  await brain.turn({ messages: [], tools: dummyTool });
  await brain.turn({ messages: [], tools: [] });
  await brain.turn({ messages: [], tools: dummyTool, toolChoice: "none" });
  assert.equal(llm.requests[0].tool_choice, "required");
  assert.equal(llm.requests[1].tool_choice, undefined);
  assert.equal(llm.requests[2].tool_choice, "none");
  llm.close();
});

test("ChatBrain rejects an empty model name before sending a request", async () => {
  const brain = new ChatBrain({ name: "provider-2", baseUrl: "http://127.0.0.1:1/v1", model: "  " });
  await assert.rejects(
    () => brain.turn({ messages: [{ role: "user", content: "hi" }], tools: [] }),
    (err) => {
      assert.match(err.message, /provider-2: no model name configured/);
      assert.match(err.message, /Settings → Model/);
      assert.equal(errorCode(err.message), "model");
      return true;
    },
  );
});

test("ChatBrain surfaces provider, URL, cause and hint on network fetch failure", async () => {
  const srv = createServer().listen(0, "127.0.0.1");
  await new Promise((ok) => srv.once("listening", ok));
  const { port } = srv.address();
  await new Promise((ok) => srv.close(ok));
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  const brain = new ChatBrain({ name: "local-qwen4", baseUrl, model: "qwen4" });
  await assert.rejects(
    () => brain.turn({ messages: [{ role: "user", content: "hi" }], tools: [] }),
    (err) => {
      assert.match(err.message, /local-qwen4/);
      assert.ok(err.message.includes(baseUrl), err.message);
      assert.match(err.message, /fetch failed/i);
      assert.match(err.message, /ECONNREFUSED/i);
      assert.match(err.message, /Settings/);
      assert.equal(errorCode(err.message), "model");
      assert.ok(err.cause instanceof Error);
      return true;
    },
  );
});
