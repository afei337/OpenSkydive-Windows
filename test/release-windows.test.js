import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { psq, taskScript } from "../src/release/windows.js";
import { draftNotes, shipped } from "../src/release/plan.js";

test("Windows app and helper changes count as shipped", () => {
  assert.equal(shipped(["app-win/src/OpenSkydive.Win/Shell/TrayIcon.cs"]), true);
  assert.equal(shipped(["native-win/src/main.rs"]), true);
  assert.equal(shipped(["app-winx/a.cs"]), false);
});

test("PowerShell literals double their single quotes", () => {
  assert.equal(psq("C:\\Users\\o'neil\\x"), "'C:\\Users\\o''neil\\x'");
});

test("the build task runs package.ps1 with the version and records its exit code", () => {
  const s = taskScript("C:\\w\\0.1.1", "0.1.1");
  assert.match(s, /package\.ps1' -Version '0\.1\.1' -OutDir 'C:\\w\\0\.1\.1\\out'/);
  assert.match(s, /2>&1 \| Out-File -Encoding utf8 'C:\\w\\0\.1\.1\\build\.log'/);
  assert.match(s, /done\.txt' -Value \$LASTEXITCODE$/);
});

test("draft notes name the Windows installer only when one was built", () => {
  assert.match(draftNotes("0.1.2", [], "https://x", { windows: true }), /OpenSkydive-Setup-0\.1\.2\.exe/);
  assert.doesNotMatch(draftNotes("0.1.2", [], "https://x"), /Setup/);
});

test("publish refuses an unsigned or changed Windows installer", async () => {
  process.env.OPENSKYDIVE_RELEASE_DIR = mkdtempSync(join(tmpdir(), "osd-rel-"));
  const { windowsAssets } = await import(`../src/release/run.js?${Date.now()}`);
  const dir = mkdtempSync(join(tmpdir(), "osd-win-"));
  const setup = join(dir, "OpenSkydive-Setup-0.1.2.exe");
  writeFileSync(setup, "installer");
  const sha = createHash("sha256").update("installer").digest("hex");
  const c = { version: "0.1.2", windows: { setup, setup_sha256: sha, signed: false } };
  assert.deepEqual(windowsAssets({ version: "0.1.2" }), []);
  assert.throws(() => windowsAssets(c), /not signed/);
  const assets = windowsAssets(c, { unsignedWindows: true });
  assert.equal(assets[0], setup);
  assert.match(assets[1], /OpenSkydive-Setup\.exe$/);
  assert.throws(() => windowsAssets({ ...c, windows: { ...c.windows, signed: true, setup_sha256: "0" } }), /changed since prepare/);
});
