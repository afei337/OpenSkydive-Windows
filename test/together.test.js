import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunManager } from "../src/agent/runs.js";
import { CHANNEL_TOOLS } from "../src/agent/channel.js";
import { togetherPlans, actTogether, MAX_TOGETHER } from "../src/agent/together.js";
import { gate } from "./fake-brain.js";

const tick = () => new Promise((ok) => setTimeout(ok, 5));
const held = async (p) => { const t = setInterval(() => {}, 1000); try { return await p; } finally { clearInterval(t); } };
const plan = (cursor, app = "剪映") => ({ cursor, app, steps: [{ drag: { from: [10, 10], to: [90, 10] } }], state: "none" });

test("togetherPlans: names each plan's cursor, keeps act's fields only, refuses bad lists", () => {
  const t = togetherPlans({ plans: [plan("音轨"), { ...plan(""), extra: 1 }] });
  assert.deepEqual(t.plans.map((p) => p.cursor), ["音轨", "2"]);
  assert.deepEqual(Object.keys(t.plans[1].plan).sort(), ["app", "state", "steps"]);
  assert.match(togetherPlans({}).error, /list of 2-5/);
  assert.match(togetherPlans({ plans: Array(MAX_TOGETHER + 1).fill(plan("a")) }).error, /at most/);
  assert.match(togetherPlans({ plans: [{ cursor: "a", steps: [] }] }).error, /plan 1 needs app/);
});

test("actTogether: plans start at once; results come back under their cursor names", async () => {
  const gates = [gate(), gate()];
  const started = [];
  const p = actTogether(togetherPlans({ plans: [plan("音轨"), plan("素材")] }).plans, async (pl, cursor) => {
    started.push(cursor);
    await gates[started.length - 1].p;
    return cursor === "素材" ? { content: [{ type: "text", text: "boom" }], isError: true } : { content: [{ type: "text", text: "{\"ok\":true}" }] };
  });
  await tick();
  assert.deepEqual(started, ["音轨", "素材"], "both plans run before either ends");
  gates.forEach((g) => g.open());
  const r = await p;
  assert.equal(r.isError, true);
  assert.match(r.content[1].text, /^\[音轨\] \{"ok":true\}/);
  assert.match(r.content[2].text, /^\[素材\] FAILED boom/);
});

test("the channel offers act_together; a delegated run gives each plan its own cursor", async () => {
  assert.ok(CHANNEL_TOOLS.some((t) => t.name === "act_together"));
  const provider = { name: "local", baseUrl: "http://127.0.0.1:1/v1", model: "m" };
  const calls = [];
  const rt = {
    cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, engine: { x: {} }, log() {},
    async call(name, args, client, hooks) {
      calls.push({ name, args });
      await hooks.onStep({ app: args.app, action: "drag", point: [10, 10], size: { width: 100, height: 100 }, label: "drag" });
      return { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] };
    },
  };
  const runs = new RunManager(rt);
  runs.channel.bridges.push({ id: 1, client: "claude-code/test", write() {} });
  const ev = [];
  runs.subscribe((e) => ev.push(e));
  const run = runs.start("用两个鼠标同时拖音轨和素材");
  await tick();
  const r = await runs.channel.call("act_together", { plans: [plan("音轨"), plan("素材")] });
  assert.equal(r.isError, false);
  assert.deepEqual(calls.map((c) => [c.name, c.args.app, "cursor" in c.args]), [["act", "剪映", false], ["act", "剪映", false]]);
  const steps = ev.filter((e) => e.type === "step");
  assert.deepEqual(steps.map((e) => e.agent_id).sort(), ["channel:claude-code/test#素材", "channel:claude-code/test#音轨"]);
  assert.ok(steps.every((e) => / · (音轨|素材)$/.test(e.agent)));
  await runs.channel.call("reply", { run_id: run.id, text: "done" });
  await held(run.closed);
});

test("act_together refuses draw unless the user asked for a picture", async () => {
  const runs = new RunManager({ cfg: { agent: {}, providers: [], logDir: mkdtempSync(join(tmpdir(), "osd-")) }, engine: { x: {} }, log() {}, call: async () => ({ content: [] }) });
  const r = await runs.channel.call("act_together", { plans: [plan("a"), { cursor: "b", app: "Notes", steps: [{ draw: [[[0, 0], [1, 1]]] }] }] });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /draw/);
});
