import { test } from "node:test";
import assert from "node:assert/strict";
import { mcpLine } from "../src/mcplog.js";

const req = (ua) => ({ method: "POST", headers: ua ? { "user-agent": ua } : {}, socket: { remoteAddress: "127.0.0.1" } });

test("initialize names the client, peer and user agent", () => {
  const body = { jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "grokbot", version: "1" } } };
  assert.equal(mcpLine(req("curl/8.7.1"), body), "mcp initialize from 127.0.0.1 ua=curl/8.7.1 client=grokbot/1");
});

test("tools/call shows the tool name; batches list every method", () => {
  const body = [{ method: "notifications/initialized" }, { id: 2, method: "tools/call", params: { name: "act" } }];
  assert.equal(mcpLine(req(), body), "mcp notifications/initialized,tools/call:act from 127.0.0.1 ua=-");
});

test("a request without a body logs its HTTP method", () => {
  assert.equal(mcpLine(req("x"), undefined), "mcp POST from 127.0.0.1 ua=x");
});
