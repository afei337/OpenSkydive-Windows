import { test } from "node:test";
import assert from "node:assert/strict";
import { executorConfig } from "../src/config.js";
import { createExecutor } from "../src/executor/native/backend.js";
import { NativeExecutor } from "../src/executor/native.js";
import { OpenSkydiveExecutor } from "../src/executor/openskydive.js";
import { findHelper, helperCandidates, launchHelper } from "../src/executor/native/helper.js";
import { doctorLines } from "../src/executor/native/doctor.js";
import { Engine } from "../src/engine.js";
import { fakeHelper, socketPath } from "./native-fake.js";
import { darwin } from "../src/platform/darwin.js";
import { win32Platform } from "../src/platform/win32.js";

test("executor config: chatgpt by default, native from the file or OPENSKYDIVE_EXECUTOR", () => {
  assert.deepEqual(executorConfig({}), { backend: "native", app: "/Applications/ChatGPT.app" });
  assert.equal(executorConfig({}, { executor: { backend: "native" } }).backend, "native");
  assert.equal(executorConfig({ OPENSKYDIVE_EXECUTOR: "chatgpt" }, { executor: { backend: "native" } }).backend, "chatgpt");
  assert.equal(executorConfig({}, { chatgptApp: "/X/ChatGPT.app" }).app, "/X/ChatGPT.app");
  const n = executorConfig({ OPENSKYDIVE_EXECUTOR: "native", OPENSKYDIVE_NATIVE_SOCKET: "/s.sock" }, { executor: { nativeApp: "/N.app" } });
  assert.deepEqual(n, { backend: "native", app: "/Applications/ChatGPT.app", nativeApp: "/N.app", socket: "/s.sock" });
  assert.throws(() => executorConfig({ OPENSKYDIVE_EXECUTOR: "codex" }), /chatgpt or native, not "codex"/);
});

test("createExecutor picks the backend", () => {
  assert.ok(createExecutor({ backend: "native", socket: "/nope.sock" }) instanceof NativeExecutor);
  assert.ok(createExecutor({ backend: "chatgpt", app: "/Applications/ChatGPT.app" }, undefined, darwin) instanceof OpenSkydiveExecutor);
  assert.ok(createExecutor({}, undefined, darwin) instanceof OpenSkydiveExecutor);
  assert.throws(() => createExecutor({ backend: "x" }), /one of chatgpt, native/);
  const win = win32Platform({ env: {}, home: "C:\\Users\\u", user: "u" });
  assert.ok(createExecutor({}, undefined, win) instanceof NativeExecutor, "Windows has only the native backend");
  assert.throws(() => createExecutor({ backend: "chatgpt" }, undefined, win), /not available on Windows; use the native backend/);
});

test("helper lookup: explicit path only, else bundled, /Applications, repo build; launched hidden", async () => {
  assert.deepEqual(helperCandidates("/E.app", darwin), ["/E.app"]);
  assert.equal(findHelper("/E.app", () => false, darwin), null);
  const list = helperCandidates(undefined, darwin);
  assert.deepEqual(list.slice(-3, -1), ["/Applications/OpenSkydive.app/Contents/Helpers/OpenSkydiveNative.app", "/Applications/OpenSkydiveNative.app"]);
  assert.match(list.at(-1), /native\/build\/OpenSkydiveNative\.app$/);
  assert.equal(findHelper(undefined, (p) => p === list.at(-1), darwin), list.at(-1));
  const calls = [];
  const os = { os: darwin };
  await launchHelper("/H.app", (cmd, args, opts, cb) => { calls.push([cmd, ...args]); cb(null, "", ""); }, os);
  assert.deepEqual(calls, [["/usr/bin/open", "-g", "-j", "-a", "/H.app"]]);
  await assert.rejects(launchHelper("/H.app", (c, a, o, cb) => cb(new Error("x"), "", "LSOpen failed"), os), /could not launch \/H\.app: LSOpen failed/);
});

test("the plan engine runs on the native backend: click, type, wait for AX text", async () => {
  const path = socketPath();
  let typed = "";
  const h = await fakeHelper(path, {
    type: (r) => { typed += r.text; return {}; },
    ax: () => ({ text: `0 standard window Calculator\n\t7 text Value: ${typed}` }),
  });
  const x = new NativeExecutor({ socket: path, timeoutMs: 2000 });
  const engine = new Engine(x, {}, { pollMs: 10 });
  try {
    const r = await engine.plan({ app: "Calculator", steps: [{ click: 17 }, { type: "42" }, { wait: { ax_contains: "Value: 42" } }] });
    assert.equal(r.ok, true, JSON.stringify(r.failed));
    assert.match(r.state, /Value: 42/);
    await x.reset();
    assert.deepEqual(h.ops().filter((o) => o !== "ax"), ["click", "type", "reset"]);
  } finally {
    await x.close();
    await h.close();
  }
});

test("doctor reports both backends and the helper's grants", async () => {
  const path = socketPath();
  const h = await fakeHelper(path, { hash: () => { throw new Error("permission: screen-recording"); } });
  try {
    const lines = await doctorLines({ backend: "native", app: "/nope/ChatGPT.app", socket: path }, {
      validate: () => { throw new Error("no runtime"); }, findHelper: () => "/H.app", platform: darwin,
    });
    assert.equal(lines[0], "executor[chatgpt]  NOT READY: no runtime");
    assert.match(lines.join("\n"), /executor\[native, active\]  helper answers/);
    assert.match(lines.join("\n"), /accessibility: ok/);
    assert.match(lines.join("\n"), /screen recording: NOT GRANTED \(permission: screen-recording\)/);
  } finally {
    await h.close();
  }
  const none = await doctorLines({ socket: "/nope.sock" }, { validate: () => ({ app: "/A" }), findHelper: () => null, exists: () => false, platform: darwin });
  assert.equal(none[0], "executor[chatgpt, active]  computer-use runtime found in /A");
  assert.match(none[1], /executor\[native\]  NOT READY: OpenSkydiveNative\.app not found/);
});
