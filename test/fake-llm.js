// Fake OpenAI-compatible streaming server for tests. Each request takes the next scripted reply:
// an array of SSE delta objects (or { wait: ms }) streamed with `delayMs` between chunks.
import { createServer } from "node:http";

export const text = (content) => ({ choices: [{ delta: { content } }] });
export const call = (index, fields) => ({ choices: [{ delta: { tool_calls: [{ index, ...fields }] } }] });
export const finish = (reason) => ({ choices: [{ delta: {}, finish_reason: reason }] });

export function fakeLLM(replies, delayMs = 10) {
  const requests = [];
  const srv = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    const reply = replies[Math.min(requests.length - 1, replies.length - 1)];
    if (reply.status) { res.writeHead(reply.status, { "retry-after": String(reply.retryAfter ?? 0.05) }); res.end(reply.body ?? "busy"); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const r of reply) {
      if (res.destroyed) return;
      if (r.wait) { await new Promise((ok) => setTimeout(ok, r.wait)); continue; }
      res.write(`data: ${JSON.stringify(r)}\n\n`);
      await new Promise((ok) => setTimeout(ok, delayMs));
    }
    if (!res.destroyed) res.end("data: [DONE]\n\n");
  });
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok({
    srv, requests, url: `http://127.0.0.1:${srv.address().port}/v1`, close: () => { srv.closeAllConnections?.(); srv.close(); },
  })));
}

// Fake executor: records actions; `ax` returns a Calculator-like tree with the typed display.
export class FakeExecutor {
  constructor({ slowMs = 0 } = {}) { this.log = []; this.display = "0"; this.slowMs = slowMs; }
  async ax() { return `0 standard window Calculator\n\t7 text Description: Edit field, Value: ${this.display}\n\t17 button Description: 5, ID: Five`; }
  async frame() { return Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x30, 0x01, 0xcc, 0, 0, 0]); }
  lastSize() { return { width: 460, height: 816 }; }
  async windowFrame() { return { x: -1730, y: 719, width: 230, height: 408 }; }
  async elementCentre(app, want) { return want.id === "Five" ? { point: [-1642, 984], label: "5" } : null; }
  async hash() { return "h"; }
  async click(app, t) { this.log.push(["click", t]); }
  async type(app, s) { if (this.slowMs) await new Promise((ok) => setTimeout(ok, this.slowMs)); this.log.push(["type", s]); this.display = s; }
  async key(app, k) { this.log.push(["key", k]); if (k === "Escape") this.display = "0"; }
  async scroll() {}
}
