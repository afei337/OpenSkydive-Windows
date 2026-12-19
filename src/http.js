// The OpenSkydive app service: one local daemon that every agent connects to over MCP
// Streamable HTTP (http://127.0.0.1:<port>/mcp). Stateless per request; the Runtime (executor,
// vision provider, request queue) is shared, so agents never fight over the same window.
// The HUD drives the built-in agent through /agent, /agent/steer, /agent/stop and /events (SSE);
// an MCP agent that takes over its decisions attaches through /channel/* (agent/channel.js).
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Runtime, VERSION } from "./tools.js";
import { RunManager } from "./agent/runs.js";
import { agentRoute } from "./agent/http.js";
import { platform } from "./platform/index.js";
import { mcpLine } from "./mcplog.js";
import { modelStatus, noteClient } from "./status.js";
import { Account } from "./account/index.js";
import { UsageLog } from "./telemetry/usage.js";
import { deviceInfo } from "./telemetry/device.js";
import { startTraces, startLifecycle } from "./telemetry/wire.js";
import { Cloud } from "./account/cloud.js";
import { accountRoute, accountCallback } from "./account/routes.js";
import { VoiceModels } from "./voice/models.js";
import { voiceRoute, voiceUpgrade } from "./voice/routes.js";
import { doctorLines } from "./executor/native/doctor.js";
import { loadConfig } from "./config.js";
import { Vision } from "./vision/index.js";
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
  const rt = new Runtime(undefined, { desk: "front" }); // foreground requests hold the host-wide desk (desk.js)
  // The optional account (docs/account.md) before the runs, so its hosted model is a provider.
  rt.account = new Account({ cfg: rt.cfg, port, log: rt.log });
  rt.cloud = new Cloud(rt.account, { logDir: rt.cfg.logDir, version: VERSION, doctor: () => doctorLines(rt.cfg.executor) });
  // Local run traces (docs/run-traces.md); runs is set below, before the first run.
  let runs = null;
  const traces = startTraces(rt, { version: VERSION, lookup: (id) => runs?.runs.get(id) });
  // The usage log of a signed-in device (docs/usage-log.md): kinds and codes, never text.
  rt.usage = new UsageLog({
    account: rt.account, file: join(rt.cfg.logDir, "usage-queue.jsonl"), log: rt.log, traces, pending: join(rt.cfg.logDir, "usage-pending.jsonl"),
    device: deviceInfo({ version: VERSION, executor: rt.cfg.executor.backend }),
    deps: { everyMs: Number(process.env.OPENSKYDIVE_USAGE_FLUSH_MS) || undefined },
  });
  rt.account.usage = rt.usage;
  rt.usage.start();
  rt.account.orders.resume(); // a checkout still waiting from before a restart
  rt.account.refresh()
    .then(() => Promise.all([rt.cloud.pullMemory(), rt.cloud.pullSkills()]))
    .catch((e) => rt.log(`account: not refreshed: ${e.message}`));
  const skillsPollMs = Math.max(1000, Number(process.env.OPENSKYDIVE_SKILLS_POLL_MS) || 5 * 60_000);
  const skillsTimer = setInterval(() => {
    if (rt.account.token) rt.cloud.pullSkills().catch((e) => rt.log(`account: skills sync failed: ${e.message}`));
  }, skillsPollMs);
  skillsTimer.unref?.();
  runs = new RunManager(rt);
  if (traces) runs.subscribe((ev) => traces.event(ev));
  rt.lifecycle = startLifecycle(rt, { version: VERSION, check: () => doctorLines(rt.cfg.executor) });
  const voice = new VoiceModels({ dir: process.env.OPENSKYDIVE_VOICE_DIR || join(platform.stateDir(), "voice"), log: (m) => rt.log(m) });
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
        models: modelStatus(rt, seen, runs.channel), decider: runs.deciderInfo(), lanes: rt.lanes.detail(), ax_trusted: ax }));
      return;
    }
    if (url.pathname === "/account/callback" && req.method === "GET") return accountCallback(req, res, url, rt.account, rt.cloud);
    if (token && req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    if (url.pathname === "/config/reload" && req.method === "POST") {
      try {
        const fresh = loadConfig();
        Object.assign(rt.cfg, fresh);
        rt.engine.vision = new Vision(rt.cfg.provider);
        rt.log(`config reloaded: provider=${rt.cfg.provider.name} model=${rt.cfg.provider.model}`);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, provider: rt.cfg.provider.name, model: rt.cfg.provider.model, providers: rt.cfg.providers.map((p) => p.name) }));
      } catch (e) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
      return;
    }
    if (url.pathname === "/account" || url.pathname.startsWith("/account/")) return accountRoute(req, res, url, { account: rt.account, cloud: rt.cloud });
    if (url.pathname === "/events" || url.pathname.startsWith("/agent")) return agentRoute(req, res, url, runs);
    if (url.pathname === "/wechat" || url.pathname.startsWith("/wechat/")) return wechatRoute(req, res, url);
    if (url.pathname.startsWith("/channel/")) return runs.channel.route(req, res, url);
    if (url.pathname.startsWith("/voice/")) return voiceRoute(req, res, url, voice);
    if (url.pathname !== "/mcp") { res.writeHead(404).end(); return; }
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
      rt.log(mcpLine(req, body));
      noteClient(seen, body);
      const { client, sessionId } = resolveHttpClient(req, url, body, sessions, seen);
      if (sessionId) res.setHeader("mcp-session-id", sessionId);
      // The MCP session owns the element indices it read; without one, the client name does.
      const sid = req.headers["mcp-session-id"];
      const server = rt.server(client, typeof sid === "string" && sid ? `session:${sid}` : sessionId ? `session:${sessionId}` : null);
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

  http.on("upgrade", (req, socket) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const auth = req.headers.authorization ?? (url.searchParams.get("token") ? `Bearer ${url.searchParams.get("token")}` : undefined);
    if (token && auth !== `Bearer ${token}`) { socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n"); return; }
    if (!voiceUpgrade(req, socket, url, voice, (m) => rt.log(m), rt.account)) socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
  });
  http.listen(port, host, () => rt.log(`app: listening on http://${host}:${port}/mcp`));
  const stop = async () => { clearInterval(skillsTimer); voice.stop(); wechat.stop(); runs.active?.stop(); http.close(); await rt.executor.close(); process.exit(0); };
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, stop);
  return http;
}
