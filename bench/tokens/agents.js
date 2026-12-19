// Agent CLIs for the token comparison: each runs one task with exactly one computer-use MCP server
// (OpenSkydive over HTTP, or the Skydive runtime from ChatGPT.app over stdio) and reports its usage.
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const OSD_URL = process.env.OPENSKYDIVE_URL ?? "http://127.0.0.1:18790/mcp";
export const SKY_BIN = join(homedir(), ".codex/computer-use/Codex Computer Use.app/Contents/SharedSupport/SkyComputerUseClient.app/Contents/MacOS/SkyComputerUseClient");
export const AD_BIN = process.env.AGENT_DESKTOP_BIN ?? join(homedir(), ".local/bin/agent-desktop");
export const CUA_BIN = process.env.CUA_DRIVER_BIN ?? "/Applications/CuaDriver.app/Contents/MacOS/cua-driver";
// Each tool is one MCP server in the mode its own docs start it in: OpenSkydive over HTTP, the others over stdio.
export const SERVER = { osd: "openskydive", sky: "skydive", ad: "agent-desktop", cua: "cua-driver" };
const STDIO = { sky: [SKY_BIN, ["mcp"]], ad: [AD_BIN, ["mcp"]], cua: [CUA_BIN, ["mcp"]] };
export const TOOLS = Object.keys(SERVER);
const AGY = process.env.AGY_BIN ?? "ag1";

export const prompt = (tool, task) => `Use only the ${SERVER[tool]} MCP tools to see and operate apps on this Mac. Do not run shell commands and do not use any other tool. Task: ${task}\nFinish with one line that starts with "ANSWER:".`;

function exec(cmd, args, { cwd, env, timeoutMs = 300000 } = {}) {
  return new Promise((ok) => {
    const t0 = Date.now();
    const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => p.kill("SIGTERM"), timeoutMs);
    p.on("close", (code) => { clearTimeout(timer); ok({ code, out, err: err.slice(-2000), ms: Date.now() - t0, timedOut: Date.now() - t0 >= timeoutMs }); });
  });
}
const lines = (s) => s.split("\n").filter((l) => l.startsWith("{")).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

// Claude Code: no settings, no built-in tools, only the one MCP server.
async function claude(tool, text, dir) {
  const cfg = join(dir, `claude-${tool}.json`);
  const server = tool === "osd" ? { type: "http", url: OSD_URL } : { type: "stdio", command: STDIO[tool][0], args: STDIO[tool][1] };
  writeFileSync(cfg, JSON.stringify({ mcpServers: { [SERVER[tool]]: server } }));
  const r = await exec("claude", ["-p", text, "--output-format", "stream-json", "--verbose", "--strict-mcp-config", "--mcp-config", cfg,
    "--setting-sources", "", "--tools", "", "--dangerously-skip-permissions", "--no-session-persistence", "--model", process.env.CLAUDE_MODEL ?? "claude-opus-5-5"], { cwd: dir });
  const ev = lines(r.out);
  const res = ev.find((e) => e.type === "result") ?? {};
  const calls = ev.filter((e) => e.type === "assistant").flatMap((e) => e.message?.content ?? []).filter((c) => c.type === "tool_use");
  const u = res.usage ?? {};
  return { ...r, answer: res.result ?? "", model: Object.keys(res.modelUsage ?? {}).join(","), turns: res.num_turns,
    usage: { input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), cached: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, output: u.output_tokens ?? 0 },
    costUsd: res.total_cost_usd ?? null, tools: calls.map((c) => c.name.replace(/^mcp__[^_]+__/, "")), otherTools: 0 };
}

