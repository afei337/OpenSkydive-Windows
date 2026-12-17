// OpenSkydive's own executor: the native helper (native/ on macOS, native-win/ on Windows), reached
// over a Unix socket or a named pipe with JSON lines (docs/native-executor.md, docs/windows-executor.md).
// Same methods as OpenSkydiveExecutor, so the engine, the agent and the HUD do not know which backend
// runs. The helper captures one app window and acts on it in the background; it never takes focus
// or moves the pointer, and answers `needs-focus: ...` or `permission: ...` instead. Every request ends with reset().
// On macOS the helper serves overlapping requests, so the Runtime runs requests on different apps at
// once (`concurrent`), keyed by the app's process (`laneKey`), and each one resets only its app.
import { NativeClient, ConnectionLost } from "./native/client.js";
import { DEFAULT_SOCKET, findHelper, helperCandidates, launchHelper } from "./native/helper.js";
import { drawFront } from "./pen.js";
import { drawFront as drawFrontWin } from "./pen-win.js";
import { AppNames } from "./native/apps.js";
import { scaleDown } from "./native/scale.js";
import { platform } from "../platform/index.js";

const READS = new Set(["ax", "frame", "hash", "window", "element"]);
const PID_TTL_MS = 10000;

export class NativeExecutor {
  constructor({ socket = DEFAULT_SOCKET, nativeApp, timeoutMs = 30000, launchWaitMs = 15000 } = {}, log = () => {}, deps = {}) {
    this.log = log;
    this.timeoutMs = timeoutMs;
    this.canDraw = deps.draw ?? platform.draw;
    this.sizes = new Map();
    this.windows = new Map(); // app -> window of the last frame captured ({x, y, width, height, id})
    this.names = deps.names ?? new AppNames(platform.appPath ? { winPaths: platform.appPath } : {});
    this.dumps = new Map(); // app -> last AX dump, whose indices the helper still holds
    this.scaleDown = deps.scaleDown ?? scaleDown;
    // The Windows helper is not verified with overlapping requests yet: it keeps one request at a time.
    this.concurrent = deps.concurrent ?? platform.name === "darwin";
    this.pids = new Map(); // app name -> {key, at}
    this.client = deps.client ?? new NativeClient({
      path: socket,
      log,
      launchWaitMs,
      launch: async () => {
        const app = (deps.findHelper ?? findHelper)(nativeApp);
        if (!app) throw new Error(`${platform.helperName} not found (looked in ${helperCandidates(nativeApp).join(", ")})`);
        this.log(`native: launching ${app}`);
        await (deps.launchHelper ?? ((p) => launchHelper(p, undefined, { socket })))(app);
      },
    });
  }

  // One op. Reads are retried once when the connection drops mid-call (the helper restarted);
  // actions are not, since the helper may already have performed them.
  async op(op, args = {}, timeoutMs = this.timeoutMs) {
    if (args.app) args = { ...args, app: await this.names.resolve(args.app) };
    try {
      return await this.client.call(op, args, { timeoutMs });
    } catch (e) {
      if (!(e instanceof ConnectionLost) || !READS.has(op)) throw e;
      this.log(`native: ${op} lost its connection; retrying once`);
      return this.client.call(op, args, { timeoutMs });
    }
  }

  async ax(app, full = true) {
    const text = (await this.op("ax", { app, full })).text;
    this.dumps.set(app, text); // the helper's element indices follow this snapshot until the next one
    return text;
  }

  // maxWidth caps the frame's width; the frame's size stays the space coordinate input is read in.
  async frame(app, { maxWidth } = {}) { return (await this.capture(app, false, maxWidth)).png; }

  // One frame plus its on-device OCR (Apple Vision): {png, width, height, window, text: [{text, x, y,
  // width, height, confidence}]} in the frame's pixels, which coordinate input then takes.
  async screenText(app) { return this.capture(app, true); }

  async capture(app, ocr = false, maxWidth) {
    const r = await this.op("frame", { app, ...(ocr && { ocr }), ...(maxWidth && { max_width: maxWidth }) });
    let png = Buffer.from(r.png, "base64");
    // A helper built before max_width returns the full frame: scale it here.
    if (maxWidth && r.width > maxWidth) {
      png = await this.scaleDown(png, maxWidth);
      r.height = Math.round((r.height * maxWidth) / r.width);
      r.width = maxWidth;
    }
    if (r.width && r.height) this.sizes.set(app, { width: r.width, height: r.height });
    if (r.window) this.windows.set(app, r.window);
    return { png, width: r.width, height: r.height, window: r.window, text: r.text ?? [] };
  }

  // Size of the last frame captured for app (the space of coordinates a model saw), or null.
  lastSize(app) { return this.sizes.get(app) ?? null; }

  async hash(app) { return String((await this.op("hash", { app })).hash); }

  // Pixels mean the window of the last frame the model saw: coordinate input names that window and
  // the frame's size, so the helper never maps them onto another window of the app (a note opened
  // in its own window while the main window sits behind).
  measured(app, point) {
    const w = Array.isArray(point) ? this.windows.get(app) : null;
    const size = this.lastSize(app);
    return w?.id && size ? { window: w.id, size } : {};
  }

  async click(app, target, { button, count, holdMs, modifiers } = {}) {
    await this.op("click", { app, target, ...(button && { button }), ...(count && { count }), ...(holdMs != null && { hold_ms: holdMs }), ...(modifiers && { modifiers }), ...this.measured(app, target) });
    return "ok";
  }

