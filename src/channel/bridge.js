// The command-bar channel for Claude Code: a stdio MCP server that Claude Code starts as a
// development channel (`openskydive claude` launches such a session). It is a thin bridge to the
// app service, never a second executor:
//   service -> Claude   GET /channel/attach (SSE): each task or correction from the command bar
//                       becomes a `notifications/claude/channel` message with a run_id attribute
//   Claude -> service   observe, act, open_app and reply calls go to POST /channel/call
// Claude Code delivers channel messages only to sessions started with
// --dangerously-load-development-channels server:<name> (or --channels for an approved plugin).
// attach: false serves only the tools (Antigravity: its launcher holds the channel stream itself and
// sends each task as a new turn of the session, src/channel/antigravity.js).
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { randomUUID } from "node:crypto";
import { VERSION } from "../tools.js";
import { INSTRUCTIONS } from "./instructions.js";

export { INSTRUCTIONS };

export async function runBridge({ base = "http://127.0.0.1:18790", token = process.env.OPENSKYDIVE_TOKEN, attach = true, log = () => {} } = {}) {
  const headers = { ...(token && { authorization: `Bearer ${token}` }) };
  const server = new Server({ name: "openskydive", version: VERSION }, {
    capabilities: { tools: {}, experimental: { "claude/channel": {} } },
    instructions: INSTRUCTIONS,
  });
  const ctl = new AbortController();
  const bridgeId = randomUUID(); // one per bridge process: a reattach keeps it, a new session does not

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const r = await fetch(`${base}/channel/tools`, { headers, signal: ctl.signal });
    return { tools: (await r.json()).tools };
  });
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    try {
      const r = await fetch(`${base}/channel/call`, {
        method: "POST", headers: { ...headers, "content-type": "application/json" }, signal: ctl.signal,
        body: JSON.stringify({ name: req.params.name, arguments: req.params.arguments ?? {} }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      return { content: [{ type: "text", text: `openskydive service unreachable at ${base}: ${e.message}` }], isError: true };
    }
  });

  const push = (m) => server.notification({ method: "notifications/claude/channel", params: {
    content: m.type === "steer" ? `Correction for the task in progress:\n${m.text}` : m.text,
    meta: { run_id: String(m.run_id), kind: m.type, ...(m.thread_id && { thread_id: String(m.thread_id) }) },
  } });

  // Follow the service's channel stream for as long as the session lives; reattach after errors.
  const follow = async () => {
    while (!ctl.signal.aborted) {
      try {
        const v = server.getClientVersion();
        const client = encodeURIComponent(v ? `${v.name}/${v.version}` : "MCP agent");
        const model = process.env.OPENSKYDIVE_CLAUDE_MODEL?.trim();
        const mq = model ? `&model=${encodeURIComponent(model)}` : "";
        const r = await fetch(`${base}/channel/attach?client=${client}&bridge=${bridgeId}${mq}`, { headers: { ...headers, accept: "text/event-stream" }, signal: ctl.signal });
        if (r.ok) {
          log("attached");
          let buf = "";
          for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
            buf += chunk;
            let i;
            while ((i = buf.indexOf("\n\n")) >= 0) {
              const ev = buf.slice(0, i);
              buf = buf.slice(i + 2);
              const data = ev.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
              if (data) await push(JSON.parse(data)).catch((e) => log(`push failed: ${e.message}`));
            }
          }
        }
      } catch (e) { if (!ctl.signal.aborted) log(`channel: ${e.message}`); }
      await new Promise((ok) => setTimeout(ok, 500));
    }
  };

  server.oninitialized = () => { if (attach) follow(); };
  const stop = () => { ctl.abort(); process.exit(0); };
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, stop);
  process.stdin.on("close", stop);
  await server.connect(new StdioServerTransport());
}
