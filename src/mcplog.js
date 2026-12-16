// One log line per MCP HTTP request: JSON-RPC methods, peer address, user agent and, on initialize,
// the client's self-reported name. The HTTP service is stateless, so a tools/call carries no client
// name of its own; this line is what proves which client (and which host) sent each request.
export function mcpLine(req, body) {
  const msgs = Array.isArray(body) ? body : body ? [body] : [];
  const methods = msgs.map((m) => (m.method === "tools/call" ? `tools/call:${m.params?.name}` : m.method ?? "response"));
  const info = msgs.find((m) => m.method === "initialize")?.params?.clientInfo;
  const client = info ? ` client=${info.name}/${info.version ?? "?"}` : "";
  const ua = String(req.headers?.["user-agent"] ?? "-").slice(0, 60);
  return `mcp ${methods.join(",") || req.method} from ${req.socket?.remoteAddress ?? "?"} ua=${ua}${client}`;
}