  async type(app, text) { await this.op("type", { app, text }, Math.max(this.timeoutMs, 50 * text.length)); return "ok"; }
  async key(app, key) { await this.op("key", { app, key }); return "ok"; }
  async drag(app, from, to, { modifiers } = {}) { await this.op("drag", { app, from, to, ...(modifiers && { modifiers }), ...this.measured(app, from) }); return "ok"; }

  // Polylines: each segment is one background drag. Returns the number of segments drawn.
  async strokes(app, lines) {
    let n = 0;
    for (const l of lines) for (let i = 1; i < l.length; i++) { await this.drag(app, l[i - 1], l[i]); n++; }
    return String(n);
  }

  async scroll(app, target, direction = "down", pages = 1) {
    await this.op("scroll", { app, target, direction, pages, ...this.measured(app, target) });
    return "ok";
  }

  // Main window in global screen points, or null (same shape as window.js).
  async windowFrame(app) {
    try {
      const r = await this.op("window", { app }, 5000);
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    } catch {
      return null;
    }
  }

  // Centre of an element in global screen points: `want` is an AX index, {index}, or a parsed AX
  // line ({id, text, label}, axframe.js parseAxLine). Null when the helper cannot find it.
  async elementCentre(app, want) {
    const index = typeof want === "number" ? want : want?.index;
    const args = Number.isInteger(index) ? { app, index } : { app, want: { id: want?.id, text: want?.text } };
    if (args.want && !args.want.id && !args.want.text) return null;
    try {
      const r = await this.op("element", args, 3000);
      return { point: [r.x, r.y], label: want?.label ?? r.label };
    } catch {
      return null;
    }
  }

  // Label of the element whose label is `text` or starts with it (one value, such as a timecode,
  // read without dumping the tree), or null. A helper before prefix matching finds only exact
  // labels: then the line of the last AX dump that carries `text` gives the element's index, and
  // the helper reads that element's live label.
  async elementLabel(app, text) {
    try {
      const r = await this.op("element", { app, want: { text } }, 3000);
      if (r.label && r.label !== text) return r.label;
    } catch { /* not found by its label */ }
    if (!this.dumps.has(app)) await this.ax(app).catch(() => null);
    const keys = [`Description: ${text}`, `Value: ${text}`];
    const line = (this.dumps.get(app) ?? "").split("\n").find((l) => keys.some((k) => l.includes(k)));
    const index = Number(line?.trim().split(" ")[0]);
    if (!Number.isInteger(index)) return null;
    try { return (await this.op("element", { app, index }, 3000)).label ?? null; } catch { return null; }
  }

  // Click the centre of the element whose id or text contains `text` (no tree dump needed).
  async clickText(app, text) {
    const c = await this.elementCentre(app, { text });
    if (!c) throw new Error(`no element "${text}" in ${app}`);
    const w = await this.op("window", { app }, 5000);
    await this.op("click", { app, target: [c.point[0] - w.x, c.point[1] - w.y], window: w.windowId, size: { width: w.width, height: w.height } });
    return "ok";
  }

  // Drag between two global screen points: the window's own point size is the coordinate space.
  async dragPoints(app, from, to, { modifiers } = {}) {
    const w = await this.op("window", { app }, 5000);
    const rel = (p) => [p[0] - w.x, p[1] - w.y];
    await this.op("drag", { app, from: rel(from), to: rel(to), window: w.windowId, size: { width: w.width, height: w.height }, ...(modifiers && { modifiers }) });
    return "ok";
  }

  // Drawing on a PencilKit canvas needs real mouse input in the foreground, which the helper never
  // does: pen.js draws (the one place that takes the front), in pixels of the last frame captured.
  async drawFront(app, lines, signal) {
    if (!this.canDraw) throw new Error("drawing is not available in this executor; nothing was drawn");
    if (!this.lastSize(app)) await this.frame(app);
    const size = this.lastSize(app);
    if (!size) throw new Error(`no window of ${app} to draw in`);
    await this.reset();
    // The window the model saw: a second window (a note opened on its own) is drawn in, not the largest.
    const window = this.windows.get(app) ?? (await this.windowFrame(app));
    if (platform.name === "win32") {
      return drawFrontWin(app, lines, {
        size, window, signal,
        call: (op, args, timeoutMs = 120000) => this.op(op, args, timeoutMs),
      });
    }
    return drawFront(app, lines, { size, window, signal });
  }

  // The lane of an app: its running process, so a name, a bundle id and a path of one app share a
  // lane. An app that is not running, or a helper without the pid op, keys on the name.
  async laneKey(app) {
    const name = String(app);
    const hit = this.pids.get(name);
    if (hit && Date.now() - hit.at < PID_TTL_MS) return hit.key;
    let key = name.toLowerCase();
    try {
      const { pid } = await this.client.call("pid", { app: await this.names.resolve(name) }, { timeoutMs: 3000 });
      if (pid > 0) {
        key = `pid:${pid}`;
        this.pids.set(name, { key, at: Date.now() });
      }
    } catch { /* an older helper or a name it does not know */ }
    return key;
  }

  // End of a request: drop the helper's element and window bindings, of `app` only when given (other
  // apps' requests may still run). Never launches the helper.
  async reset(app) {
    if (!this.client.connected) return;
    try {
      const args = app ? { app: await this.names.resolve(app) } : {};
      await this.client.call("reset", args, { timeoutMs: 5000, launch: false });
    } catch (e) {
      this.log(`native: reset failed: ${e.message}`);
    }
  }

  async close() {
    await this.reset();
    this.client.close();
    this.log("native: closed");
  }
}
