// Pure parts of the executor comparison harness (bench/compare): AX index lookup and the
// side-effect diff between two system snapshots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { axIndex, timed } from "../bench/compare/backends.js";
import { diff } from "../bench/compare/probes.js";

const AX = `Window: "Calculator", App: Calculator.
0 standard window Calculator, ID: main
\t\t\t7 button Description: All Clear, ID: AllClear
\t\t\t10 button Description: 7, ID: Seven
\t\t\t13 button Multiply
\t\t\t25 button Equals`;

test("axIndex returns the numeric index of the first matching line", () => {
  assert.equal(axIndex(AX, /ID: Seven\b/), 10);
  assert.equal(axIndex(AX, /^button Multiply\b/), 13);
  assert.equal(axIndex(AX, /ID: Nine\b/), null);
});

const snap = (over = {}) => ({ at: 0, pointer: [10, 10], taps: 17, front: "com.example.a", keyWindow: 1, hidMouse: 5, hidKeys: 2,
  procs: new Map([[100, "node"]]), wsCpu: 10, ...over });

test("diff attributes a pointer move with no hardware mouse event to software", () => {
  const d = diff(snap(), snap({ at: 1000, pointer: [40, 50] }), { targetApp: "com.example.t" });
  assert.equal(d.pointerMoved, 50);
  assert.equal(d.pointerMovedBySoftware, true);
  const h = diff(snap(), snap({ at: 1000, pointer: [40, 50], hidMouse: 9 }));
  assert.equal(h.pointerMovedBySoftware, false);
});

test("diff flags a front-app change to the task's own app, and new processes as leftovers", () => {
  const d = diff(snap(), snap({ at: 2000, front: "com.example.t", procs: new Map([[100, "node"], [200, "/x/SkyHelper"], [300, "/x/App"]]), wsCpu: 11 }),
    { targetApp: "com.example.t", ignorePids: [300] });
  assert.equal(d.frontToTarget, true);
  assert.equal(d.keyWindowChanged, false);
  assert.deepEqual(d.leftover, ["SkyHelper(200)"]);
  assert.equal(d.wsCpuPct, 50);
});

test("timed records each op with its latency and keeps the executor's own state", async () => {
  const x = { n: 0, async click() { this.n++; return "ok"; }, async key() { throw new Error("boom"); }, reset() { this.n = 0; } };
  const { x: t, ops } = timed(x);
  assert.equal(await t.click("a", 1), "ok");
  await assert.rejects(t.key("a", "Return"), /boom/);
  t.reset();
  assert.equal(x.n, 0);
  assert.deepEqual(ops.map((o) => [o.op, !!o.error]), [["click", false], ["key", true]]);
});
