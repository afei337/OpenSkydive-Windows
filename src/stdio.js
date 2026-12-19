// `openskydive mcp`: the stdio MCP server for agents without HTTP MCP. It is a client of the app
// service whenever the service answers, so every agent shares the service's one Runtime and its
// lanes (lanes.js): a stdio agent and an HTTP agent never type into one app or draw at the same time.
// Only a call the service refused to connect (nothing ran there) runs in this process, on a
// stand-alone Runtime that runs one request at a time host-wide (desk "all", desk.js). The next call
// tries the service again, so a restarted service takes over at once.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { TOOLS, VERSION } from "./tools.js";

const CALL_TIMEOUT_MS = 15 * 60_000; // a plan may wait for its lane, then run for minutes

// Connection refused: the service is not listening, so the request never reached it.
export const refused = (e) => [e, e?.cause, e?.cause?.cause].some((x) => x?.code === "ECONNREFUSED" || /ECONNREFUSED/.test(x?.message ?? ""));

// The stdio server. deps (tests): {local()} builds the stand-alone Runtime; {transport} replaces stdio.
export async function runStdio({ base = "http://127.0.0.1:18790", token = process.env.OPENSKYDIVE_TOKEN, log = () => {}, local, transport } = {}) {
  const server = new Server({ name: "openskydive", version: VERSION }, { capabilities: { tools: {} } });
  let remote = null; // Client of the service, while it answers
  let rt = null; // the stand-alone Runtime, built on first need
  let mode = null;
  const say = (m) => { if (m !== mode) log(m); mode = m; };
  const clientName = () => server.getClientVersion()?.name ?? "stdio";

  const service = async () => {
    if (remote) return remote;
    const c = new Client({ name: clientName(), version: server.getClientVersion()?.version ?? VERSION });
    const headers = token ? { authorization: `Bearer ${token}` } : {};
    try {
      await c.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), { requestInit: { headers } }));
    } catch (e) {
      c.close().catch(() => {});
      if (refused(e)) return null;
      e.connecting = true;
      throw e;
    }
    remote = c;
    return c;
  };

  const runLocal = async (name, args, signal) => {
    say(`the service at ${base} is not running: calls run in this process, one at a time host-wide`);
    rt ??= local ? local() : new (await import("./tools.js")).Runtime(undefined, { desk: "all" });
    return rt.call(name, args, clientName(), { queued: signal });
  };

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    const { name, arguments: args = {} } = req.params;
    try {
      const c = await service();
      if (!c) return await runLocal(name, args, extra.signal);
      say(`calls go to the service at ${base}`);
      return await c.callTool({ name, arguments: args }, undefined, { signal: extra.signal, timeout: CALL_TIMEOUT_MS, resetTimeoutOnProgress: true });
    } catch (e) {
      const was = remote;
      remote = null;
      was?.close().catch(() => {});
      if (refused(e)) return runLocal(name, args, extra.signal);
      if (e.connecting) return { content: [{ type: "text", text: `openskydive ${name} failed: the service at ${base} did not accept the connection (${e.message}); nothing ran` }], isError: true };
      // The service may have acted before the connection broke: say so instead of running it again here.
      return { content: [{ type: "text", text: `openskydive ${name} failed: ${e.message} (the service at ${base} may have run part of it; observe before retrying)` }], isError: true };
    }
  });

  const stop = async () => {
    await remote?.close().catch(() => {});
    await rt?.executor.close();
  };
  await server.connect(transport ?? new StdioServerTransport());
  return { server, stop };
}
