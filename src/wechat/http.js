// HTTP surface for the local WeChat reader: status, incremental messages, manual poll and SSE.
// All routes sit behind the service token check in src/http.js (localhost only).
const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

export function createWechatRoute(watcher) {
  const subs = new Set();
  watcher.on("messages", (messages, summary) => {
    const payload = JSON.stringify({ type: "wechat", count: messages.length, pending: summary?.pending ?? 0, messages });
    for (const res of subs) { try { res.write(`event: messages\ndata: ${payload}\n\n`); } catch {} }
  });
  const sse = (req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive" });
    res.write("retry: 5000\n\n");
    subs.add(res);
    const beat = setInterval(() => { try { res.write(": ping\n\n"); } catch {} }, 25000);
    beat.unref?.();
    req.on("close", () => { clearInterval(beat); subs.delete(res); });
  };
  return async function wechatRoute(req, res, url) {
    try {
      if (url.pathname === "/wechat/status" && req.method === "GET") return json(res, 200, watcher.status());
      if (url.pathname === "/wechat/events" && req.method === "GET") return sse(req, res);
      if (url.pathname === "/wechat/poll" && req.method === "POST") {
        const result = await watcher.poll();
        return json(res, result.ok ? 200 : 503, { ...result, status: watcher.status() });
      }
      if (url.pathname === "/wechat/messages" && req.method === "GET") {
        const mode = url.searchParams.get("mode") === "recent" ? "recent" : "new";
        const limit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit")) || 50));
        const conversation = url.searchParams.get("conversation") || null;
        const incomingOnly = /^(1|true|yes)$/i.test(url.searchParams.get("incomingOnly") || "");
        const poll = await watcher.poll().catch((e) => ({ ok: false, error: e.message }));
        const result = mode === "new"
          ? watcher.reader.drainNew({ limit, conversation, incomingOnly })
          : watcher.reader.readRecent({ limit, conversation, incomingOnly });
        return json(res, 200, { ok: true, mode, ...result, poll: { ok: poll.ok, newMessages: poll.newMessages ?? 0, error: poll.error ?? null }, status: watcher.status() });
      }
      return json(res, 404, { ok: false, error: "unknown wechat route" });
    } catch (e) {
      return json(res, 500, { ok: false, error: e.message });
    }
  };
}
