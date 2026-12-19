// AX state cap in record.js and state.js: sidebar-heavy windows (System Settings, Open/Save
// panels) fit in full instead of cutting off their right-hand controls, and longer trees say so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { record, STATE_CHARS } from "../src/agent/record.js";
import { stateFor, MAX_CHARS } from "../src/state.js";
import { Thread } from "../src/agent/thread.js";
import { unescapeNewlines, toPlan } from "../src/agent/tools.js";

test("record keeps a 9.5k-char AX tree intact and marks longer trees as truncated", () => {
  assert.ok(STATE_CHARS >= 12000, "large enough for sidebar + detail pane");
  const sidebar = Array.from({ length: 120 }, (_, i) => `\t${i} button Item ${i} ${"x".repeat(40)}`).join("\n");
  const tail = "\n\t140 button Description: Dark";
  const full = `Window: "Appearance", App: System Settings.\n${sidebar}${tail}`;
  assert.ok(full.length > 6000 && full.length < STATE_CHARS);

  const t = new Thread();
  const seen = new Map();
  const call = { id: "c1", type: "function", function: { name: "observe", arguments: '{"app":"System Settings"}' } };
  record(t, "", [{ call, app: "System Settings", text: "ok: state of System Settings follows", state: full }], seen, "r1");
  const toolMsg = t.log.find((m) => m.role === "tool");
  assert.ok(toolMsg.content.includes("140 button Description: Dark"), "detail pane survives intact");
  assert.doesNotMatch(toolMsg.content, /truncated:/);

  const huge = full + "\n" + "y".repeat(STATE_CHARS);
  const t2 = new Thread();
  record(t2, "", [{ call, app: "System Settings", text: "ok: state of System Settings follows", state: huge }], new Map(), "r2");
  const toolMsg2 = t2.log.find((m) => m.role === "tool");
  assert.match(toolMsg2.content, /\.\.\. \(truncated: \d+ more chars not shown\)/);
});

test("stateFor keeps a 9.5k-char tree intact without cutting the tail", async () => {
  assert.ok(MAX_CHARS >= 12000);
  const tree = "Window: \"Open\", App: TextEdit.\n" + "a".repeat(9000) + "\n238 button New Document";
  const x = { ax: async () => tree };
  const out = await stateFor(x, "TextEdit", "full");
  assert.ok(out.includes("238 button New Document"));
});

test("unescapeNewlines converts escaped trailing or multi-line \\n while preserving Windows paths", () => {
  assert.equal(unescapeNewlines("file:///Users/a/page.html\\n"), "file:///Users/a/page.html\n");
  assert.equal(unescapeNewlines("<html>\\n<body>\\n<h1>Hi</h1>\\n</body>\\n</html>"), "<html>\n<body>\n<h1>Hi</h1>\n</body>\n</html>");
  assert.equal(unescapeNewlines("C:\\temp\\new"), "C:\\temp\\new");
  assert.equal(unescapeNewlines("a\\tb\\nc"), "a\\tb\\nc");
  assert.deepEqual(toPlan("type_text", { app: "Safari", text: "file:///tmp/a.html\\n" }).plan.steps, [{ type: "file:///tmp/a.html\n" }]);
});
