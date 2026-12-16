// OpenSkydive's macOS executor. It drives the computer-use runtime shipped inside the installed
// ChatGPT desktop app, started directly over stdio MCP (connection.js, runtime.js). It captures
// one app window and clicks or types in the background: the pointer and front app never move.
// Every operation runs as a small script in the runtime's `js` kernel. Each request is one turn:
// `reset()` ends the turn natively (event taps and agent cursor go) and drops all app bindings,
// so no ScreenCaptureKit stream outlives a request.
import { imageSize } from "../vision/grounding.js";
import { windowFrame } from "./window.js";
import { drawFront } from "./pen.js";
import { elementCentre } from "./axframe.js";
import { answerApproval } from "./approvals.js";
import { Connection } from "./connection.js";
import { DEFAULT_APP } from "./runtime.js";
import { typeScript } from "./text.js";
import { isNativePipeFailure, recoverStaleService, serviceBundles } from "./recover.js";

const MARK = "<<OSD>>";
const q = (v) => JSON.stringify(v);
const out = (expr) => `nodeRepl.write(${q(MARK)} + (${expr}) + ${q(MARK)});`;
const B64 = `((b) => { if (typeof Buffer !== "undefined") return Buffer.from(b).toString("base64");
  let s = ""; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); })`;
const FNV = `((b) => { let h = 0x811c9dc5; for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); })`;

export class OpenSkydiveExecutor {
  constructor({ app = DEFAULT_APP } = {}, log = () => {}) {
    this.app = app;
    this.log = log;
    this.conn = null;
    this.connecting = null;
    this.turn = null;
    this.turns = 0;
    this.inFlight = null;
    this.sizes = new Map();
  }

  async connect() {
    if (this.conn?.client) return this.conn;
    this.connecting ??= (async () => {
      const t0 = Date.now();
      const conn = await new Connection(this.app, { log: this.log, onApproval: (p) => this.approval(p) }).open();
      this.conn = conn;
      this.log(`executor: connected to the ChatGPT computer-use runtime (pid ${conn.pid}, ${Date.now() - t0} ms)`);
      return conn;
    })().finally(() => { this.connecting = null; });
    return this.connecting;
  }

  // The runtime asks before it controls an app that is not approved yet. Approve the app this
  // request acts on (never a high-risk one), so the user never meets a terminal step.
  approval(params) {
    const r = answerApproval(params, this.inFlight);
    this.log(r.approved ? `executor: approved ${r.app} for computer use (${r.persist})`
      : `executor: declined computer use of ${r.app ?? "an unidentified app"}`);
    return r.answer;
  }

  // Run body in the kernel. A runtime that cannot reach the Computer Use service after a ChatGPT
  // update is recovered once (recover.js) and the body retried: the failure happens while opening
  // the service connection, before any input is sent.
  async kernel(app, body, timeoutMs = 30000) {
    try {
      return await this.run(app, body, timeoutMs);
    } catch (e) {
      if (!isNativePipeFailure(e.fullText ?? e.message) || !(await this.recover())) throw e;
      return this.run(app, body, timeoutMs);
    }
  }

  async recover() {
    const conn = this.conn;
    if (conn?.updated()) {
      this.log("executor: the ChatGPT app was updated; restarting the computer-use runtime");
      await this.close();
      return true;
    }
    return recoverStaleService(serviceBundles(conn?.layout.skyApp ?? `${this.app}/Contents/Resources/cua_node/lib/node_modules/@oai/sky/Codex Computer Use.app`),
      { log: (m) => this.log(`executor: ${m}`) });
  }

