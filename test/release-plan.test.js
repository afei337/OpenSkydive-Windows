import { test } from "node:test";
import assert from "node:assert/strict";
import { bumpVersion, draftNotes, nextVersion, shipped } from "../src/release/plan.js";

test("only app, service, helper and package changes count as shipped", () => {
  assert.equal(shipped(["site/index.html", "docs/a.md"]), false);
  assert.equal(shipped(["docs/a.md", "src/http.js"]), true);
  assert.equal(shipped(["package.json"]), true);
  assert.equal(shipped(["app-winx/x.cs", "srcx/y.js"]), false);
});

test("the next version bumps the patch of the last tag, or uses the package version first", () => {
  assert.equal(nextVersion(null, "0.1.0"), "0.1.0");
  assert.equal(nextVersion("v0.1.9", "0.1.0"), "0.1.10");
  assert.equal(nextVersion("v1.2", "0.1.0"), "1.2.1");
});

test("draft notes list issue-linked fixes first and keep the install line", () => {
  const notes = draftNotes("0.1.1", [
    { subject: "app: tidy settings", body: "" },
    { subject: "src: command bar opens again", body: "Fixes #12\nFixes #12" },
  ], "https://github.com/x/y");
  assert.match(notes, /^# OpenSkydive v0\.1\.1/);
  assert.ok(notes.indexOf("## Fixed") < notes.indexOf("## Changes"));
  assert.match(notes, /command bar opens again \(#12\)/);
  assert.match(notes, /OpenSkydive-0\.1\.1\.zip/);
  assert.match(notes, /OpenSkydive-0\.1\.1\.dmg/);
});

test("the version bump keeps the files' formatting", () => {
  const pkg = '{\n  "name": "openskydive",\n  "version": "0.1.0",\n  "bin": { "openskydive": "bin/openskydive.js" }\n}\n';
  const lock = '{\n  "name": "openskydive",\n  "version": "0.1.0",\n  "packages": {\n    "": {\n      "name": "openskydive",\n      "version": "0.1.0"\n    },\n    "node_modules/x": {\n      "version": "0.1.0"\n    }\n  }\n}\n';
  const out = bumpVersion(pkg, lock, "0.1.1");
  assert.equal(out.pkg, pkg.replace('"version": "0.1.0"', '"version": "0.1.1"'));
  assert.equal(out.lock.match(/"version": "0\.1\.1"/g).length, 2);
  assert.match(out.lock, /"node_modules\/x": \{\n {6}"version": "0\.1\.0"/);
});
