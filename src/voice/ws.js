// The smallest WebSocket the voice stream needs (RFC 6455), both ends: accept an upgrade from the apps
// (acceptWebSocket) and dial the account server for Mars Voice (connectWebSocket, with the device token in
// a header, which the platform WebSocket of Node 20 cannot send). Frames: text, binary, close, ping and
// fragmented messages; a client masks what it sends. The service has no other WebSocket use, so this avoids
// a dependency.
import { createHash, randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX = 4 * 1024 * 1024;

/** Reads and writes frames on an upgraded `socket`; `mask` for the client side. */
function wrap(socket, { mask = false, head = Buffer.alloc(0) } = {}) {
  socket.setNoDelay(true);
  const handlers = { message: () => {}, close: () => {} };
  let buf = Buffer.from(head), parts = [], partOp = 0, closed = false;

  const frame = (op, payload) => {
    const n = payload.length, m = mask ? 0x80 : 0;
    const head = n < 126 ? Buffer.from([0x80 | op, m | n]) : n < 65536 ? Buffer.from([0x80 | op, m | 126, n >> 8, n & 255])
      : Buffer.concat([Buffer.from([0x80 | op, m | 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
    let body = payload;
    if (mask) {
      const key = randomBytes(4);
      body = Buffer.from(payload);
      for (let i = 0; i < n; i++) body[i] ^= key[i & 3];
      body = Buffer.concat([key, body]);
    }
    if (!socket.destroyed) socket.write(Buffer.concat([head, body]));
  };
  const finish = () => { if (closed) return; closed = true; handlers.close(); };

  const read = () => {
    while (buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (len > MAX) { socket.destroy(); finish(); return; }
      const need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      const payload = Buffer.from(buf.subarray(need - len, need));
      if (masked) { const m = buf.subarray(off, off + 4); for (let i = 0; i < len; i++) payload[i] ^= m[i & 3]; }
      buf = buf.subarray(need);
      if (op === 8) { frame(8, Buffer.alloc(0)); socket.end(); finish(); return; }
      if (op === 9) { frame(10, payload); continue; }
      if (op === 10) continue;
      if (op !== 0) partOp = op;
      parts.push(payload);
      if (!fin) continue;
      const data = Buffer.concat(parts);
      parts = [];
      handlers.message(partOp === 1 ? data.toString("utf8") : data);
    }
  };
  socket.on("data", (chunk) => { buf = Buffer.concat([buf, chunk]); read(); });
  socket.on("close", finish);
  socket.on("error", finish);
  if (buf.length) setImmediate(read);

  return {
    send: (text) => frame(1, Buffer.from(text, "utf8")),
    sendBinary: (data) => frame(2, Buffer.isBuffer(data) ? data : Buffer.from(data)),
    close: () => { frame(8, Buffer.alloc(0)); socket.end(); finish(); },
    on: (event, fn) => { handlers[event] = fn; },
  };
}

/** Completes the handshake on `socket` and returns { send(text), sendBinary, close(), on(event, fn) } (message, close). */
export function acceptWebSocket(req, socket) {
  const key = req.headers["sec-websocket-key"];
  if (!key) { socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"); return null; }
  const accept = createHash("sha1").update(key + GUID).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  return wrap(socket);
}

/**
 * Dials `url` (ws: or wss:) with extra `headers`. Resolves with the same object as acceptWebSocket; rejects
 * with an Error carrying `status` and the server's `code` when the server answers the handshake with an
 * HTTP error (0 and "unreachable" when it cannot be reached).
 */
export function connectWebSocket(url, { headers = {}, timeoutMs = 10000 } = {}) {
  const u = new URL(url);
  const secure = u.protocol === "wss:";
  const key = randomBytes(16).toString("base64");
  return new Promise((resolve, reject) => {
    const fail = (status, code, message) => reject(Object.assign(new Error(message || code), { status, code }));
    const req = (secure ? httpsRequest : httpRequest)({
      host: u.hostname, port: u.port || (secure ? 443 : 80), path: u.pathname + u.search, method: "GET",
      headers: { ...headers, connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": key },
      timeout: timeoutMs,
    });
    req.on("upgrade", (res, socket, head) => {
      const expected = createHash("sha1").update(key + GUID).digest("base64");
      if (res.headers["sec-websocket-accept"] !== expected) { socket.destroy(); return fail(0, "bad_handshake", "bad WebSocket handshake"); }
      resolve(wrap(socket, { mask: true, head }));
    });
    req.on("response", (res) => {
      let text = "";
      res.on("data", (c) => { text += c; });
      res.on("end", () => {
        let body = {};
        try { body = JSON.parse(text); } catch { /* not JSON */ }
        fail(res.statusCode, body.error ?? `http_${res.statusCode}`, body.message);
      });
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", (e) => fail(0, "unreachable", e.message));
    req.end();
  });
}
