// `openskydive claude`: start the interactive Claude Code session that decides the command bar's
// tasks. It loads only this project's channel bridge (no other MCP servers), allows its tools
// without prompts, and runs in its own folder so no project instructions slow its first turn.
// Lean by default (SLIM): no user or project settings (so no hooks, plugins, CLAUDE.md, auto
// memory or advisor), no skills, no built-in tools and a short system prompt. A full Claude Code
// session on this host sends about 42K tokens before the first task and runs prompt and tool hooks
// on every step; the lean one sends about 4K. agent.claudeFull: true (or
// OPENSKYDIVE_CLAUDE_FULL=1) keeps the full session.
// Claude Code asks once per start to confirm the development channel; answer it in the terminal.
// `openskydive claude --args` only writes the config and prints the flags, shell-quoted, for a
// launcher that picks the account itself:
//   limit-resume launch --cwd ~/.local/state/openskydive/claude --claude-args "$(openskydive claude --args)" --prompt ...
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { platform } from "../platform/index.js";
import { loadConfig } from "../config.js";

const BIN = resolve(fileURLToPath(new URL("../../bin/openskydive.js", import.meta.url)));
export const SERVER = "openskydive";
export const ALLOWED = ["observe", "act", "open_app", "open_settings", "reply"].map((t) => `mcp__${SERVER}__${t}`);

// The value of --<flag> in extra (as "--flag v" or "--flag=v"), or "".
export function extractFlag(extra = [], flag) {
  for (let i = 0; i < extra.length; i++) {
    if (extra[i] === `--${flag}` && extra[i + 1]) return extra[i + 1];
    if (typeof extra[i] === "string" && extra[i].startsWith(`--${flag}=`)) return extra[i].slice(flag.length + 3);
  }
  return "";
}

export const extractModel = (extra = []) => extractFlag(extra, "model");

export function configuredClaudeModel(env = process.env) {
  if (env.OPENSKYDIVE_CLAUDE_MODEL) return env.OPENSKYDIVE_CLAUDE_MODEL.trim();
  try { return String(loadConfig(env).agent?.claudeModel ?? "").trim(); } catch { return ""; }
}

// Reasoning effort of the deciding session: agent.claudeEffort (or OPENSKYDIVE_CLAUDE_EFFORT), low by
// default (founder 2026-12-16: Opus at its default effort took 12.5 s per Calculator task). "default"
// passes no --effort, so Claude Code's own default applies.
export function configuredClaudeEffort(env = process.env) {
  if (env.OPENSKYDIVE_CLAUDE_EFFORT) return env.OPENSKYDIVE_CLAUDE_EFFORT.trim();
  try { return String(loadConfig(env).agent?.claudeEffort ?? "low").trim(); } catch { return "low"; }
}

export const SYSTEM_PROMPT = "You are the OpenSkydive command-bar decider on the user's Mac. The openskydive server's instructions say how to work, and its tools are the only ones you have. Act at once: no preamble and no plan written out; keep text to the final reply. Tasks arrive as <channel> messages, and the tools may connect a few seconds after start: until a task arrives, answer in one short line, and never write a tool call as text.";

export function configuredFull(env = process.env) {
  if (env.OPENSKYDIVE_CLAUDE_FULL) return env.OPENSKYDIVE_CLAUDE_FULL !== "0";
  try { return loadConfig(env).agent?.claudeFull === true; } catch { return false; }
}

// With no user settings, a launcher's --dangerously-skip-permissions would stop at the bypass
// warning (default "No, exit"), so the lean flags carry that one setting. Claude Code keeps only the
// last --settings flag: a later one (limit-resume --no-advisor adds one) brings the warning back.
export const SLIM_SETTINGS = JSON.stringify({ skipDangerousModePermissionPrompt: true, advisorModel: "off" });

// Flags that keep the session lean; a --system-prompt in extra replaces ours.
export function slimArgs(extra = []) {
  const own = extra.some((a) => typeof a === "string" && /^--system-prompt(-file)?(=|$)/.test(a));
  return ["--setting-sources", "", "--settings", SLIM_SETTINGS, "--disable-slash-commands", "--tools", "",
    ...(own ? [] : ["--system-prompt", SYSTEM_PROMPT])];
}

export function claudeArgs(configFile, extra = [], { model, full = false, effort = "" } = {}) {
  const m = model && !extractModel(extra) ? ["--model", model] : [];
  if (effort && effort !== "default" && !extractFlag(extra, "effort")) m.push("--effort", effort);
  return ["--mcp-config", configFile, "--strict-mcp-config", "--dangerously-load-development-channels", `server:${SERVER}`,
    "--allowedTools", ALLOWED.join(","), ...(full ? [] : slimArgs(extra)), ...m, ...extra];
}

export const sessionDir = () => join(process.env.OPENSKYDIVE_LOG_DIR ?? platform.stateDir(), "claude");

// Writes <dir>/mcp.json (the bridge only) and returns its path.
export function writeConfig(dir = sessionDir(), { model } = {}) {
  mkdirSync(dir, { recursive: true });
  const config = join(dir, "mcp.json");
  const env = {
    ...(process.env.OPENSKYDIVE_PORT && { OPENSKYDIVE_PORT: process.env.OPENSKYDIVE_PORT }),
    ...(model && { OPENSKYDIVE_CLAUDE_MODEL: model }),
  };
  const hasEnv = Object.keys(env).length > 0;
  writeFileSync(config, JSON.stringify({ mcpServers: { [SERVER]: { command: process.execPath, args: [BIN, "channel"], ...(hasEnv && { env }) } } }, null, 1));
  return config;
}

export const shellQuote = (w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`);

export function printArgs(extra = [], { dir = sessionDir(), model, full = configuredFull(), effort = configuredClaudeEffort() } = {}) {
  const effective = extractModel(extra) || model || configuredClaudeModel();
  console.log(claudeArgs(writeConfig(dir, { model: effective }), extra, { model: effective, full, effort }).map(shellQuote).join(" "));
  return 0;
}

export function launchClaude(extra = [], { dir = sessionDir(), model, full = configuredFull(), effort = configuredClaudeEffort() } = {}) {
  const effective = extractModel(extra) || model || configuredClaudeModel();
  const config = writeConfig(dir, { model: effective });
  return new Promise((ok) => {
    const child = spawn(process.env.CLAUDE_BIN ?? "claude", claudeArgs(config, extra, { model: effective, full, effort }), { cwd: dir, stdio: "inherit" });
    child.on("error", (e) => { console.error(`openskydive claude: ${e.message}`); ok(1); });
    child.on("exit", (code) => ok(code ?? 0));
  });
}
