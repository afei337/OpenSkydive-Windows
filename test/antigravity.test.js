import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agyArgs, turnText, userLine, registerMcp, agentFile, sharedEntry } from "../src/channel/antigravity.js";
import { instructions, systemPrompt } from "../src/channel/instructions.js";
import { INSTRUCTIONS } from "../src/channel/bridge.js";
import { SYSTEM_PROMPT } from "../src/channel/launch.js";

test("every decider reads one instruction text; only the platform's words differ", () => {
  const mac = instructions("darwin");
  const win = instructions("win32");
  assert.match(mac, /on this Mac\./);
  assert.match(mac, /in Notes: a new note/);
  assert.match(win, /on this Windows PC\./);
  assert.match(win, /Paint, `mspaint\.exe`/);
  // The rules after the drawing paragraph are the same on both.
  const tail = (t) => t.slice(t.indexOf("Prefer one act call"));
  const macNames = "An app is named by its bundle id, its name or part of its name (剪映 is 剪映专业版, bundle id com.lemon.lvpro).";
  const winNames = "An app is named by its image name (mspaint.exe), its Start menu name or part of it (剪映 is 剪映专业版, 画图 is Paint) or its AppUserModelID.";
  assert.ok(mac.includes(macNames) && win.includes(winNames));
  // The Excel content steps (write, chart, note) exist only on macOS.
  const macSheet = mac.slice(mac.indexOf("\nSpreadsheets in Microsoft Excel"), mac.indexOf(" " + macNames));
  assert.match(macSheet, /act_together runs such plans at the same time/);
  assert.doesNotMatch(win, /Spreadsheets in Microsoft Excel/);
  assert.equal(tail(win).replace(/剪映 on a Mac/g, "剪映").replace(winNames, macNames), tail(mac).replace(macSheet, ""));
  // Both apps handle Settings, the bar's size and change_settings.
  assert.match(mac, /call open_settings/);
  assert.match(win, /call open_settings/);
  // A result is reported only after the app shows it.
  for (const t of [mac, win]) assert.match(t, /read it back in this task.*only then reply with it/);
  assert.equal(INSTRUCTIONS, instructions());
  assert.equal(SYSTEM_PROMPT, systemPrompt());
  assert.match(systemPrompt("win32"), /decider on the user's Windows PC\./);
});

test("agy runs one stream-json session with every tool call allowed, low effort by default", () => {
  const a = agyArgs([], { model: "gemini-4-neon-low" });
  assert.deepEqual(a.slice(0, 4), ["--input-format", "stream-json", "--output-format", "stream-json"]);
  assert.ok(a.includes("--dangerously-skip-permissions"));
  assert.deepEqual(a.slice(a.indexOf("--model"), a.indexOf("--model") + 2), ["--model", "gemini-4-neon-low"]);
  assert.deepEqual(a.slice(a.indexOf("--effort"), a.indexOf("--effort") + 2), ["--effort", "low"]);
  assert.equal(a.at(-1), "--print="); // -p would take the next flag as its prompt
  const own = agyArgs(["--model", "x", "--effort", "high"], { model: "y" });
  assert.equal(own.filter((v) => v === "--model").length, 1);
  assert.equal(own.filter((v) => v === "--effort").length, 1);
  assert.ok(!agyArgs([], { effort: "default" }).includes("--effort"));
});

test("agy runs as a custom agent whose system prompt is the Claude decider's system prompt and server instructions", () => {
  const md = agentFile("win32");
  assert.match(md, /^---\nname: openskydive-decider\n[\s\S]*excludeDefaultComponents: true\ninheritMcp: true\n---\n# /);
  assert.ok(md.includes(systemPrompt("win32")));
  assert.ok(md.includes(instructions("win32")));
  const a = agyArgs([]);
  assert.deepEqual(a.slice(a.indexOf("--agent"), a.indexOf("--agent") + 2), ["--agent", "openskydive-decider"]);
  assert.equal(agyArgs(["--agent", "x"]).filter((v) => v === "--agent").length, 1);
});

test("each task or correction is one turn with the channel text Claude Code gets", () => {
  const task = { type: "task", run_id: "r1", thread_id: "t1", text: "画一只鹈鹕" };
  assert.equal(turnText(task), '<channel source="openskydive" run_id="r1" kind="task" thread_id="t1">\n画一只鹈鹕\n</channel>');
  assert.match(turnText({ type: "steer", run_id: "r1", text: "停" }), /^<channel [^>]*kind="steer">\nCorrection for the task in progress:\n停\n<\/channel>$/);
});

test("turns go to agy as one NDJSON user event per line", () => {
  const line = userLine("a\nb");
  assert.ok(line.endsWith("\n"));
  assert.equal(line.split("\n").length, 2);
  assert.deepEqual(JSON.parse(line), { event: "user", message: { role: "user", content: "a\nb" } });
});

test("the tools-only channel bridge is agy's openskydive-decider MCP server; its port comes from each agy session", () => {
  const calls = [];
  const run = (cmd, args) => calls.push([cmd, args]);
  assert.equal(registerMcp("agy", { run, env: { OPENSKYDIVE_PORT: "18796" }, read: () => null }), "added");
  const [cmd, args] = calls[0];
  assert.equal(cmd, "agy");
  assert.deepEqual(args.slice(0, 3), ["mcp", "add", "openskydive-decider"]);
  assert.ok(!args.some((a) => /OPENSKYDIVE_PORT/.test(a)), "no port baked into the shared entry");
  assert.deepEqual(args.slice(-3).slice(1), ["channel", "--tools-only"]);
  assert.ok(args.includes("--"));
  // A second launcher keeps a shareable entry (another checkout's, maybe in use) instead of replacing it.
  const other = { command: "node", args: ["C:\\src\\a\\bin\\openskydive.js", "channel", "--tools-only"] };
  const yes = () => true;
  assert.equal(registerMcp("agy", { run, env: {}, read: () => ({ mcpServers: { "openskydive-decider": other } }), exists: yes }), "kept");
  assert.equal(calls.length, 1);
  // An entry with a baked-in port, a gone checkout or disabled is replaced.
  assert.equal(sharedEntry({ ...other, env: { OPENSKYDIVE_PORT: "18796" } }, yes), false);
  assert.equal(sharedEntry(other, () => false), false);
  assert.equal(sharedEntry({ ...other, disabled: true }, yes), false);
  assert.equal(sharedEntry(undefined, yes), false);
  // The bridge serves its tools without attaching when asked to.
  assert.match(readFileSync(new URL("../src/channel/bridge.js", import.meta.url), "utf8"), /if \(attach\) follow\(\)/);
});