// Codex: its own CODEX_HOME (shared login) with no MCP server or plugin but the one under test.
async function codex(tool, text, dir) {
  const home = join(dir, "codex-home");
  mkdirSync(home, { recursive: true });
  if (!existsSync(join(home, "auth.json"))) symlinkSync(join(homedir(), ".codex/auth.json"), join(home, "auth.json"));
  const head = `[mcp_servers.${JSON.stringify(SERVER[tool])}]\n`;
  const how = tool === "osd" ? `url = "${OSD_URL}"\n` : `command = ${JSON.stringify(STDIO[tool][0])}\nargs = ${JSON.stringify(STDIO[tool][1])}\n`;
  const mcp = `${head}${how}tool_timeout_sec = 180\ndefault_tools_approval_mode = "approve"\n`;
  writeFileSync(join(home, "config.toml"), `model = "${process.env.CODEX_MODEL ?? "gpt-6.3-astra"}"\nmodel_reasoning_effort = "medium"\napproval_policy = "never"\nsandbox_mode = "read-only"\n\n${mcp}`);
  const r = await exec("codex", ["exec", "--json", "--skip-git-repo-check", "--ephemeral", text], { cwd: dir, env: { CODEX_HOME: home } });
  const ev = lines(r.out);
  const items = ev.filter((e) => e.type === "item.completed").map((e) => e.item);
  const usage = ev.filter((e) => e.type === "turn.completed").reduce((a, e) => ({ input: a.input + (e.usage.input_tokens ?? 0), cached: a.cached + (e.usage.cached_input_tokens ?? 0), cacheWrite: a.cacheWrite + (e.usage.cache_write_input_tokens ?? 0), output: a.output + (e.usage.output_tokens ?? 0), reasoning: a.reasoning + (e.usage.reasoning_output_tokens ?? 0) }), { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 });
  return { ...r, answer: items.filter((i) => i.type === "agent_message").map((i) => i.text).join("\n"), model: process.env.CODEX_MODEL ?? "gpt-6.3-astra", turns: null,
    usage, costUsd: null, tools: items.filter((i) => i.type === "mcp_tool_call").map((i) => i.tool), otherTools: items.filter((i) => i.type === "command_execution").length };
}

// Antigravity: a custom agent without agy's default prompt sections and built-in tools; MCP servers
// live in agy's global config, so the one under test is added for this run and removed after it.
async function antigravity(tool, text, dir) {
  const d = join(dir, "agy", ".agents", "agents");
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "tokbench.md"), `---\nname: tokbench\ndescription: Operates Mac apps with one computer-use MCP server.\nmainAgent: true\nexcludeDefaultComponents: true\ninheritMcp: true\n---\n# Computer use\n\nYou operate apps on this Mac with the ${SERVER[tool]} MCP tools only.\n`);
  const name = SERVER[tool];
  const add = tool === "osd" ? ["mcp", "add", name, OSD_URL] : ["mcp", "add", name, "--", STDIO[tool][0], ...STDIO[tool][1]];
  execFileSync(AGY, add, { stdio: "ignore" });
  try {
    const r = await exec(AGY, ["-p", text, "--output-format", "stream-json", "--dangerously-skip-permissions", "--disable-slash-commands", "--agent", "tokbench", "--model", process.env.AGY_MODEL ?? "gemini-4-neon-medium"], { cwd: join(dir, "agy") });
    const ev = lines(r.out);
    const res = ev.find((e) => e.event === "result")?.result ?? {};
    const steps = ev.filter((e) => e.event === "step_update" && e.step_update.state === "DONE").map((e) => e.step_update);
    const u = res.usage ?? {};
    return { ...r, answer: res.response ?? "", model: process.env.AGY_MODEL ?? "gemini-4-neon-medium", turns: res.num_turns,
      // agy reports cache reads beside input_tokens (not inside it); thinking is part of output_tokens.
      usage: { input: (u.input_tokens ?? 0) + (u.cache_read_tokens ?? 0), cached: u.cache_read_tokens ?? 0, cacheWrite: 0, output: u.output_tokens ?? 0, reasoning: u.thinking_tokens ?? 0 },
      costUsd: null,
      tools: steps.filter((s) => s.step_type === "tool" && s.tool_name === "call_mcp_tool").map((s) => s.tool_info?.parameters?.ToolName ?? "call_mcp_tool"),
      otherTools: steps.filter((s) => s.step_type === "tool" && s.tool_name !== "call_mcp_tool").length, stepTypes: [...new Set(steps.map((s) => s.step_type))] };
  } finally {
    try { execFileSync(AGY, ["mcp", "remove", name], { stdio: "ignore" }); } catch { /* already gone */ }
  }
}

export const AGENTS = { claude, codex, antigravity };
