import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listApproved } from "../src/executor/approvals.js";
import { bundleIdOf, trust as trustOn } from "../src/trust.js";
import { darwin } from "../src/platform/darwin.js";
import { win32 } from "../src/platform/win32.js";

const trust = (args, opts) => trustOn(args, { os: darwin, ...opts });

const scratch = () => join(mkdtempSync(join(tmpdir(), "osd-trust-")), "approvals.json");

test("trust allow, list and revoke round-trip", () => {
  const path = scratch();
  const lines = [];
  const log = (l) => lines.push(l);
  assert.equal(trust(["allow", "com.apple.calculator"], { path, log }), 0);
  assert.equal(trust(["allow", "com.apple.TextEdit"], { path, log }), 0);
  assert.equal(trust(["revoke", "com.apple.calculator"], { path, log }), 0);
  assert.equal(trust(["revoke", "com.apple.calculator"], { path, log }), 0);
  assert.equal(trust(["list"], { path, log }), 0);
  assert.deepEqual(lines, ["allowed: com.apple.calculator", "allowed: com.apple.TextEdit", "revoked: com.apple.calculator",
    "com.apple.calculator was not allowed", "com.apple.TextEdit"]);
  assert.deepEqual(listApproved(path), ["com.apple.TextEdit"]);
});

test("trust refuses high-risk apps, junk ids and bad usage", () => {
  const path = scratch();
  assert.equal(trust(["allow", "com.google.Chrome"], { path }), 2);
  assert.equal(trust(["allow", "not an id"], { path }), 2);
  assert.equal(trust(["frobnicate", "com.apple.calculator"], { path }), 2);
  assert.deepEqual(listApproved(path), []);
});

test("bundleIdOf reads an .app bundle", { skip: process.platform !== "darwin" }, () => {
  assert.equal(bundleIdOf("/System/Applications/Calculator.app"), "com.apple.calculator");
});

test("on Windows, trust keys apps by image name or AUMID and refuses high-risk ones", () => {
  const path = scratch();
  const lines = [];
  const t = (args) => trustOn(args, { path, log: (l) => lines.push(l), os: win32 });
  assert.equal(t(["allow", "C:\\Windows\\System32\\Notepad.EXE"]), 0);
  assert.equal(t(["allow", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"]), 0);
  assert.equal(t(["allow", "msedge"]), 2);
  assert.equal(t(["allow", "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App"]), 2);
  assert.equal(t(["revoke", "notepad"]), 0);
  assert.deepEqual(lines, ["allowed: notepad.exe", "allowed: Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "revoked: notepad.exe"]);
  assert.deepEqual(listApproved(path), ["Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"]);
});
