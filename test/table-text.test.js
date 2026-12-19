// type_text: a table written with escaped separators (backslash-t, backslash-n) gets real tabs and
// newlines, and a table always ends with a newline; anything else is typed as written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tableText, toPlan } from "../src/agent/tools.js";

test("an escaped table becomes real tabs and newlines; other text is unchanged", () => {
  assert.equal(tableText("Region\\tQ1\\nNorth\\t120\\nEast\\t143\\n"), "Region\tQ1\nNorth\t120\nEast\t143\n");
  assert.equal(tableText("a\\tb\\nc\\td"), "a\tb\nc\td\n", "a missing final newline is added");
  assert.equal(tableText("a\tb\nc\td"), "a\tb\nc\td\n", "also for a table with real tabs");
  assert.equal(tableText("line one\nline two"), "line one\nline two", "lines without tabs are not a table");
  assert.equal(tableText("C:\\temp\\new"), "C:\\temp\\new", "a path keeps its backslashes");
  assert.equal(tableText("a\\tb"), "a\\tb", "one row is not a table");
  assert.equal(tableText("a\\tb\\nc"), "a\\tb\\nc", "rows of different widths");
  assert.equal(tableText("x\ty\\nz\\tw"), "x\ty\\nz\\tw", "text with a real tab is left as the model wrote it");
  assert.deepEqual(toPlan("type_text", { app: "Numbers", text: "a\\tb\\nc\\td\\n" }).plan.steps, [{ type: "a\tb\nc\td\n" }]);
});
