// Resident follow-ups: after the deciding agent moved a clip with a {shift} step, "再往后5秒" runs
// in the service without a model turn, and the agent hears about it with its next task.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { DelegateRun } from "../src/agent/delegate.js";
import { ResidentRun } from "../src/agent/resident.js";

const APP = "/Applications/VideoFusion-macOS.app";
const SHIFT = { shift: { target: "MTLSAudioP:背景音乐", by: 10, pt_per_unit: 9.26, readout: "totalProgress", toggle: "Description: adsorb" } };

function fakeRuntime() {
  const provider = { name: "local", baseUrl: "http://127.0.0.1:1/v1", model: "m" };
  return {
    cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) },
    engine: { x: {} }, log() {}, run: (fn) => fn(), calls: [],
    async call(name, args, client) {
      this.calls.push({ name, args, client });
      const shift = args.steps?.find((s) => "shift" in s);
      if (shift) this.lastShift = { app: args.app, step: shift, at: Date.now(), client };
      const note = shift ? `moved "${shift.shift.target}" by ${shift.shift.by.toFixed(2)} s` : "ok";
      return { content: [{ type: "text", text: JSON.stringify({ ok: true, events: [{ note }], total_ms: 900, state: "" }) }] };
    },
  };
}
const tick = () => new Promise((ok) => setTimeout(ok, 5));

async function decided(runs, instruction, steps) {
  const run = runs.start(instruction);
  assert.ok(run instanceof DelegateRun);
  await tick();
  if (steps) await runs.channel.call("act", { app: APP, steps });
  await runs.channel.call("reply", { run_id: run.id, text: "done" });
  await run.closed;
  return run;
}

test("a follow-up with a new amount replays the shift locally; others go to the agent", async () => {
  const rt = fakeRuntime();
  const runs = new RunManager(rt);
  const sent = [];
  runs.channel.bridges.push({ id: 1, client: "claude-code/test", bridge: "b1", write: (m) => sent.push(m) });

  await decided(runs, "把剪映的BGM向后调整10秒", [SHIFT]);
  const tasks = sent.length;

  const fast = runs.start("再往前 5 秒");
  assert.ok(fast instanceof ResidentRun);
  await fast.closed;
  assert.equal(fast.result.ok, true);
  assert.equal(sent.length, tasks, "nothing was sent to the agent");
  const replay = rt.calls.at(-1);
  assert.equal(replay.client, "resident");
  assert.equal(replay.args.steps[0].shift.by, -5);
  assert.equal(replay.args.steps[0].shift.toggle, "Description: adsorb");
  assert.equal(replay.args.state, "none");

  // "再来3秒" keeps the last direction; "BGM" is allowed because the first task said it.
  const again = runs.start("BGM再来3秒");
  assert.ok(again instanceof ResidentRun);
  await again.closed;
  assert.equal(rt.calls.at(-1).args.steps[0].shift.by, -3);

  // Another target goes to the agent, with the local runs in front of its words.
  const other = runs.start("把字幕往后5秒");
  assert.ok(other instanceof DelegateRun);
  await tick();
  const text = sent.at(-1).text;
  assert.match(text, /再往前 5 秒 -> handled by OpenSkydive without you/);
  assert.match(text, /BGM再来3秒 -> handled/);
  // While that run is open, even a perfect follow-up is not taken locally.
  assert.ok(runs.start("往后2秒") instanceof DelegateRun);
});

test("no shift yet, a new thread, or resident off: the agent decides", async () => {
  const rt = fakeRuntime();
  const runs = new RunManager(rt);
  runs.channel.bridges.push({ id: 1, client: "c", bridge: "b1", write: () => {} });
  await decided(runs, "打开剪映");
  assert.ok(runs.start("往后5秒") instanceof DelegateRun);
  runs.stop();
  await decided(runs, "BGM向后10秒", [SHIFT]);
  assert.ok(runs.start("往后5秒", { thread: "new" }) instanceof DelegateRun);
  runs.stop();
  await decided(runs, "BGM向后10秒", [SHIFT]);
  rt.cfg.agent.resident = false;
  assert.ok(runs.start("往后5秒") instanceof DelegateRun);
  runs.stop();
});
