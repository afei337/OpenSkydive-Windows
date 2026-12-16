// Shared step-event enrichment for the HUD's agent cursors: maps raw client/model ids to
// friendly display names and resolves step targets (pixel or AX element) to global screen points.
import { toScreen } from "./executor/window.js";
import { parseAxLine } from "./executor/axframe.js";

const AGENT_NAMES = new Map([
  ["claude-code", "Claude Code"],
  ["claude-code-channel", "Claude Code"],
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["codex-cli", "Codex"],
  ["openai-codex", "Codex"],
  ["grok", "Grok"],
  ["grok-cli", "Grok"],
  ["grok-bot", "Grok Bot"],
  ["workbuddy", "WorkBuddy"],
  ["work-buddy", "WorkBuddy"],
  ["doubao", "Doubao"],
  ["doubao-work", "Doubao"],
  ["dsh", "DeepSeek"],
  ["dsh-mcp-client", "DeepSeek"],
  ["deepseek-harness", "DeepSeek"],
  ["antigravity", "Antigravity"],
  ["agy", "Antigravity"],
  ["cursor", "Cursor"],
]);

// Map a raw client id (with optional /version) to a friendly display name; unknown ids stay as given.
export function agentName(raw) {
  const s = String(raw ?? "").trim();
  if (!s || s === "unknown") return "MCP Agent";
  const lower = s.toLowerCase();
  const base = lower.split("/")[0].trim();
  return AGENT_NAMES.get(lower) ?? AGENT_NAMES.get(base) ?? s;
}

// Resolve a plan step into a HUD step event in global screen points: pixel targets convert through
// the window frame; element targets use their AX label and centre when Accessibility can reach them.
export async function resolveStep(x, latestAx, { app, action, point, size, label }) {
  const idx = /^element (\d+)$/.exec(label ?? "")?.[1];
  const line = idx && new RegExp(`^\\s*${idx} (.*)$`, "m").exec(latestAx ?? "")?.[1];
  const el = line ? parseAxLine(line) : null;
  const [frame, centre] = await Promise.all([
    x.windowFrame?.(app).catch(() => null),
    el ? x.elementCentre?.(app, el).catch(() => null) : null,
  ]);
  if (el) label = el.label;
  let sz = size ?? (point ? x.lastSize?.(app) : null);
  if (point && !sz) sz = await x.frame?.(app).then(() => x.lastSize?.(app)).catch(() => null);
  const screen = centre?.point ?? toScreen(point, sz, frame);
  return {
    type: "step",
    app,
    action,
    ...(screen && { point: screen, x: screen[0], y: screen[1] }),
    ...(label && { label }),
    ...(frame && { window_frame: { x: frame.x, y: frame.y, width: frame.width, height: frame.height } }),
  };
}
