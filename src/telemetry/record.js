// Usage-log records (docs/usage-log.md): built from an allowlist of named fields only. Nothing the
// user typed or said, nothing read from the screen, no error text, path or file name is ever copied
// into a record: errors become a code here, on the device, and the text is dropped.
import { randomUUID } from "node:crypto";

const MAX_PRIMITIVES = 50;
const MAX_APPS = 20;

// Error text -> code, first match wins. Order matters: an abort can mention a timeout.
const CODES = [
  ["aborted", /\b(aborted|interrupted|stopped by the user|cancell?ed|steered)\b/i],
  ["quota", /\b(402|plan_required|credits_exhausted|credits ran out|no active plan)\b/i],
  ["permission", /\b(accessibility|screen recording|not trusted|ax_trusted|permission|not allowed|denied|not approved|dropped the mouse events)\b|\b(screen-locked|no-desktop)\b/i],
  ["renumbered", /\belement indices may have changed\b/i],
  ["vision", /\b(vision could not|vision model|locate_click needs)\b/i],
  ["app_not_running", /\b(is not running|not found at|could not open|did not come to the front|no window of)\b|^open /i],
  ["timeout", /\b(timed? ?out|timeout)\b|\bnot met in \d+ ms/i],
  ["not_found", /\b(no element|not found|no such|is not on the app.s window|not on the canvas|not-found)\b/i],
  ["model", /\b(HTTP \d{3}|model|fetch failed|ENOTFOUND)\b/i],
  ["executor", /\b(native helper|computer-use runtime|helper not found|ECONNREFUSED|EPIPE|socket)\b|\bnative [\w-]+:/i],
  ["invalid_args", /\b(invalid-args|invalid args|must be|needs polylines|unknown step|unknown tool|not valid JSON|takes at most)\b/i],
];

export function errorCode(text) {
  const s = String(text ?? "");
  if (!s) return "other";
  for (const [code, re] of CODES) if (re.test(s)) return code;
  return "other";
}

// A bundle id or process name: a path keeps its last part without the extension; anything outside
// [a-z0-9._:-] after lowercasing reads `other`, so a window title or a sentence never passes.
export function appId(app) {
  if (app === undefined || app === null || app === "") return null;
  let s = String(app).trim().split(/[\\/]/).filter(Boolean).pop() ?? "";
  s = s.replace(/\.(app|lnk)$/i, "").toLowerCase().replace(/\s+/g, "-");
  return /^[a-z0-9._:-]{1,64}$/.test(s) ? s : "other";
}

const CLIENT_SOURCES = { resident: "resident", "claude-code-channel": "channel" };
export function sourceOf(client) {
  if (client === "agent") return "agent";
  if (CLIENT_SOURCES[client]) return CLIENT_SOURCES[client];
  const s = `mcp:${String(client ?? "unknown").toLowerCase().replace(/\s+/g, "-")}`;
  return /^[a-z0-9._:-]{1,64}$/.test(s) ? s : "mcp:other";
}

// The kind of one step, never its values.
export function primitive(step) {
  if (!step || typeof step !== "object") return "other";
  if ("click" in step || "locate_click" in step || "double_click" in step || "right_click" in step) return "click";
  if ("type" in step) return "type";
  if ("key" in step) return "key";
  if ("scroll" in step) return "scroll";
  if ("drag" in step) return "drag";
  if ("wait" in step || "until" in step || "wait_ms" in step) return "wait";
  if ("shift" in step) return "shift";
  if ("fill" in step) return "fill";
  if ("draw" in step || "strokes" in step) return "draw";
  if ("jianying" in step) return "jianying";
  if ("sheet" in step || Object.keys(step).some((k) => k.startsWith("sheet"))) return "sheet";
  return "other";
}

const base = (kind, at, ms, source, ok, error) => ({
  id: randomUUID(), kind, at: new Date(at).toISOString(), ms: Math.max(0, Math.round(ms)),
  source, ok: !!ok, error_code: ok ? null : errorCode(error),
});

