import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromDraft, loadSchedule, normalize, split } from "../src/jianying/schedule.js";
import { callsText, rebuildCalls, report } from "../src/jianying/rebuild.js";
import { jianyingCommand, runRebuild } from "../src/jianying/cli.js";
import { Engine } from "../src/engine.js";
import { laneOf } from "../src/tools.js";
import { FakeJianying } from "./jianying-fake.js";

const seg = (id, start, dur, src = 0) => ({ material_id: id, target_timerange: { start, duration: dur }, source_timerange: { start: src, duration: dur } });
const DRAFT = {
  fps: 30,
  materials: { videos: [{ id: "v", path: "/media/picture.mp4" }], audios: [{ id: "a", path: "/media/voice.wav" }, { id: "d", path: "/media/sfx/ding.wav" }, { id: "t", path: "/media/sfx/trim.wav" }] },
  tracks: [
    { type: "video", segments: [seg("v", 0, 333000), seg("v", 333000, 2000000, 333000), seg("v", 2333000, 5000000, 2333000)] },
    { type: "audio", segments: [seg("a", 333000, 9000000)] },
    { type: "audio", segments: [seg("d", 7696100, 997000), seg("d", 12000000, 997000), seg("t", 3000000, 500000, 250000)] },
    { type: "text", segments: [{ material_id: "x", target_timerange: { start: 0, duration: 1 } }] },
  ],
};

test("a draft gives each file's first start; cut pieces become cuts, repeats and trims are skipped with a reason", () => {
  const s = fromDraft(DRAFT);
  assert.deepEqual(s.clips, [{ name: "picture.mp4", at: 0, dur: 7.333, cuts: [0.333, 2.333] }, { name: "voice.wav", at: 0.333, dur: 9 }]);
  assert.deepEqual(s.skipped, [{ name: "ding.wav", reason: "used 2 times" }, { name: "trim.wav", reason: "starts inside the file (trimmed)" }]);
});

test("schedules take seconds or timecodes and file paths, join following pieces, refuse repeats, filter by name", () => {
  const s = normalize({ fps: 25, clips: [{ file: "sfx/b.wav", at: "00:00:01:05" }, { name: "a.mp4", at: 0 }] });
  assert.deepEqual(s.clips, [{ name: "a.mp4", at: 0 }, { name: "b.wav", at: 1.2 }]);
  const p = normalize([{ file: "v.mp4", at: 0, dur: 2, from: 0 }, { file: "v.mp4", at: 2, dur: 3, from: 2 }]);
  assert.deepEqual(p.clips, [{ name: "v.mp4", at: 0, dur: 5, cuts: [2] }]);
  assert.throws(() => normalize([{ name: "a", at: 1 }, { name: "a", at: 2 }]), /listed twice/);
  assert.throws(() => normalize([{ name: "a", at: -1 }]), /at must be/);
  assert.deepEqual(normalize([{ name: "a", at: 1 }, { name: "b", at: 2 }], { only: ["b"] }).clips, [{ name: "b", at: 2 }]);
  assert.throws(() => normalize([{ name: "a", at: 1 }], { only: ["z"] }), /no clip "z"/);
});