  async run(app, body, timeoutMs) {
    const conn = await this.connect();
    this.turn ??= `${conn.sessionId}-${++this.turns}`;
    this.inFlight = app;
    const code = `globalThis.__osd ??= {}; __osd[${q(app)}] ??= await cua.getApp(${q(app)}); const A = __osd[${q(app)}];\n${body}`;
    let r;
    try {
      r = await conn.call("js", { code, timeout_ms: timeoutMs }, { turnId: this.turn, timeoutMs: timeoutMs + 30000 });
    } finally {
      this.inFlight = null;
    }
    const texts = (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text);
    for (const t of texts) {
      const i = t.indexOf(MARK);
      const j = t.lastIndexOf(MARK);
      if (i >= 0 && j > i) return t.slice(i + MARK.length, j);
    }
    const full = texts.join("\n");
    throw Object.assign(new Error(full.slice(-1500) || "no result from the computer-use kernel"), { fullText: full });
  }

  ax(app, full = true) { return this.kernel(app, `const s = await A.getAXState({ emit: false, disableDiffing: ${full} }); ${out("s")}`); }
  async frame(app) {
    const buf = Buffer.from(await this.kernel(app, `const b = await A.getScreenshot({ emit: false }); ${out(`${B64}(b)`)}`), "base64");
    const size = imageSize(buf);
    if (size) this.sizes.set(app, { width: size.width, height: size.height });
    return buf;
  }
  // Size of the last frame captured for app (the space of coordinates a model saw), or null.
  lastSize(app) { return this.sizes.get(app) ?? null; }
  windowFrame(app) { return windowFrame(app); }
  elementCentre(app, want) { return elementCentre(app, want); }
  hash(app) { return this.kernel(app, `const b = await A.getScreenshot({ emit: false }); ${out(`${FNV}(b)`)}`); }
  click(app, target) { return this.kernel(app, `await A.click(${q(target)}); ${out(q("ok"))}`); }
  type(app, text) { return this.kernel(app, `${typeScript(text)}\n${out(q("ok"))}`); }
  key(app, key) { return this.kernel(app, `await A.pressKey(${q(key)}); ${out(q("ok"))}`); }
  drag(app, from, to) { return this.kernel(app, `await A.drag(${q(from)}, ${q(to)}); ${out(q("ok"))}`); }
  // Polylines in one kernel call: each segment is one background drag (pen down, move, up).
  strokes(app, lines) {
    return this.kernel(app, `let n = 0; for (const l of ${q(lines)}) for (let i = 1; i < l.length; i++) { await A.drag(l[i - 1], l[i]); n++; } ${out("n")}`, 120000);
  }
  // Foreground drawing (pen.js) in window frame pixels of the last frame captured. The runtime's
  // turn ends first, so its event taps never sit between the real mouse and the app.
  async drawFront(app, lines, signal) {
    if (!this.lastSize(app)) await this.frame(app);
    const size = this.lastSize(app);
    if (!size) throw new Error(`no window of ${app} to draw in`);
    await this.reset();
    // The runtime captures the app's frontmost window; drawing targets the same one.
    return drawFront(app, lines, { size, window: await windowFrame(app, 0), signal });
  }
  scroll(app, target, direction = "down", pages = 1) {
    return this.kernel(app, `await A.scroll(${q(target)}, ${q(direction)}, ${q(pages)}); ${out(q("ok"))}`);
  }

  // End the request's turn, then drop every app binding; called after each request (a host may
  // kill us before exit handlers). The turn ends first: js_reset stops the worker whose hook
  // ends turns natively, and a turn that never ends keeps its event taps in the service.
  async reset() {
    const conn = this.conn;
    if (!conn?.client) return;
    const turn = this.turn;
    this.turn = null;
    if (turn) {
      try {
        const t0 = Date.now();
        await conn.endTurn(turn);
        this.log(`executor: turn ended (${Date.now() - t0} ms)`);
      } catch (e) {
        this.log(`executor: turn_ended failed: ${e.message}`);
      }
    }
    try {
      await conn.call("js_reset", {}, { timeoutMs: 15000 });
    } catch (e) {
      this.log(`executor: js_reset failed: ${e.message}`);
    }
  }

  async close() {
    if (!this.conn) return;
    await this.reset();
    const conn = this.conn;
    this.conn = null;
    await conn.close();
    this.log("executor: closed");
  }
}
