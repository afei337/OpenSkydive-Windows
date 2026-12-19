// `openskydive mcp` joins the service's queue: while the service answers, its calls run there (one
// Runtime, one set of lanes for every agent); a refused connection runs the call in this process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { runStdio, refused } from "../src/stdio.js";
import { resolveHttpClient } from "../src/http.js";

// A service like src/http.js (same client and session resolution) whose Runtime is a recorder.
function fakeService(calls) {
  const sessions = new Map();
  const seen = {};
  const rt = { server: (client, owner) => {
    const { Server } = rtDeps;
    const s = new Server({ name: "openskydive", version: "t" }, { capabilities: { tools: {} } });
    s.setRequestHandler(rtDeps.CallToolRequestSchema, async (req) => {
      calls.push({ where: "service", name: req.params.name, client: s.getClientVersion()?.name ?? client, owner });
      return { content: [{ type: "text", text: "ran in the service" }] };
    });
    return s;
  } };
  return createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    const { client, sessionId } = resolveHttpClient(req, new URL(req.url, "http://x"), body, sessions, seen);
    if (sessionId) res.setHeader("mcp-session-id", sessionId);
    const sid = req.headers["mcp-session-id"];
    const server = rt.server(client, sid ? `session:${sid}` : null);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  });
}
const rtDeps = {
  ...(await import("@modelcontextprotocol/sdk/server/index.js")),
  ...(await import("@modelcontextprotocol/sdk/types.js")),
};

async function stdioClient(base, calls) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const local = () => ({
    call: async (name, args, client) => { calls.push({ where: "local", name, client }); return { content: [{ type: "text", text: "ran here" }] }; },
    executor: { close: async () => {} },
  });
  const logs = [];
  const s = await runStdio({ base, transport: b, local, log: (m) => logs.push(m) });
  const c = new Client({ name: "agent-x", version: "1" });
  await c.connect(a);
  return { c, s, logs };
}

test("stdio: calls go to the service while it answers, under the agent's own name", async () => {
  const calls = [];
  const http = fakeService(calls).listen(0, "127.0.0.1");
  await new Promise((ok) => http.once("listening", ok));
  const { c, s, logs } = await stdioClient(`http://127.0.0.1:${http.address().port}`, calls);
  const tools = await c.listTools();
  assert.deepEqual(tools.tools.map((t) => t.name), ["observe", "act"]);
  const r = await c.callTool({ name: "observe", arguments: { app: "Notes" } });
  assert.equal(r.content[0].text, "ran in the service");
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].where, calls[0].name, calls[0].client], ["service", "observe", "agent-x"]);
  assert.match(calls[0].owner, /^session:[0-9a-f-]{36}$/, "the proxy keeps its own MCP session, so its element indices stay its own");
  assert.match(logs.join("\n"), /calls go to the service/);
  await c.close(); await s.stop();
  http.closeAllConnections(); await new Promise((ok) => http.close(ok));
});

test("stdio: with the service down the call runs here, and the service takes over once it is back", async () => {
  const calls = [];
  const probe = createServer().listen(0, "127.0.0.1");
  await new Promise((ok) => probe.once("listening", ok));
  const port = probe.address().port;
  await new Promise((ok) => probe.close(ok));
  const { c, s, logs } = await stdioClient(`http://127.0.0.1:${port}`, calls);
  const r = await c.callTool({ name: "act", arguments: { app: "Notes", steps: [] } });
  assert.equal(r.content[0].text, "ran here");
  assert.match(logs.join("\n"), /not running: calls run in this process, one at a time host-wide/);
  const http = fakeService(calls).listen(port, "127.0.0.1");
  await new Promise((ok) => http.once("listening", ok));
  const r2 = await c.callTool({ name: "act", arguments: { app: "Notes", steps: [] } });
  assert.equal(r2.content[0].text, "ran in the service");
  assert.deepEqual(calls.map((x) => x.where), ["local", "service"]);
  await c.close(); await s.stop();
  http.closeAllConnections(); await new Promise((ok) => http.close(ok));
});

test("stdio: only a refused connection counts as 'nothing ran'", () => {
  const e = new TypeError("fetch failed");
  e.cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" });
  assert.equal(refused(e), true);
  assert.equal(refused(new Error("socket hang up")), false);
});
