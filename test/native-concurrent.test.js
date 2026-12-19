import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeExecutor } from "../src/executor/native.js";
import { Runtime } from "../src/tools.js";
import { fakeHelper, socketPath } from "./native-fake.js";
import { gate } from "./fake-brain.js";

// Both helpers (native/ on macOS, native-win/ on Windows) answer overlapping requests, so the
// executor runs requests on different apps at once on either platform.
const make = (path) => new NativeExecutor({ socket: path, timeoutMs: 3000, launchWaitMs: 2000 }, () => {}, { verify: null, cdp: null });
const PIDS = { Calculator: 501, Board1: 601, Board2: 602 };

test("native executor is concurrent on every platform", () => {
  assert.equal(make(socketPath()).concurrent, true);
});

test("runtime: acts on different apps overlap through the native helper; one app's acts stay in order", async () => {
  const path = socketPath();
  const held = gate();
  const order = [];
  const h = await fakeHelper(path, {
    pid: (req) => ({ pid: PIDS[req.app] ?? 0 }),
    click: async (req) => {
      order.push(`${req.app} start`);
      if (req.app === "Board1") await held.p;
      order.push(`${req.app} end`);
      return {};
    },
    type: (req) => { order.push(`${req.app} type`); return {}; },
  });
  const logs = [];
  const rt = new Runtime({ pollMs: 5, provider: {} }, { executor: make(path), log: (m) => logs.push(m), vision: {} });
  const act = (app, steps = [{ click: [5, 5] }]) => rt.call("act", { app, steps, state: "none" }, "test");
  try {
    const b1 = act("Board1");
    // Typing goes to the focused element, so it has its app to itself (tools.js laneOf).
    const b1again = act("Board1", [{ type: "x" }]);
    await new Promise((ok) => setTimeout(ok, 50));
    const others = await Promise.all([act("Board2"), act("Calculator")]);
    assert.ok(others.every((r) => !r.isError), JSON.stringify(others));
    assert.deepEqual(order.slice(0, 1), ["Board1 start"]);
    assert.ok(order.includes("Board2 end") && order.includes("Calculator end") && !order.includes("Board1 end"),
      `other apps finished while Board1's click was still held: ${order}`);
    held.open();
    await Promise.all([b1, b1again]);
    const one = order.filter((o) => o.startsWith("Board1"));
    assert.deepEqual(one, ["Board1 start", "Board1 end", "Board1 type"], "a plan that types waits for the app's running plan");
    const resets = h.seen.filter((r) => r.op === "reset").map((r) => r.app);
    assert.deepEqual([...new Set(resets)].sort(), ["Board1", "Board2", "Calculator"], "each request resets only its app");
    assert.ok(!logs.some((l) => /waited \d+ ms for its lane/.test(l) && !/Board1/.test(l)), logs.join("\n"));
  } finally {
    held.open();
    await rt.executor.close();
    await h.close();
  }
});