test("schedules load from JSON, a draft folder, a draft name, and an encrypted draft says so", () => {
  const home = mkdtempSync(join(tmpdir(), "osd-jy-"));
  const drafts = join(home, "Movies", "JianyingPro", "User Data", "Projects", "com.lveditor.draft");
  mkdirSync(join(drafts, "demo"), { recursive: true });
  writeFileSync(join(drafts, "demo", "draft_content.json"), JSON.stringify(DRAFT));
  writeFileSync(join(home, "plan.json"), JSON.stringify({ clips: [{ name: "x.wav", at: 2 }] }));
  writeFileSync(join(home, "locked.json"), "\u0000\u0013binary");
  const env = { HOME: home };
  assert.equal(loadSchedule("demo", { env }).clips.length, 2);
  assert.equal(loadSchedule(join(drafts, "demo"), { env }).clips.length, 2);
  assert.deepEqual(loadSchedule(join(home, "plan.json"), { env }).clips, [{ name: "x.wav", at: 2 }]);
  assert.throws(() => loadSchedule(join(home, "locked.json"), { env }), /encrypts a draft's content/);
  assert.throws(() => loadSchedule("nothing", { env }), /no schedule file, draft folder or draft named "nothing"/);
});

test("clips split round-robin among at most five named cursors", () => {
  const clips = ["a.mp4", "b.wav", "c.wav", "d.wav", "e.wav", "f.wav", "g.wav"].map((name, i) => ({ name, at: i }));
  const g = split(clips, 9);
  assert.equal(g.length, 5);
  assert.deepEqual(g.map((x) => x.cursor), ["a +1", "b +1", "c", "d", "e"]);
  assert.deepEqual(split(clips.slice(0, 1)).map((x) => x.cursor), ["a"]);
});

const SCHEDULE = normalize({ clips: [{ name: "picture.mp4", at: 0, dur: 6, from: 0 }, { name: "picture.mp4", at: 6, dur: 114, from: 6 }, { name: "voice.wav", at: 0.333, dur: 110 }, { name: "ding.wav", at: 7.6961, dur: 1 }, { name: "ring.wav", at: 17.5, dur: 1 }] });

test("the rebuild is start (place, cut while alone), build (cursors place the rest), verify", () => {
  const calls = rebuildCalls(SCHEDULE, { cursors: 3 });
  assert.deepEqual(calls.map((c) => `${c.phase}:${c.tool}`), ["start:act", "build:act_together", "verify:act"]);
  assert.deepEqual(calls[0].args.steps.map((s) => Object.keys(s.jianying)[0]), ["place", "snapping", "calibrate", "cut"]);
  assert.deepEqual(calls[0].args.steps[3].jianying.cut, { clip: "picture.mp4", at: [6] });
  const plans = calls[1].args.plans;
  assert.deepEqual(plans.flatMap((p) => p.steps[0].jianying.place.map((e) => e.name)), ["voice.wav", "ding.wav", "ring.wav"]);
  assert.deepEqual(calls[2].args.steps[0].jianying.verify[0], { clip: "picture.mp4", pieces: 2 });
  assert.match(callsText(SCHEDULE), /^Rebuild of 4 clip\(s\) at 30 fps\. With the draft open in 剪映's editor[\s\S]*\n3\. verify: act \{"app":"剪映"/);
});

// MCP results the way Runtime.call returns them, from an Engine over the simulated editor.
function engineCall(j) {
  const engine = new Engine(j, null);
  const seen = [];
  const call = async (name, args, client) => {
    seen.push(client);
    const { image, ...r } = await engine.plan(args);
    return { content: [{ type: "text", text: JSON.stringify(r) }], isError: !r.ok };
  };
  return { call, seen };
}

const FILES = [{ name: "picture.mp4", dur: 120 }, { name: "voice.wav", dur: 110 }, { name: "ding.wav", dur: 1 }, { name: "ring.wav", dur: 1 }];

test("a rebuild through the engine lands every clip on its frame, with one client per cursor", async () => {
  const j = new FakeJianying({ cards: FILES });
  const { call, seen } = engineCall(j);
  const { phases, rows } = await runRebuild(rebuildCalls(SCHEDULE), call);
  assert.deepEqual(phases.map((p) => [p.phase, p.ok]), [["start", true], ["build", true], ["verify", true]]);
  assert.deepEqual(rows.map((r) => r.frames), [0, 0, 0, 0]);
  assert.deepEqual(j.clips.get("picture.mp4").cuts, [6]);
  assert.ok(seen.includes("voice") && seen.includes("ring"), seen.join(","));
  assert.match(report({ schedule: SCHEDULE, phases, rows, app: "剪映" }), /On the target frame: 4\/4[\s\S]*\| ding.wav \| 00:00:07:21 \| 00:00:07:21 \| 0 \| playhead frame \|[\s\S]*picture.mp4: 2 of 2 pieces/);
});

test("a failed start stops the rebuild", async () => {
  const j = new FakeJianying({ cards: [{ name: "voice.wav", dur: 1 }] });
  const { call } = engineCall(j);
  const { phases, rows } = await runRebuild(rebuildCalls(SCHEDULE), call);
  assert.deepEqual(phases.map((p) => [p.phase, p.ok]), [["start", false]]);
  assert.match(phases[0].error, /no media card "picture.mp4"/);
  assert.equal(rows, null);
});

test("jianying steps are pointer-only, so act_together plans of them share 剪映", () => {
  assert.equal(laneOf("act", { app: "剪映", steps: [{ jianying: { align: [] } }] }).shared, true);
});

test("the command prints a schedule and a dry run without touching the service", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-jy-"));
  writeFileSync(join(dir, "s.json"), JSON.stringify({ clips: [{ name: "a.wav", at: 1 }, { name: "b.mp4", at: 0 }] }));
  const out = [];
  const call = () => { throw new Error("no service calls in a dry run"); };
  assert.equal(await jianyingCommand(["schedule", join(dir, "s.json")], { out: (s) => out.push(s), call }), 0);
  assert.deepEqual(JSON.parse(out[0]).clips.map((c) => c.name), ["b.mp4", "a.wav"]);
  assert.equal(await jianyingCommand(["rebuild", join(dir, "s.json"), "--dry-run"], { out: (s) => out.push(s), call }), 0);
  assert.match(out[1], /^Rebuild of 2 clip/);
  assert.equal(await jianyingCommand(["nope"], { err: () => {} }), 2);
});
