import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccountStore, restrictToUser } from "../src/account/store.js";

test("the ACL is set when a save creates the file and on the first save, not on every save", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "osd-store-")), "account.json");
  const calls = [];
  const store = new AccountStore(file, { restrict: (f) => { calls.push(f); return Promise.resolve(true); } });
  store.save({ token: "a" });
  store.update({ plan: "pro" });
  store.save({ token: "b" });
  assert.deepEqual(calls, [file], "overwriting keeps the file's DACL");
  store.clear();
  store.save({ token: "c" });
  assert.equal(calls.length, 2, "a recreated file is restricted again");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).token, "c");
  assert.equal(await store.restricted, true);
  const other = new AccountStore(file, { restrict: (f) => { calls.push(f); return Promise.resolve(true); } });
  other.save({ token: "d" });
  assert.equal(calls.length, 3, "a new process restricts a file an older version left open");
});

test("restrictToUser runs PowerShell without blocking, on Windows only", async () => {
  assert.equal(await restrictToUser("x", { os: "darwin", run: () => assert.fail("no PowerShell off Windows") }), false);
  const run = (cmd, args, opts, done) => {
    assert.equal(cmd, "powershell.exe");
    assert.match(args.at(-1), /'C:\\Users\\o''brien\\account\.json'$/);
    setImmediate(() => done(null));
  };
  const p = restrictToUser("C:\\Users\\o'brien\\account.json", { os: "win32", run });
  assert.equal(await p, true);
  assert.equal(await restrictToUser("f", { os: "win32", run: (c, a, o, done) => done(new Error("denied")) }), false);
});
