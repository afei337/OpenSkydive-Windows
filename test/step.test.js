import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { agentName } from "../src/step.js";
import { resolveHttpClient } from "../src/http.js";
import { Runtime } from "../src/tools.js";
import { RunManager } from "../src/agent/runs.js";
import { Engine } from "../src/engine.js";
import { FakeExecutor } from "./fake-llm.js";

test("agentName maps known client ids and leaves unknown ids as given", () => {
  assert.equal(agentName("claude-code/2.1.347"), "Claude Code");
  assert.equal(agentName("claude-code-channel"), "Claude Code");
  assert.equal(agentName("codex"), "Codex");
  assert.equal(agentName("grok-cli"), "Grok");
  assert.equal(agentName("grok-bot"), "Grok Bot");
  assert.equal(agentName("workbuddy"), "WorkBuddy");
  assert.equal(agentName("doubao"), "Doubao");
  assert.equal(agentName("dsh-mcp-client/0.0.1"), "DeepSeek");
  assert.equal(agentName("my-custom-agent"), "my-custom-agent");
  assert.equal(agentName("unknown"), "MCP Agent");
});

test("direct MCP act calls publish step events with distinct client names and screen points", async () => {
  const x = new FakeExecutor();
  x.windowFrame = async () => ({ x: 100, y: 200, width: 400, height: 300 });
  x.lastSize = () => ({ width: 400, height: 300 });
  const provider = { name: "fake", baseUrl: "http://127.0.0.1:9/v1", model: "m" };
  const rt = new Runtime({ provider, providers: [provider], agent: {}, executor: { backend: "native" }, logDir: mkdtempSync(join(tmpdir(), "osd-")), pollMs: 20 });
  rt.executor = x;
  rt.engine = new Engine(x, null, { pollMs: 20 });
  const runs = new RunManager(rt);
  const published = [];
  runs.subscribe((ev) => published.push(ev));

  const seen = {};
  const sessions = new Map();
  const srv = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    const { client, sessionId } = resolveHttpClient(req, url, body, sessions, seen);
    if (sessionId) res.setHeader("mcp-session-id", sessionId);
    const server = rt.server(client);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const mcpUrl = new URL(`http://127.0.0.1:${srv.address().port}/mcp`);

  const c1 = new Client({ name: "codex", version: "1.0" }, { capabilities: {} });
  const c2 = new Client({ name: "workbuddy", version: "2.0" }, { capabilities: {} });
  await c1.connect(new StreamableHTTPClientTransport(mcpUrl));
  await c2.connect(new StreamableHTTPClientTransport(mcpUrl));

  await Promise.all([
    c1.callTool({ name: "act", arguments: { app: "Calculator", steps: [{ click: [50, 60] }] } }),
    c2.callTool({ name: "act", arguments: { app: "Calculator", steps: [{ click: [200, 120] }] } }),
  ]);

  await c1.close();
  await c2.close();
  srv.closeAllConnections();
  srv.close();

  const steps = published.filter((e) => e.type === "step");
  assert.equal(steps.length, 2);
  const byAgent = new Map(steps.map((s) => [s.agent, s]));
  assert.deepEqual(byAgent.get("Codex")?.point, [150, 260]);
  assert.equal(byAgent.get("Codex")?.agent_id, "mcp:codex");
  assert.equal(byAgent.get("Codex")?.source, "mcp");
  assert.deepEqual(byAgent.get("WorkBuddy")?.point, [300, 320]);
  assert.equal(byAgent.get("WorkBuddy")?.agent_id, "mcp:workbuddy");
});
