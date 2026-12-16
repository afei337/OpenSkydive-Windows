// What /health reports about the two models in play, for the command bar's status capsules:
//   mcp    the vision model behind the MCP tools (observe, act), the last MCP client that connected,
//          and its token quota and use (vision/meter.js).
//   agent  who decides the command bar's tasks: the attached MCP agent (kind "mcp", agent/channel.js)
//          or the built-in planner on a local model, a hosted chat model, or a streaming (realtime) model.
import { agentSettings } from "./agent/settings.js";

const LOOPBACK = /^https?:\/\/(127\.\d+\.\d+\.\d+|localhost|\[::1\])(:\d+)?(\/|$)/i;

export const isLocal = (p) => !p.realtime && LOOPBACK.test(p.baseUrl ?? "");

// Last client that sent an MCP initialize, from the body of an /mcp request.
export function noteClient(state, body) {
  const msgs = Array.isArray(body) ? body : body ? [body] : [];
  const info = msgs.find((m) => m?.method === "initialize")?.params?.clientInfo;
  if (info?.name) state.lastClient = { name: String(info.name).slice(0, 60), at: new Date().toISOString() };
}

export function modelStatus(rt, state = {}, channel = null) {
  const p = rt.cfg.provider;
  const meter = rt.engine?.vision?.provider?.meter;
  const mcp = { provider: p.name, model: p.model, local: isLocal(p), client: state.lastClient ?? null,
    tokens: meter ? meter.snapshot(isLocal(p)) : { used: null, quota: { kind: isLocal(p) ? "unlimited" : "unknown" } } };
  let wanted = rt.cfg.agent?.provider ?? p.name;
  let settings = rt.cfg.agent ?? {};
  try { settings = agentSettings(rt); wanted = settings.provider ?? wanted; } catch { /* keep the startup config */ }
  if (channel?.delegates(settings)) return { mcp, agent: { provider: "mcp", model: channel.label(), kind: "mcp" } };
  const a = rt.cfg.providers?.find((x) => x.name === wanted) ?? p;
  const kind = a.realtime ? "streaming" : isLocal(a) ? "local" : "hosted";
  return { mcp, agent: { provider: a.name, model: a.model, kind } };
}