// One observe, act or open_app. failed: the engine's {i, error, aborted} or null; error: thrown text.
export function actionRecord({ tool, app, steps, ok, failed = null, error = null, at, ms, client }) {
  const list = Array.isArray(steps) ? steps : [];
  const why = failed?.aborted ? "aborted" : failed?.error ?? error;
  return {
    ...base("action", at, ms, sourceOf(client), ok, why),
    tool: ["observe", "act", "open_app"].includes(tool) ? tool : "act",
    app: appId(app) ?? "other",
    steps: list.length,
    primitives: list.slice(0, MAX_PRIMITIVES).map(primitive),
    failed_step: ok || !Number.isInteger(failed?.i) ? null : failed.i,
  };
}

// `local`, `byok` or `hosted:<Mars model name, lowercased, spaces as dashes>`.
export function plannerOf(p) {
  const s = String(p ?? "byok").toLowerCase().replace(/\s+/g, "-");
  return /^(local|byok|hosted:[a-z0-9._-]{1,48})$/.test(s) ? s : "byok";
}

const OUTCOMES = ["done", "error", "stopped", "paused"];

// One built-in agent run: result is AgentRun.result ({ok, state, turns, tool_calls, ms}).
// id: the run's own id (its local trace file); trace: raw trajectory entries, rebuilt here from allowed fields.
export function runRecord({ result, message, apps = [], planner, at, id, trace }) {
  const paused = /^paused/.test(message ?? "");
  const outcome = paused ? "paused" : OUTCOMES.includes(result.state) ? result.state : result.ok ? "done" : "error";
  const ok = outcome === "done";
  const r = {
    ...base("run", at, result.ms ?? 0, "agent", ok, outcome === "stopped" ? "aborted" : message),
    outcome,
    turns: result.turns ?? 0,
    tool_calls: result.tool_calls ?? 0,
    apps: [...new Set(apps.map(appId).filter(Boolean))].slice(0, MAX_APPS),
    planner: plannerOf(planner),
  };
  if (UUID.test(id ?? "")) r.id = id;
  if (Array.isArray(trace)) r.trace = trajectory(trace);
  return r;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_TRACE = 200;
export const TRACE_TOOLS = ["observe", "click", "type_text", "press_key", "scroll", "wait_for", "open_app", "activate_app", "draw",
  "quit_app", "open_settings", "resize_bar", "change_settings", "product_docs"];
const int = (v) => Number.isFinite(v) ? Math.max(0, Math.round(v)) : null;

// Trajectory entries (docs/usage-log.md): turn {n, model_ms, first_token_ms, calls} and tool
// {n, tool, app, ok, error_code, ms}. Error text becomes a code; arguments and results are dropped.
export function trajectory(entries) {
  const out = [];
  for (const e of entries) {
    if (out.length >= MAX_TRACE) break;
    const n = int(e?.n);
    if (!n) continue; // turns count from 1; the server refuses a record with any other entry
    if (e.t === "turn") out.push({ t: "turn", n, model_ms: int(e.model_ms), first_token_ms: int(e.first_token_ms), calls: int(e.calls) ?? 0 });
    else if (e?.t === "tool") {
      out.push({ t: "tool", n, tool: TRACE_TOOLS.includes(e.tool) ? e.tool : "other", app: appId(e.app),
        ok: !!e.ok, error_code: e.ok ? null : errorCode(e.error), ms: int(e.ms) ?? 0 });
    }
  }
  return out;
}

export const EVENTS = ["install", "update", "launch", "permission", "sign_in"];
const flag = (v) => (typeof v === "boolean" ? v : null);

// One install-path event: name, from_version (update), and the executor's ax, screen and helper checks.
export function eventRecord({ name, at = Date.now(), from_version = null, ax = null, screen = null, helper = null }) {
  if (!EVENTS.includes(name)) throw new Error(`unknown event ${name}`);
  const bad = helper === false ? "executor" : ax === false || screen === false ? "permission" : null;
  const v = typeof from_version === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(from_version) ? from_version : null;
  return { ...base("event", at, 0, "app", !bad, bad), error_code: bad, name, from_version: name === "update" ? v : null,
    ax: flag(ax), screen: flag(screen), helper: flag(helper) };
}
