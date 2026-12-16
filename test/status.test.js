import { test } from "node:test";
import assert from "node:assert/strict";
import { modelStatus, noteClient, isLocal } from "../src/status.js";
import { TokenMeter } from "../src/vision/meter.js";

const local = { name: "local-qwen4", baseUrl: "http://127.0.0.1:8130/v1", model: "qwen4" };
const hosted = { name: "gateway", baseUrl: "https://api.example.com/v1", model: "vl-max" };
const live = { name: "gemini-live", realtime: "gemini-live", model: "gemini-3.1-flash-live-preview" };

test("loopback providers are local; hosted and realtime ones are not", () => {
  assert.equal(isLocal(local), true);
  assert.equal(isLocal({ baseUrl: "http://localhost:1234/v1" }), true);
  assert.equal(isLocal(hosted), false);
  assert.equal(isLocal(live), false);
});

test("meter reads rate-limit headers and reported usage", () => {
  const m = new TokenMeter();
  assert.deepEqual(m.snapshot(false), { used: null, quota: { kind: "unknown" } });
  m.headers(new Headers({ "x-ratelimit-remaining-tokens": "41200", "x-ratelimit-limit-tokens": "50000" }));
  m.usage({ prompt_tokens: 900, completion_tokens: 12 });
  m.usage({ total_tokens: 88 });
  m.usage(undefined);
  assert.deepEqual(m.snapshot(false), { used: 1000, quota: { kind: "remaining", remaining: 41200, limit: 50000 } });
  m.headers(new Headers({}));
  assert.equal(m.snapshot(false).quota.remaining, 41200);
  assert.deepEqual(m.snapshot(true).quota, { kind: "unlimited" });
});

test("model status names the MCP vision model, its last client and the agent planner", () => {
  const meter = new TokenMeter();
  const rt = { cfg: { provider: local, providers: [local, hosted, live], agent: { provider: "gemini-live" } },
    engine: { vision: { provider: { meter } } } };
  const seen = {};
  noteClient(seen, { jsonrpc: "2.0", method: "initialize", params: { clientInfo: { name: "claude-code", version: "2" } } });
  noteClient(seen, { jsonrpc: "2.0", method: "tools/call", params: { name: "observe" } });
  const s = modelStatus(rt, seen);
  assert.equal(s.mcp.model, "qwen4");
  assert.equal(s.mcp.client.name, "claude-code");
  assert.deepEqual(s.mcp.tokens, { used: null, quota: { kind: "unlimited" } });
  assert.deepEqual(s.agent, { provider: "gemini-live", model: "gemini-3.1-flash-live-preview", kind: "streaming" });
  rt.cfg.agent = { provider: "gateway" };
  assert.equal(modelStatus(rt).agent.kind, "hosted");
  rt.cfg.agent = {};
  assert.deepEqual(modelStatus(rt).agent, { provider: "local-qwen4", model: "qwen4", kind: "local" });
});
