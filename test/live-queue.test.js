import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { platform, darwin } from "../src/platform/index.js";
import { win32Platform } from "../src/platform/win32.js";
import { HELD_ENV, HOLDER, SHARED_HELD_ENV, enterLiveQueue, holderOf, listQueue, queueCommand, startOf } from "../src/live-queue.js";

const scratch = () => mkdtempSync(join(tmpdir(), "osd-queue-"));
const quiet = { pollMs: 30, log() {} };
const MODULE = new URL("../src/live-queue.js", import.meta.url).href;

// A separate process that holds the queue for `holdMs` and records when it ran.
function holder(dir, out, label, holdMs, { early = false } = {}) {
  const code = `import { enterLiveQueue } from ${JSON.stringify(MODULE)};
    ${early ? "const now = Date.now; let first = true; Date.now = () => (first ? ((first = false), 1) : now());" : ""}
    import { appendFileSync } from "node:fs";
    const release = await enterLiveQueue(${JSON.stringify(label)}, { dir: ${JSON.stringify(dir)}, pollMs: 30, log() {} });
    appendFileSync(${JSON.stringify(out)}, "start ${label} " + Date.now() + "\\n");
    await new Promise((ok) => setTimeout(ok, ${holdMs}));
    appendFileSync(${JSON.stringify(out)}, "end ${label} " + Date.now() + "\\n");
    release();`;
  const env = { ...process.env };
  delete env[HELD_ENV];
  delete env[SHARED_HELD_ENV];
  const p = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: "inherit", env });
  return new Promise((ok) => p.on("exit", ok));
}

test("tickets of dead or reused pids are dropped", () => {
  const dir = scratch();
  writeFileSync(join(dir, "0000000000001-999999.json"), JSON.stringify({ pid: 999999, start: "x", label: "gone" }));
  writeFileSync(join(dir, "0000000000002-1.json"), JSON.stringify({ pid: process.pid, start: "not this process", label: "reused" }));
  assert.deepEqual(listQueue(dir), []);
  assert.equal(existsSync(join(dir, "0000000000001-999999.json")), false);
});

test("holders run one at a time, in arrival order", async () => {
  const dir = scratch();
  const out = join(scratch(), "log");
  const a = holder(dir, out, "A", 400);
  await new Promise((ok) => setTimeout(ok, 150));
  const b = holder(dir, out, "B", 100);
  await Promise.all([a, b]);
  const lines = readFileSync(out, "utf8").trim().split("\n").map((l) => l.split(" "));
  assert.deepEqual(lines.map((l) => `${l[0]} ${l[1]}`), ["start A", "end A", "start B", "end B"]);
  assert.ok(Number(lines[2][2]) >= Number(lines[1][2]), "B starts only after A ends");
  assert.deepEqual(listQueue(dir), []);
});

test("a waiter whose holder dies moves up", async () => {
  const dir = scratch();
  mkdirSync(dir, { recursive: true });
  const sleeper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"]);
  await new Promise((ok) => setTimeout(ok, 100));
  writeFileSync(join(dir, "0000000000001-1.json"), JSON.stringify({ pid: sleeper.pid, start: startOf(sleeper.pid), label: "crashes" }));
  assert.equal(listQueue(dir).length, 1);
  setTimeout(() => sleeper.kill("SIGKILL"), 200);
  const t0 = Date.now();
  const release = await enterLiveQueue("next", { dir, ...quiet });
  assert.ok(Date.now() - t0 >= 150, "waited for the holder");
  release();
});

test("a child of the holder passes straight through", async () => {
  const dir = scratch();
  const release = await enterLiveQueue("outer", { dir, ...quiet });
  assert.ok(process.env[HELD_ENV]);
  const inner = await enterLiveQueue("inner", { dir, ...quiet });
  assert.equal(listQueue(dir).length, 1, "no second ticket");
  inner();
  release();
  assert.equal(process.env[HELD_ENV], undefined);
  assert.deepEqual(listQueue(dir), []);
});

test("queue runs a command and returns its exit code", async () => {
  const dir = scratch();
  assert.equal(await queueCommand(["--", process.execPath, "-e", "process.exit(3)"], { dir }), 3);
  assert.deepEqual(listQueue(dir), []);
});

test("eight holders started at once never overlap", async () => {
  const dir = scratch();
  const out = join(scratch(), "log");
  await Promise.all(Array.from({ length: 8 }, (_, i) => holder(dir, out, `H${i}`, 60)));
  const ev = readFileSync(out, "utf8").trim().split("\n").map((l) => l.split(" "));
  assert.equal(ev.length, 16);
  for (let i = 0; i < ev.length; i += 2) {
    assert.equal(ev[i][0], "start");
    assert.equal(ev[i + 1][0], "end");
    assert.equal(ev[i][1], ev[i + 1][1], `${ev[i][1]} ran alone`);
  }
});

