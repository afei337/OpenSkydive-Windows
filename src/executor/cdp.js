// Chromium DevTools Protocol (CDP) background input route for non-high-risk Electron apps on
// Windows (docs/windows-executor.md, docs/windows-input-spike.md). Drives the DOM purely in the
// background (`Input.dispatchMouseEvent`, `Input.insertText`, `Input.dispatchKeyEvent`;
// `Runtime.evaluate` read-only for DPR). Never drives high-risk apps (browsers, terminals,
// password managers) and never restarts a running app without user consent.
import { execFile } from "node:child_process";
import { HIGH_RISK } from "./approvals.js";
import { CdpSocket, httpJson } from "./cdp-ws.js";

const EXTRA_BLOCKED = new Set(["termius.exe"]);
const MOD_BITS = { alt: 1, opt: 1, option: 1, ctrl: 2, control: 2, super: 2, cmd: 2, command: 2, primary: 2, meta: 4, win: 4, windows: 4, shift: 8 };
const NAMED_KEYS = {
  return: ["Enter", "Enter", 13, "\r"], enter: ["Enter", "Enter", 13, "\r"],
  escape: ["Escape", "Escape", 27], esc: ["Escape", "Escape", 27],
  tab: ["Tab", "Tab", 9, "\t"], backspace: ["Backspace", "Backspace", 8], back_space: ["Backspace", "Backspace", 8],
  space: [" ", "Space", 32, " "], delete: ["Delete", "Delete", 46], del: ["Delete", "Delete", 46],
  insert: ["Insert", "Insert", 45], home: ["Home", "Home", 36], end: ["End", "End", 35],
  page_up: ["PageUp", "PageUp", 33], pageup: ["PageUp", "PageUp", 33],
  page_down: ["PageDown", "PageDown", 34], pagedown: ["PageDown", "PageDown", 34],
  left: ["ArrowLeft", "ArrowLeft", 37], up: ["ArrowUp", "ArrowUp", 38],
  right: ["ArrowRight", "ArrowRight", 39], down: ["ArrowDown", "ArrowDown", 40],
};

export function imageKey(app) {
  const s = String(app || "").trim().toLowerCase().split(/[\\/]/).pop();
  return s.endsWith(".exe") ? s : `${s}.exe`;
}

export function isHighRiskApp(app) {
  const raw = String(app || "").trim().toLowerCase();
  const img = imageKey(app);
  return HIGH_RISK.has(raw) || HIGH_RISK.has(img) || EXTRA_BLOCKED.has(img);
}

export function parseEnvPorts(raw = process.env.OPENSKYDIVE_CDP_PORTS || "") {
  const map = new Map();
  if (!raw.trim()) return map;
  if (raw.trim().startsWith("{")) {
    try {
      for (const [k, v] of Object.entries(JSON.parse(raw))) {
        if (Number(v) > 0) map.set(imageKey(k), Number(v));
      }
      return map;
    } catch { return map; }
  }
  for (const part of raw.split(",")) {
    const [k, v] = part.split("=").map((s) => s?.trim());
    if (k && Number(v) > 0) map.set(imageKey(k), Number(v));
  }
  return map;
}

export function parseKeySpec(spec) {
  const parts = String(spec || "").trim().split("+").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error("invalid-args: empty key spec");
  const last = parts.pop();
  let modifiers = 0;
  for (const m of parts) modifiers |= MOD_BITS[m.toLowerCase()] ?? 0;
  const low = last.toLowerCase();
  if (NAMED_KEYS[low]) {
    const [key, code, vk, text] = NAMED_KEYS[low];
    return { key, code, vk, text, modifiers };
  }
  if (/^f([1-9]|1\d|2[0-4])$/i.test(low)) {
    const n = Number(low.slice(1));
    return { key: `F${n}`, code: `F${n}`, vk: 111 + n, modifiers };
  }
  if (last.length === 1) {
    const upper = last.toUpperCase();
    const isLetter = upper >= "A" && upper <= "Z";
    const isDigit = upper >= "0" && upper <= "9";
    const vk = isLetter || isDigit ? upper.charCodeAt(0) : last.charCodeAt(0);
    const code = isLetter ? `Key${upper}` : isDigit ? `Digit${upper}` : "";
    return { key: last, code, vk, text: modifiers === 0 ? last : undefined, modifiers };
  }
  throw new Error(`invalid-args: unknown key: ${last}`);
}

function queryWin32Port(img) {
  return new Promise((resolve) => {
    const ps = `$p = Get-CimInstance Win32_Process -Filter "Name='${img.replace(/'/g, "")}'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match '--remote-debugging-port=(\\d+)' } | Select-Object -First 1; if ($p -and $p.CommandLine -match '--remote-debugging-port=(\\d+)') { $Matches[1] }`;
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true, timeout: 3000 }, (e, out) => {
      const n = Number(String(out || "").trim());
      resolve(!e && n > 0 && n < 65536 ? n : null);
    });
  });
}

