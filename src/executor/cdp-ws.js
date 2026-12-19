// Minimal zero-dependency RFC 6455 WebSocket client and loopback HTTP JSON helper for CDP
// (Chromium DevTools Protocol). Strictly loopback (127.0.0.1 / ::1 / localhost) only.
import { createConnection } from "node:net";
import { randomBytes } from "node:crypto";
import { get as httpGet } from "node:http";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function assertLoopback(url) {
  const u = typeof url === "string" ? new URL(url) : url;
  if (!LOOPBACK.has(u.hostname)) throw new Error(`CDP refuses non-loopback host: ${u.hostname}`);
  return u;
}

export function httpJson(url, timeoutMs = 1500) {
  const u = assertLoopback(url);
  return new Promise((resolve, reject) => {
    const req = httpGet(u, { timeout: timeoutMs }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(new Error(`CDP bad JSON: ${e.message}`)); }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("CDP HTTP timeout")); });
  });
}

export class CdpSocket {
  constructor(url) {
    this.url = assertLoopback(url);
    this.sock = null;
    this.buf = Buffer.alloc(0);
    this.nextId = 0;
    this.pending = new Map();
  }

  get connected() { return !!this.sock && !this.sock.destroyed; }

  connect(timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
      const key = randomBytes(16).toString("base64");
      const sock = createConnection({ host: this.url.hostname, port: Number(this.url.port) });
      this.sock = sock;
      let upgraded = false;
      const timer = setTimeout(() => { sock.destroy(); reject(new Error("CDP WS connect timeout")); }, timeoutMs);
      sock.once("error", (e) => { clearTimeout(timer); reject(e); });
      sock.once("connect", () => {
        const path = this.url.pathname + this.url.search;
        sock.write(
          `GET ${path} HTTP/1.1\r\nHost: ${this.url.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
        );
      });
      sock.on("data", (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk]);
        if (!upgraded) {
          const idx = this.buf.indexOf("\r\n\r\n");
          if (idx < 0) return;
          const head = this.buf.subarray(0, idx).toString("utf8");
          this.buf = this.buf.subarray(idx + 4);
          if (!head.startsWith("HTTP/1.1 101")) {
            clearTimeout(timer);
            sock.destroy();
            return reject(new Error(`CDP WS upgrade failed: ${head.split("\r\n")[0]}`));
          }
          upgraded = true;
          clearTimeout(timer);
          resolve();
        }
        this.drain();
      });
      sock.on("close", () => {
        for (const p of this.pending.values()) p.reject(new Error("CDP socket closed"));
        this.pending.clear();
      });
    });
  }

  drain() {
    while (this.buf.length >= 2) {
      const opcode = this.buf[0] & 0x0f;
      const masked = (this.buf[1] & 0x80) !== 0;
      let len = this.buf[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (masked) off += 4;
      if (this.buf.length < off + len) return;
      let payload = this.buf.subarray(off, off + len);
      if (masked) {
        const mask = this.buf.subarray(off - 4, off);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }
      this.buf = this.buf.subarray(off + len);
      if (opcode === 0x08) { this.sock.end(); return; }
      if (opcode === 0x09) { this.sendFrame(0x0a, payload); continue; }
      if (opcode === 0x01) {
        try {
          const msg = JSON.parse(payload.toString("utf8"));
          const p = msg.id && this.pending.get(msg.id);
          if (p) {
            this.pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
            else p.resolve(msg.result);
          }
        } catch { /* ignore non-JSON frames */ }
      }
    }
  }

  sendFrame(opcode, payload) {
    const mask = randomBytes(4);
    const len = payload.length;
    let head;
    if (len < 126) {
      head = Buffer.alloc(6); head[0] = 0x80 | opcode; head[1] = 0x80 | len; mask.copy(head, 2);
    } else if (len < 65536) {
      head = Buffer.alloc(8); head[0] = 0x80 | opcode; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); mask.copy(head, 4);
    } else {
      head = Buffer.alloc(14); head[0] = 0x80 | opcode; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2); mask.copy(head, 10);
    }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
    this.sock.write(Buffer.concat([head, masked]));
  }

  send(method, params = {}, timeoutMs = 8000) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} timeout`)); }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(t); resolve(v); },
        reject: (e) => { clearTimeout(t); reject(e); },
      });
      this.sendFrame(0x01, Buffer.from(JSON.stringify({ id, method, params }), "utf8"));
    });
  }

  close() { try { this.sock?.destroy(); } catch { /* ignore */ } }
}
