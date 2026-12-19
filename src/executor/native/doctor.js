// `openskydive doctor` lines for both executor backends. The active one is marked; the other is
// still checked so a user can compare. The native check starts the helper in the background when
// it is not running, then reads an app through it. On macOS that app is the Finder, and the AX tree
// and window hash answer whether the helper holds Accessibility and Screen Recording (it never
// prompts by itself). On Windows the helper's health reply gives its desktop session and integrity
// level, and Explorer is read through UI Automation and window capture.
import { validate } from "../runtime.js";
import { NativeExecutor } from "../native.js";
import { resolveApiKey } from "../../config.js";
import { platform } from "../../platform/index.js";
import { DEFAULT_SOCKET, findHelper, helperCandidates } from "./helper.js";

export async function doctorLines(cfg, deps = {}) {
  const os = deps.platform ?? platform;
  const active = cfg.backend ?? (os.chatgpt ? "chatgpt" : "native");
  const tag = (b) => `executor[${b}${b === active ? ", active" : ""}]`;
  const lines = [];
  if (!os.chatgpt) {
    lines.push(`${tag("chatgpt")}  not available on this platform (it drives the ChatGPT app for macOS)`);
  } else {
    try {
      const l = (deps.validate ?? validate)(cfg.app);
      lines.push(`${tag("chatgpt")}  computer-use runtime found in ${l.app}`);
    } catch (e) {
      lines.push(`${tag("chatgpt")}  NOT READY: ${e.message}`);
    }
  }
  lines.push(...(await nativeLines(cfg, tag("native"), os, deps)));
  return lines;
}

async function nativeLines(cfg, tag, os, deps) {
  const socket = cfg.socket ?? (deps.platform ? os.defaultSocket() : DEFAULT_SOCKET);
  const present = deps.exists ?? os.socketPresent ?? (() => true);
  const app = (deps.findHelper ?? ((e) => findHelper(e, undefined, os)))(cfg.nativeApp);
  if (!app && !present(socket)) {
    return [`${tag}  NOT READY: ${os.helperName} not found (looked in ${helperCandidates(cfg.nativeApp, os).join(", ")})`];
  }
  const x = deps.executor ?? new NativeExecutor({ ...cfg, socket, timeoutMs: 10000 }, () => {});
  const out = [`${tag}  helper ${app ?? "(not found on disk; a running helper answers)"} at ${socket}`];
  try {
    let health;
    try {
      health = await x.client.call(os.name === "win32" ? "health" : "reset", {}, { timeoutMs: 10000 });
      out.push(`${tag}  helper answers${health.version ? ` (version ${health.version}, pid ${health.pid})` : ""}`);
    } catch (e) {
      out.push(`${tag}  NOT READY: ${e.message}`);
      return out;
    }
    if (os.name === "win32") {
      out.push(...sessionLines(tag, health));
      out.push(`${tag}  ui automation: ${await probe(() => x.ax(os.probeApp, false))}`);
      out.push(`${tag}  window capture: ${await probe(() => x.hash(os.probeApp))}`);
    } else {
      out.push(...screenLines(tag, await x.client.call("health", {}, { timeoutMs: 5000 }).catch(() => ({}))));
      out.push(`${tag}  accessibility: ${await probe(() => x.ax(os.probeApp, false))}`);
      out.push(`${tag}  screen recording: ${await probe(() => x.hash(os.probeApp))}`);
    }
  } finally {
    await x.close();
  }
  return out;
}

// The helper must sit on the user's interactive desktop at normal (medium) integrity.
export function sessionLines(tag, h) {
  const out = [];
  const session = h.session != null ? ` (session ${h.session})` : "";
  if (h.interactive === true) out.push(`${tag}  desktop session: interactive${session}`);
  else out.push(`${tag}  NOT READY: desktop session not interactive${session}; start the helper from the signed-in desktop, not from SSH or a service`);
  if (h.integrity === "medium") out.push(`${tag}  integrity: medium`);
  else if (h.integrity === "high" || h.integrity === "system") out.push(`${tag}  integrity: ${h.integrity} (elevated; users run at medium, where Windows blocks input into elevated windows: start it unelevated)`);
  else out.push(`${tag}  integrity: ${h.integrity ?? "unknown"}`);
  if (h.display === "off") out.push(`${tag}  NOT READY: the display is asleep; Windows then stops laying out Store and WinUI apps (Calculator, Paint) and their UI Automation tree shows only a title bar. Wake it (move the mouse or press a key) or turn display sleep off (powercfg /change monitor-timeout-ac 0)`);
  else if (h.display) out.push(`${tag}  display: ${h.display}`);
  return out;
}

// macOS: the helper's login session (health `session`). While the screen is locked or another user is
// switched in, observe and act answer `screen-locked: ...`; a helper older than that check omits it.
const SCREEN = {
  locked: "the screen is locked; unlock the Mac",
  "not-on-console": "this user's session is not on screen (another user is switched in)",
  "no-session": "the helper runs outside the signed-in desktop",
};
export function screenLines(tag, h) {
  if (!h?.session) return [];
  if (h.session === "active") return [`${tag}  screen: unlocked, session on screen`];
  return [`${tag}  NOT READY: ${SCREEN[h.session] ?? `session ${h.session}`}; observe and act answer screen-locked until then`];
}

async function probe(fn) {
  try {
    await fn();
    return "ok";
  } catch (e) {
    const err = e.native ?? e.message;
    if (/^(permission: no-desktop|screen-locked:)/.test(err)) return `NOT READY (${err})`;
    return /^permission:/.test(err) ? `NOT GRANTED (${err})` : `unknown (${err})`;
  }
}

export async function visionDoctorLine(provider, deps = {}) {
  const baseUrl = String(provider.baseUrl || "").replace(/\/+$/, "");
  let apiKey;
  try {
    apiKey = (deps.resolveApiKey ?? resolveApiKey)(provider);
  } catch (e) {
    return `vision    ${provider.name} API KEY ERROR: ${e.message}`;
  }
  const headers = apiKey ? { authorization: `Bearer ${apiKey}` } : {};
  try {
    const r = await (deps.fetch ?? fetch)(`${baseUrl}/models`, { headers, signal: AbortSignal.timeout(5000) });
    const note = r.status === 401 && !apiKey ? " (reachable, auth required)" : "";
    return `vision    ${provider.name} (${provider.model}, ${provider.convention}, stream=${provider.stream ?? true}) HTTP ${r.status}${note} at ${provider.baseUrl}`;
  } catch (e) {
    return `vision    ${provider.name} UNREACHABLE at ${provider.baseUrl}: ${e.message}`;
  }
}