export class CdpBridge {
  constructor(log = () => {}, deps = {}) {
    this.log = log;
    this.httpJson = deps.httpJson ?? httpJson;
    this.createSocket = deps.createSocket ?? ((url) => new CdpSocket(url));
    this.probePort = deps.probePort ?? (process.platform === "win32" ? queryWin32Port : async () => null);
    this.envPorts = deps.ports ? new Map(Object.entries(deps.ports).map(([k, v]) => [imageKey(k), Number(v)])) : null;
    this.cache = new Map(); // imageKey -> { port, at }
    this.sockets = new Map(); // port -> { ws, dpr }
  }

  async resolvePort(app) {
    if (isHighRiskApp(app)) return null;
    const img = imageKey(app);
    const configured = (this.envPorts ?? parseEnvPorts()).get(img);
    if (configured) return configured;
    const hit = this.cache.get(img);
    if (hit && Date.now() - hit.at < 5000) return hit.port;
    const port = await this.probePort(img);
    this.cache.set(img, { port, at: Date.now() });
    return port;
  }

  async session(port) {
    const cur = this.sockets.get(port);
    if (cur?.ws.connected) return cur;
    const list = await this.httpJson(`http://127.0.0.1:${port}/json/list`, 1500);
    const page = Array.isArray(list) && (list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) || list.find((t) => t.webSocketDebuggerUrl));
    if (!page?.webSocketDebuggerUrl) throw new Error(`CDP port ${port} has no page target`);
    const ws = this.createSocket(page.webSocketDebuggerUrl);
    await ws.connect();
    let dpr = 1;
    try {
      const r = await ws.send("Runtime.evaluate", { expression: "window.devicePixelRatio || 1", returnByValue: true }, 2000);
      if (Number(r?.result?.value) > 0) dpr = Number(r.result.value);
    } catch { /* default 1 */ }
    const s = { ws, dpr };
    this.sockets.set(port, s);
    return s;
  }

  // Try to execute a single input op over loopback CDP. Returns { ok: true, via: "cdp" } or null
  // when CDP is unavailable or inapplicable (caller falls through to the native helper).
  async tryOp(op, args, { scale } = {}) {
    if (isHighRiskApp(args.app)) return null;
    if ((op === "click" || op === "scroll") && !Array.isArray(args.target)) return null;
    const port = await this.resolvePort(args.app);
    if (!port) return null;
    try {
      const { ws, dpr } = await this.session(port);
      const ratio = scale || dpr || 1;
      const pt = (p) => [Math.round(p[0] / ratio), Math.round(p[1] / ratio)];
      if (op === "click") {
        const [x, y] = pt(args.target);
        const button = args.button || "left";
        const count = Math.max(1, Math.min(3, args.count || 1));
        const modifiers = (args.modifiers || []).reduce((a, m) => a | (MOD_BITS[String(m).toLowerCase()] ?? 0), 0);
        await ws.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
        for (let i = 1; i <= count; i++) {
          await ws.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount: i, modifiers });
          await ws.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount: i, modifiers });
        }
      } else if (op === "drag") {
        const [fx, fy] = pt(args.from);
        const [tx, ty] = pt(args.to);
        const modifiers = (args.modifiers || []).reduce((a, m) => a | (MOD_BITS[String(m).toLowerCase()] ?? 0), 0);
        await ws.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: fx, y: fy, modifiers });
        await ws.send("Input.dispatchMouseEvent", { type: "mousePressed", x: fx, y: fy, button: "left", clickCount: 1, modifiers });
        for (let i = 1; i <= 8; i++) {
          await ws.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(fx + (tx - fx) * i / 8), y: Math.round(fy + (ty - fy) * i / 8), button: "left", modifiers });
        }
        await ws.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: tx, y: ty, button: "left", clickCount: 1, modifiers });
      } else if (op === "scroll") {
        const [x, y] = pt(args.target);
        const step = Math.round(Math.abs(args.pages ?? 1) * 5 * 120);
        const d = args.direction || "down";
        const deltaX = d === "right" ? step : d === "left" ? -step : 0;
        const deltaY = d === "down" ? step : d === "up" ? -step : 0;
        await ws.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX, deltaY });
      } else if (op === "type") {
        for (const chunk of String(args.text || "").split(/(\n|\t)/)) {
          if (chunk === "\n") await this.sendKey(ws, parseKeySpec("Return"));
          else if (chunk === "\t") await this.sendKey(ws, parseKeySpec("Tab"));
          else if (chunk) await ws.send("Input.insertText", { text: chunk });
        }
      } else if (op === "key") {
        await this.sendKey(ws, parseKeySpec(args.key));
      } else {
        return null;
      }
      return { ok: true, via: "cdp" };
    } catch (e) {
      this.log(`cdp: ${args.app} ${op} fell back (${e.message})`);
      this.sockets.delete(port);
      return null;
    }
  }

  async sendKey(ws, k) {
    const base = { key: k.key, code: k.code || undefined, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers: k.modifiers };
    await ws.send("Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", ...base, ...(k.text && { text: k.text, unmodifiedText: k.text }) });
    await ws.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }

  close() {
    for (const s of this.sockets.values()) s.ws.close();
    this.sockets.clear();
  }
}
