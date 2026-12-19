// A fake native helper for unit tests: a Unix socket server (a named pipe on Windows) speaking the
// JSON-lines protocol of docs/native-executor.md. `handlers[op](req, conn)` returns the reply fields, throws to answer
// {ok:false, error}, or returns NO_REPLY to stay silent. Every request is recorded in `seen`.
import { createServer } from "node:net";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const NO_REPLY = Symbol("no reply");

export function socketPath() {
  if (process.platform === "win32") return `\\\\.\\pipe\\osdn-${process.pid}-${randomBytes(6).toString("hex")}`;
  return join(mkdtempSync(join(tmpdir(), "osdn-")), "n.sock");
}

// 1x1 transparent PNG.
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

export const DEFAULTS = {
  ax: () => ({ text: 'Window: "Calculator", App: Calculator.\n0 standard window Calculator, ID: main\n\t17 button Description: 5, ID: Five' }),
  frame: () => ({ png: PNG.toString("base64"), width: 1, height: 1, scale: 2, window: 42 }),
  hash: () => ({ hash: "abc123" }),
  click: () => ({}), drag: () => ({}), scroll: () => ({}), type: () => ({}), key: () => ({}), reset: () => ({}),
  window: () => ({ x: 10, y: 20, width: 300, height: 400 }),
  element: () => ({ x: 55, y: 66 }),
};

export async function fakeHelper(path, handlers = {}) {
  const h = { ...DEFAULTS, ...handlers };
  const seen = [];
  const conns = new Set();
  const server = createServer((c) => {
    conns.add(c);
    c.on("close", () => conns.delete(c));
    let buf = "";
    c.setEncoding("utf8");
    c.on("data", async (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const req = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        seen.push(req);
        let reply;
        try {
          const fn = h[req.op];
          if (!fn) throw new Error(`unknown op ${req.op}`);
          const r = await fn(req, c);
          if (r === NO_REPLY) continue;
          reply = { id: req.id, ok: true, ...r };
        } catch (e) {
          reply = { id: req.id, ok: false, error: e.message, ...(e.code && { code: e.code }) };
        }
        if (!c.destroyed) c.write(`${JSON.stringify(reply)}\n`);
      }
    });
  });
  await new Promise((ok, fail) => { server.once("error", fail); server.listen(path, ok); });
  return {
    seen,
    ops: () => seen.map((r) => r.op),
    dropAll: () => { for (const c of conns) c.destroy(); },
    close: () => new Promise((ok) => { for (const c of conns) c.destroy(); server.close(() => ok()); }),
  };
}
