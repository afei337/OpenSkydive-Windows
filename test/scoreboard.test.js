// Public benchmark output: results are scrubbed before they are published, and the scoreboard is
// derived from them alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { scrub } from "../bench/compare/scrub.js";
import { build, markdown } from "../bench/scoreboard.js";

const row = (task, status, wallMs, extra = {}) => ({ task, app: "com.apple.calculator", rep: 1, status, wallMs, tapsBefore: 11, tapsDuring: 11, leftover: [], ...extra });

test("scrub hides other apps, temp and home paths and the executor log", () => {
  const out = scrub({
    host: { macos: "27.2.1", log: ["executor: connected", "turn ended"] },
    rows: [row("t", "pass", 10, {
      frontSeen: [{ app: "com.example.private", ms: 300 }, { app: "com.apple.calculator", ms: 50 }],
      frontBefore: "com.example.private", frontAfter: "com.apple.calculator",
      detail: `${process.env.TMPDIR || tmpdir()}/openskydive-compare/tree and /var/folders/ab/cd12/T/x and ${homedir()}/notes`,
    })],
  });
  assert.equal(out.host.log, undefined);
  assert.equal(out.host.logLines, 2);
  const r = out.rows[0];
  assert.deepEqual(r.frontSeen.map((f) => f.app), ["other", "com.apple.calculator"]);
  assert.equal(r.frontBefore, "other");
  assert.equal(r.frontAfter, "com.apple.calculator");
  assert.ok(!r.detail.includes("/var/folders") && !r.detail.includes(homedir()), r.detail);
  assert.match(r.detail, /^\$TMPDIR\/openskydive-compare\/tree/);
});

test("scoreboard counts passes, side effects and the fastest tool that passed every run", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-scoreboard-"));
  const stamp = { commit: "abc", tools: { native: "0.1.0" }, machine: { model: "M", chip: "C", cores: 1, memoryGb: 1 }, macos: "27", node: "v25" };
  writeFileSync(join(dir, "native.json"), JSON.stringify({ at: "2026-12-16T00:00:00Z", reps: 2, stamp, rows: [
    row("a", "pass", 100), row("a", "pass", 120), row("b", "pass", 900), row("b", "fail", 50), row("b", "skipped", 0)] }));
  writeFileSync(join(dir, "chatgpt.json"), JSON.stringify({ at: "2026-12-16T00:00:00Z", reps: 2, rows: [
    row("a", "pass", 400, { tapsDuring: 16 }), row("a", "pass", 500), row("b", "pass", 700), row("b", "pass", 800, { pointerMovedBySoftware: true })] }));
  const sb = build(dir);
  assert.equal(sb.tools.native.passed, 3);
  assert.equal(sb.tools.native.runs, 4);
  assert.equal(sb.tools.native.skipped, 1);
  assert.equal(sb.fastest.a, "native");
  assert.equal(sb.fastest.b, "chatgpt", "native failed a run of b, so it cannot be fastest there");
  assert.equal(sb.tools.chatgpt.maxExtraEventTaps, 5);
  assert.equal(sb.tools.chatgpt.pointerMovedBySoftware, 1);
  assert.equal(sb.tools["agent-desktop"], undefined);
  const md = markdown(sb);
  assert.match(md, /\| a \| \*\*120 \(2\/2\)\*\* \| 500 \(2\/2\) \|/, "an even count takes the upper middle, as report.js does");
  assert.match(md, /Runs passed \| 3\/4 \(1 skipped\) \| 4\/4/);
});
