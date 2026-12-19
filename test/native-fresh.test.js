// A helper older than its executable (the app was updated under it) is stopped and replaced on
// connect; and a quit that an open menu blocks gets one Escape and a second request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeClient } from "../src/executor/native/client.js";
import { replaceStale } from "../src/executor/native/fresh.js";
import { Engine } from "../src/engine.js";
import { fakeHelper, socketPath } from "./native-fake.js";

const client = (pid) => ({ call: async (op) => { assert.equal(op, "health"); return { pid }; } });
const deps = (started, modified, killed) => ({ path: () => "/A.app/Contents/MacOS/OSDNative", started: () => started, modified: () => modified, kill: (p) => killed.push(p) });

test("replaceStale stops a helper whose executable is newer than the process", async () => {
  const killed = [];
  assert.equal(await replaceStale(client(41), () => {}, deps(1_000_000, 1_000_000 + 60_000, killed)), true);
  assert.deepEqual(killed, [41]);
});

test("replaceStale keeps a current helper, and a failed probe never blocks", async () => {
  const killed = [];
  assert.equal(await replaceStale(client(41), () => {}, deps(1_000_000, 1_000_000 + 1500, killed)), false, "within lstart's second");
  assert.equal(await replaceStale(client(41), () => {}, deps(1_000_000, 900_000, killed)), false);
  assert.equal(await replaceStale(client(undefined), () => {}, deps(1, 2e9, killed)), false, "no pid");
  const failing = { call: async () => { throw new Error("native health: unknown op: health"); } };
  assert.equal(await replaceStale(failing, () => {}, deps(1, 2e9, killed)), false);
  assert.deepEqual(killed, []);
});

test("client: a stale helper is replaced by a fresh launch before the first call", async () => {
  const path = socketPath();
  const old = await fakeHelper(path, { health: () => ({ pid: 1 }), key: () => { throw new Error("unknown op: key"); } });
  let fresh = null;
  let verified = 0;
  const c = new NativeClient({
    path, launchWaitMs: 2000, retryMs: 20,
    verify: async (cl) => { verified++; assert.equal((await cl.call("health", {}, { launch: false })).pid, 1); await old.close(); return true; },
    launch: async () => { fresh = await fakeHelper(path, { health: () => ({ pid: 2 }) }); },
  });
  try {
    await c.call("key", { app: "A", key: "Escape" });
    assert.ok(fresh, "the client launched a new helper");
    assert.deepEqual(fresh.seen.map((s) => s.op), ["key"]);
    assert.equal(verified, 1, "the relaunched helper is not checked again in the same open");
  } finally {
    c.close();
    await fresh?.close();
  }
});

function fakeX(states) {
  const calls = [];
  return {
    calls, canQuit: true,
    async quit(app) { calls.push(["quit", app]); return { state: states.shift(), name: app }; },
    async key(app, k) { calls.push(["key", app, k]); return "ok"; },
    async ax() { return "0 standard window"; },
    async frame() { return Buffer.alloc(0); },
  };
}

test("engine: an app still up after the quit gets Escape and a second quit", async () => {
  const x = fakeX(["running", "quit"]);
  const r = await new Engine(x, {}).plan({ app: "Chromium", steps: [{ quit: true }], state: "none" });
  assert.equal(r.ok, true, JSON.stringify(r.failed));
  assert.deepEqual(x.calls, [["quit", "Chromium"], ["key", "Chromium", "Escape"], ["quit", "Chromium"]]);
});

test("engine: still up after Escape, the step fails and says not to report it closed", async () => {
  const x = fakeX(["running", "running"]);
  const r = await new Engine(x, {}).plan({ app: "Edge", steps: [{ quit: true }], state: "none" });
  assert.equal(r.ok, false);
  assert.match(r.failed.error, /also after Escape: .* answer that dialog\. Until it quits, do not tell the user it is closed/);
});
