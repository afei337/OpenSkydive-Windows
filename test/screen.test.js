// The screen line at the start of a run (src/agent/screen.js) and 0-1000 click coordinates for
// planners on the norm1000yx convention (src/agent/shots.js norm).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeExecutor } from "./fake-llm.js";
import { ScriptBrain, tc } from "./fake-brain.js";
import { AgentRun } from "../src/agent/loop.js";
import { Shots } from "../src/agent/shots.js";
import { screenLine } from "../src/agent/screen.js";
import { Engine } from "../src/engine.js";

function pngHeader(width, height) {
  const b = Buffer.alloc(64);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(b);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

test("screenLine names the windows on screen front first, without OpenSkydive's own or repeats", () => {
  const line = screenLine([
    { app: "OpenSkydive", title: "Command bar" },
    { app: "Google Chrome", title: '2048 · keys 0 · score 0 "seeded"' },
    { app: "Google Chrome", title: '2048 · keys 0 · score 0 "seeded"' },
    { app: "Finder", title: "" },
    { app: "", title: "nameless" },
  ]);
  assert.equal(line, `[Screen: windows on screen, front first: Google Chrome "2048 · keys 0 · score 0 'seeded'"; Finder]`);
  assert.equal(screenLine([]), "");
  assert.equal(screenLine(Array.from({ length: 20 }, (_, i) => ({ app: `App${i}`, title: "w" }))).split(";").length, 8);
});

test("a run starts with the screen line before the user's words", async () => {
  const brain = new ScriptBrain([{ text: "It shows 2048." }]);
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const run = new AgentRun({ id: "r", instruction: "Play 2048.", brain, rt, emit() {}, screen: async () => '[Screen: windows on screen, front first: Google Chrome "2048"]' });
  await run.start();
  const first = brain.requests[0].messages.find((m) => m.role === "user");
  assert.equal(first.content, '[Screen: windows on screen, front first: Google Chrome "2048"]\nPlay 2048.');
});

test("norm1000yx: click x/y are read on the 0-1000 scale of the frame the model saw", async () => {
  const shots = new Shots({ norm: true, encode: (png) => Promise.resolve(png) });
  await shots.fit("System Settings", pngHeader(1480, 2240));
  // The Dark thumbnail at 0-1000 (800, 90): 79% across, 9% down the 740x1120 pt window.
  assert.deepEqual(shots.toFrame("click", { app: "System Settings", x: 800, y: 90 }), { app: "System Settings", x: 1183, y: 202 });
  assert.deepEqual(shots.toFrame("click", { app: "System Settings", x: 1200, y: -5 }), { app: "System Settings", x: 1479, y: 0 }, "clamped to the frame");
  const tools = shots.tools([{ function: { name: "click", description: "pixels" } }, { function: { name: "observe", description: "o" } }]);
  assert.match(tools[0].function.description, /0-1000 scale/);
  assert.equal(tools[1].function.description, "o");
  assert.equal(new Shots().tools(tools.slice(1))[0].function.description, "o", "pixel planners keep their tools");
});

test("a run on a norm1000yx brain tells the model the scale and clicks there", async () => {
  const x = new FakeExecutor(); // its frame is 460x816
  const brain = new ScriptBrain([
    { calls: [tc("o", "observe", { app: "Calculator", screenshot: true })] },
    { calls: [tc("c", "click", { app: "Calculator", x: 500, y: 500 })] },
    { calls: [tc("v", "observe", { app: "Calculator" })] },
    { text: "Clicked." },
  ]);
  brain.convention = "norm1000yx";
  const rt = { run: (fn) => fn(), engine: new Engine(x, null, { pollMs: 20 }), log() {} };
  await new AgentRun({ id: "r", instruction: "click the middle", brain, rt, emit() {} }).start();
  assert.deepEqual(x.log, [["click", [230, 408]]]);
});
