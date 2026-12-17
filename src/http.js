// The OpenSkydive app service: one local daemon that every agent connects to over MCP
// Streamable HTTP (http://127.0.0.1:<port>/mcp). Stateless per request; the Runtime (executor,
// vision provider, request queue) is shared, so agents never fight over the same window.
// The HUD drives the built-in agent through /agent, /agent/steer, /agent/stop and /events (SSE);
// an MCP agent that takes over its decisions attaches through /channel/* (agent/channel.js).
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Runtime, VERSION } from "./tools.js";
import { RunManager } from "./agent/runs.js";
import { agentRoute } from "./agent/http.js";
import { loadConfig } from "./config.js";
import { Vision } from "./vision/index.js";
import { platform } from "./platform/index.js";
import { mcpLine } from "./mcplog.js";
import { modelStatus, noteClient } from "./status.js";
import { WechatWatcher } from "./wechat/index.js";
import { createWechatRoute } from "./wechat/http.js";

const GENERIC_UA = /^(node|undici|curl|python|axios|got|fetch|mozilla)/i;

// Recover the MCP client name for a stateless HTTP request: explicit header/query, the session id
// issued on initialize, a non-generic User-Agent token, or the most recent initialize client.
export function resolveHttpClient(req, url, body, sessions, seen) {
  const msgs = Array.isArray(body) ? body : body ? [body] : [];
  const initName = msgs.find((m) => m?.method === "initialize")?.params?.clientInfo?.name;
  const header = req.headers["x-openskydive-client"] ?? url.searchParams.get("client");
  if (typeof header === "string" && header.trim()) return { client: header.trim().slice(0, 60), sessionId: null };
  if (initName) {
    const client = String(initName).trim().slice(0, 60);
    const sid = randomUUID();
    sessions.set(sid, client);
    if (sessions.size > 200) sessions.delete(sessions.keys().next().value);
    return { client, sessionId: sid };
  }
  const sid = req.headers["mcp-session-id"];
  if (typeof sid === "string" && sessions.has(sid)) return { client: sessions.get(sid), sessionId: null };
  const ua = String(req.headers["user-agent"] ?? "").trim();
  const token = ua.split(/[\s(]/)[0];
  if (token && !GENERIC_UA.test(token)) return { client: token.slice(0, 60), sessionId: null };
  return { client: seen.lastClient?.name ?? "unknown", sessionId: null };
}

export function serve({ port = 18790, host = "127.0.0.1", token = process.env.OPENSKYDIVE_TOKEN } = {}) {
  const rt = new Runtime();
  const runs = new RunManager(rt);
  const wechat = new WechatWatcher(rt.cfg);
  rt.wechat = wechat;
  const wechatRoute = createWechatRoute(wechat);
  if (wechat.enabled) {
    wechat.on("messages", (messages, summary) => {
      const conversations = [...new Set(messages.map((m) => m.conversation))].slice(0, 5);
      runs.publish({ type: "wechat", count: messages.length, conversations, pending: summary?.pending ?? 0 });
    });
    wechat.start();
  }
  const started = new Date().toISOString();
  const seen = {};
  const sessions = new Map();

  const http = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === "/health") {
      const ax = await platform.axTrusted();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name: "openskydive", version: VERSION, started, provider: rt.cfg.provider.name, model: rt.cfg.provider.model,
        agent: { provider: rt.cfg.agent?.provider ?? rt.cfg.provider.name, active_run: runs.active && !runs.active.result ? runs.active.id : null },
        models: modelStatus(rt, seen, runs.channel), decider: runs.deciderInfo(), ax_trusted: ax }));
      return;
    }
    if (token && req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    if (url.pathname === "/config/reload" && req.method === "POST") {
      try {
        const cfg = loadConfig();
        rt.cfg = cfg;
        rt.engine.vision = new Vision(cfg.provider);
        rt.log(`config reloaded: provider=${cfg.provider.name} model=${cfg.provider.model}`);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, provider: cfg.provider.name, model: cfg.provider.model, providers: cfg.providers.map((p) => p.name) }));
      } catch (e) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
      return;
    }
    if (url.pathname === "/events" || url.pathname.startsWith("/agent")) return agentRoute(req, res, url, runs);
    if (url.pathname === "/wechat" || url.pathname.startsWith("/wechat/")) return wechatRoute(req, res, url);
    if (url.pathname.startsWith("/channel/")) return runs.channel.route(req, res, url);
    if (url.pathname !== "/mcp") { res.writeHead(404).end(); return; }
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
      rt.log(mcpLine(req, body));
      noteClient(seen, body);
      const { client, sessionId } = resolveHttpClient(req, url, body, sessions, seen);
      if (sessionId) res.setHeader("mcp-session-id", sessionId);
      const server = rt.server(client);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { transport.close(); server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      rt.log(`http error ${e.message}`);
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: e.message }, id: null }));
    }
  });

  http.listen(port, host, () => rt.log(`app: listening on http://${host}:${port}/mcp`));
  const stop = async () => { wechat.stop(); runs.active?.stop(); http.close(); await rt.executor.close(); process.exit(0); };
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, stop);
  return http;
}
