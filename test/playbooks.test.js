import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadBuiltin, loadPlaybooks, matchPlaybooks, parsePlaybook, withPlaybooks } from "../src/agent/playbooks.js";

const FILM = "---\ntriggers: 昨天的视频, 昨天的片子，Yesterday's film\n---\nOpen the draft 排练; voice at 0.333 s.\n";

test("a playbook's triggers come from its header, its body is the rest", () => {
  const b = parsePlaybook("film", FILM);
  assert.deepEqual(b.triggers, ["昨天的视频", "昨天的片子", "Yesterday's film"]);
  assert.equal(b.body, "Open the draft 排练; voice at 0.333 s.");
  assert.deepEqual(parsePlaybook("bare", "no header").triggers, []);
});

test("an instruction that names a trigger gets the playbook appended, others are unchanged", () => {
  const books = [parsePlaybook("film", FILM)];
  assert.equal(matchPlaybooks("请打开我昨天的视频", books).length, 1);
  assert.equal(matchPlaybooks("recut YESTERDAY'S FILM", books).length, 1);
  assert.equal(withPlaybooks("打开计算器", books), "打开计算器");
  assert.match(withPlaybooks("用剪映剪一遍昨天的片子", books), /^用剪映剪一遍昨天的片子\n\n\[Playbook "film": the user's own notes for this task\]\nOpen the draft/);
});

test("playbooks load from a folder; a missing folder means none", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-pb-"));
  writeFileSync(join(dir, "film.md"), FILM);
  writeFileSync(join(dir, "notes.txt"), "ignored");
  assert.deepEqual(loadPlaybooks(dir).map((b) => b.name), ["film"]);
  assert.deepEqual(loadPlaybooks(join(dir, "missing")), []);
});

test("built-in skills marked playbook: true come in only when no playbook of the user's matches", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-sk-"));
  mkdirSync(join(dir, "editor"));
  writeFileSync(join(dir, "editor", "SKILL.md"), "---\nname: editor\nmetadata:\n  triggers: 剪映, timeline\n  playbook: true\n---\n# Editor\nUse the jianying step.\n");
  mkdirSync(join(dir, "plain"));
  writeFileSync(join(dir, "plain", "SKILL.md"), "---\nname: plain\nmetadata:\n  triggers: 剪映\n---\nNot a playbook.\n");
  const builtin = loadBuiltin(dir);
  assert.deepEqual(builtin.map((b) => [b.name, b.triggers]), [["editor", ["剪映", "timeline"]]]);
  assert.match(withPlaybooks("用剪映排一下", [], builtin), /\[Skill "editor": OpenSkydive's built-in guide for this kind of task\]\n# Editor/);
  const own = [parsePlaybook("film", FILM)];
  const both = withPlaybooks("用剪映剪一遍昨天的片子", own, builtin);
  assert.match(both, /\[Playbook "film"/);
  assert.doesNotMatch(both, /Skill "editor"/);
});

test("the shipped 剪映 skill is a built-in playbook", () => {
  const sk = loadBuiltin().find((b) => b.name === "jianying-rebuild");
  assert.ok(sk && sk.triggers.includes("剪映"));
  assert.ok(sk.body.length < 8000);
});

test("synced skills load from synced/ and local playbooks with the same name take priority", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-pb-sync-"));
  mkdirSync(join(dir, "synced"));
  writeFileSync(join(dir, "Film.md"), "---\ntriggers: 昨天的视频\n---\nLOCAL body.\n");
  writeFileSync(join(dir, "synced", "film.md"), "---\nname: film\ntriggers: 昨天的视频\n---\nSYNCED body.\n");
  writeFileSync(join(dir, "synced", "morning.md"), "---\nname: morning\ntriggers: 早安, morning brief\n---\nOpen Mail and Calendar.\n");
  const books = loadPlaybooks(dir);
  assert.deepEqual(books.map((b) => [b.name, !!b.synced]), [["Film", false], ["morning", true]]);
  assert.match(withPlaybooks("打开昨天的视频", books), /LOCAL body\./);
  assert.doesNotMatch(withPlaybooks("打开昨天的视频", books), /SYNCED body\./);
  assert.match(withPlaybooks("run morning brief", books), /Open Mail and Calendar\./);
});