test("a dead holder's lock is reaped", async () => {
  const dir = scratch();
  writeFileSync(join(dir, HOLDER), JSON.stringify({ pid: 999999, start: "x", ticket: "0000000000001-999999.json" }));
  const release = await enterLiveQueue("after a crash", { dir, ...quiet });
  assert.equal(holderOf(dir).pid, process.pid);
  release();
  assert.equal(holderOf(dir), null);
});

test("a TEST_QUEUE_HELD entry from the host tool passes through", async () => {
  const dir = scratch();
  const release = await enterLiveQueue("outer", { dir, ...quiet });
  const name = holderOf(dir).ticket;
  delete process.env[HELD_ENV];
  process.env[SHARED_HELD_ENV] = [`/elsewhere/x.json`, `${realpathSync(dir)}/${name}`].join(platform.heldSeparator);
  const inner = await enterLiveQueue("inner", { dir, ...quiet });
  assert.equal(listQueue(dir).length, 1, "no second ticket");
  inner();
  release();
});

test("a ticket stamped earlier but written later waits for the holder", async () => {
  // Stamping and writing a ticket are not one step: a later arrival can list itself alone at the
  // head, and then an earlier-stamped ticket lands in front of it. The holder lock keeps it single.
  const dir = scratch();
  const out = join(scratch(), "log");
  const release = await enterLiveQueue("A", { dir, ...quiet });
  const b = holder(dir, out, "B", 10, { early: true });
  await new Promise((ok) => setTimeout(ok, 400));
  const freed = Date.now();
  release();
  await b;
  const start = Number(readFileSync(out, "utf8").split("\n")[0].split(" ")[2]);
  assert.ok(start >= freed, `B started ${freed - start} ms before A released`);
});

test("queue --app approves and starts apps for the run and revokes only what it added", async () => {
  const dir = scratch();
  const approvals = join(scratch(), "approvals.json");
  writeFileSync(approvals, JSON.stringify({ approvedBundleIdentifiers: ["com.example.kept"] }));
  const launched = [];
  const seen = join(scratch(), "seen");
  const probe = `require("fs").writeFileSync(${JSON.stringify(seen)}, require("fs").readFileSync(${JSON.stringify(approvals)}, "utf8"))`;
  const code = await queueCommand(["--app", "com.example.kept", "--app", "com.example.new", "--", process.execPath, "-e", probe], { dir, approvals, launch: (id) => launched.push(id), os: darwin });
  assert.equal(code, 0);
  assert.deepEqual(launched, ["com.example.kept", "com.example.new"]);
  assert.deepEqual(JSON.parse(readFileSync(seen, "utf8")).approvedBundleIdentifiers, ["com.example.kept", "com.example.new"]);
  assert.deepEqual(JSON.parse(readFileSync(approvals, "utf8")).approvedBundleIdentifiers, ["com.example.kept"]);
  assert.deepEqual(listQueue(dir), []);
});

test("queue --app refuses a high-risk app and runs nothing", async () => {
  const dir = scratch();
  const approvals = join(scratch(), "approvals.json");
  const launched = [];
  const code = await queueCommand(["--app", "com.apple.Terminal", "--", process.execPath, "-e", "process.exit(0)"], { dir, approvals, launch: (id) => launched.push(id), os: darwin });
  assert.equal(code, 2);
  assert.deepEqual(launched, []);
  assert.deepEqual(listQueue(dir), []);
});

test("queue --app on Windows keys apps as trust does and leaves the start to the helper", async () => {
  const dir = scratch();
  const approvals = join(scratch(), "approvals.json");
  const os = win32Platform({ env: {}, home: "C:\\Users\\u", user: "u" });
  const seen = join(scratch(), "seen");
  const probe = `require("fs").writeFileSync(${JSON.stringify(seen)}, require("fs").readFileSync(${JSON.stringify(approvals)}, "utf8"))`;
  const log = console.log;
  const said = [];
  console.log = (m) => said.push(m);
  let code;
  try {
    code = await queueCommand(["--app", "C:\\Windows\\System32\\Notepad.EXE", "--app", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "--", process.execPath, "-e", probe], { dir, approvals, os });
  } finally { console.log = log; }
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(readFileSync(seen, "utf8")).approvedBundleIdentifiers, ["notepad.exe", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"]);
  assert.deepEqual(JSON.parse(readFileSync(approvals, "utf8")).approvedBundleIdentifiers, []);
  assert.match(said.join("\n"), /left for the helper to start in the background/);
  assert.equal(await queueCommand(["--app", "a/b?c", "--", process.execPath, "-e", "0"], { dir, approvals, os }), 2);
});
