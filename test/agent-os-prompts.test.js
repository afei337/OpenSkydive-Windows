// The planner (its prompt and tool descriptions), observer and reflector name the system they run on: macOS and cmd+ shortcuts on the Mac
// (the text unchanged, so Mac runs read what they always did), Windows and ctrl+ on Windows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { systemPromptFor, agentTools, osWords } from "../src/agent/tools.js";
import { observerPrompt, reflectorPrompt } from "../src/agent/observer.js";

const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const describe = (os, name) => agentTools(os).find((t) => t.function.name === name).function.description;
const prompts = (os) => [systemPromptFor(os), observerPrompt(os), reflectorPrompt(os), describe(os, "press_key"), describe(os, "quit_app")];

test("macOS: the prompts and tool descriptions keep their exact text", () => {
  // Hashes of the text before the prompts became per system (OpenSkydive 5420fb2); the system
  // prompt since its rule 7 asks for a look at each changed app before "done" (verify.js), and
  // since rule 2 enters a table in one type_text (tabs between values, Return after every row) and
  // rule 3 selects canvas objects instead of inserting new ones.
  assert.deepEqual(prompts("darwin").map(sha), ["215926f3aa9d8577", "6f9c1178eea62155", "c89ce906168f8ee2", "41362fe22ca37aac", "766b3621596605c0"]);
  assert.match(systemPromptFor("darwin"), /^You operate macOS apps for the user/);
  assert.match(systemPromptFor("darwin"), /cmd\+a in a text field/);
  assert.match(systemPromptFor("darwin"), /whole table in one type_text: each row's values separated by a tab character \(\\t\), and a newline \(\\n\) after every row, the last row too/);
  assert.match(describe("darwin", "type_text"), /\(\\t\) in text presses Tab and a newline \(\\n\) presses Return/);
  assert.equal(sha(JSON.stringify(agentTools("darwin"))), "8cb932399b41b18d", "every Mac tool description and schema");
});

test("Windows: the prompts name Windows and teach ctrl+, never macOS or cmd+", () => {
  for (const text of prompts("win32")) {
    assert.doesNotMatch(text, /macOS|\bcmd\+|Safari/, text.slice(0, 80));
  }
  assert.match(systemPromptFor("win32"), /^You operate Windows apps for the user/);
  assert.match(systemPromptFor("win32"), /ctrl\+a in a text field/);
  assert.match(systemPromptFor("win32"), /close Edge/);
  assert.match(observerPrompt("win32"), /operates Windows apps/);
  assert.match(reflectorPrompt("win32"), /operates Windows apps/);
  assert.match(describe("win32", "press_key"), /ctrl\+a/);
  assert.match(describe("win32", "quit_app"), /instead of press_key ctrl\+w or alt\+f4/);
  for (const t of agentTools("win32")) assert.doesNotMatch(JSON.stringify(t), /macOS|\bcmd\+|Safari|Dock/, t.function.name);
  assert.match(describe("win32", "resize_bar"), /press_key ctrl\+- or ctrl\+=/);
  assert.match(describe("win32", "change_settings"), /system follows Windows/);
  assert.equal(agentTools("win32").find((t) => t.function.name === "change_settings").function.parameters.properties.show_in_dock, undefined);
});

test("osWords: anything but win32 reads as macOS", () => {
  assert.equal(osWords("darwin").os, "macOS");
  assert.equal(osWords("linux").os, "macOS");
  assert.equal(osWords("win32").mod, "ctrl");
});
