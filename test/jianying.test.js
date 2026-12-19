import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePng, decodePng } from "../src/executor/native/png.js";
import { cardLabel, cardName, cards, clips } from "../src/jianying/names.js";
import { addPoints, fitRuler, snapColour, timecode, toFrame } from "../src/jianying/geometry.js";
import { add, snapping } from "../src/jianying/ops.js";
import { align, calibrate, verify } from "../src/jianying/timeline.js";
import { verifyRows } from "../src/jianying/rebuild.js";
import { cut, place, seek } from "../src/jianying/place.js";
import { FakeJianying } from "./jianying-fake.js";

const ENC = (n) => `material.library.item.ab12%2CAAAA-1%2Ccd34.${encodeURIComponent(n)}.apply`;
const DUMP = `0 window\n\t1 按钮 ${ENC("voice.wav")}, Secondary Actions: Raise\n\t2 文本 Description: ${ENC("voice.wav")}\n` +
  `\t3 按钮 ${ENC("画面 一.mp4")}, Secondary Actions: Raise\n\t4 文本 Description: MTLSAudioP:voice.wav\n\t5 文本 Description: MTLSVideoP:画面 一.mp4, Value: x`;

test("card labels decode to file names; a missing or doubled card names what the panel shows", () => {
  assert.equal(cardName(ENC("人声.wav")), "人声.wav");
  assert.deepEqual(cards(DUMP).map((c) => c.name), ["voice.wav", "画面 一.mp4"]);
  assert.equal(cardLabel(DUMP, "画面 一.mp4"), ENC("画面 一.mp4"));
  assert.throws(() => cardLabel(DUMP, "ding.wav"), /no media card "ding.wav".*voice.wav, 画面 一.mp4/);
  const twice = `${DUMP}\n\t9 按钮 material.library.item.ff%2CBBBB%2Cee.voice.wav.apply`;
  assert.throws(() => cardLabel(twice, "voice.wav"), /2 media cards/);
  assert.deepEqual(clips(DUMP), { "voice.wav": "MTLSAudioP:voice.wav", "画面 一.mp4": "MTLSVideoP:画面 一.mp4" });
});

test("geometry: add points either way, a ruler fit, frames and timecodes", () => {
  assert.deepEqual(addPoints([200, 100], "plus"), { card: [154, 75], plus: [200, 100] });
  assert.deepEqual(addPoints([200, 100], "card"), { card: [200, 100], plus: [246, 125] });
  const pts = [100, 600, 1100].map((x) => ({ x, t: Math.round(((x - 40) / 13.825) * 30) / 30 }));
  const fit = fitRuler(pts);
  assert.ok(Math.abs(fit.pps - 13.825) < 0.01 && Math.abs(fit.x0 - 40) < 0.5 && fit.residual < 1 / 30);
  assert.throws(() => fitRuler([{ x: 1, t: 2 }, { x: 5, t: 2 }]), /did not move/);
  assert.equal(timecode(68.7865, 30), "00:01:08:24");
  assert.equal(timecode(7.6961, 30), "00:00:07:21");
  assert.deepEqual(toFrame([300, 150], { x: 100, y: 50, width: 1000, height: 500 }, { width: 500, height: 250 }), [100, 50]);
});

test("the snapping switch reads teal as on, white as off, anything else as unknown", () => {
  const img = (rgb) => {
    const data = Buffer.alloc(20 * 20 * 4, 30);
    for (let y = 8; y < 12; y++) for (let x = 8; x < 12; x++) data.set([...rgb, 255], (y * 20 + x) * 4);
    return decodePng(encodePng({ width: 20, height: 20, data }));
  };
  assert.equal(snapColour(img([40, 200, 190]), 10, 10, 4), "on");
  assert.equal(snapColour(img([235, 235, 235]), 10, 10, 4), "off");
  assert.equal(snapColour(img([30, 30, 30]), 10, 10, 4), null);
});

const CARDS = [{ name: "picture.mp4", dur: 120 }, { name: "voice.wav", dur: 110 }, { name: "ding.wav", dur: 1 }, { name: "ring.wav", dur: 1 }];
const ctx = { fps: 30, appearMs: 50 };

test("add finds each card by name, clicks it and its +, and records where the clip landed", async () => {
  const j = new FakeJianying({ cards: CARDS });
  const note = await add(j, "剪映", ["picture.mp4", "voice.wav"], ctx);
  assert.match(note, /picture.mp4: on the timeline at 0.000 s; voice.wav: on the timeline at 0.000 s/);
  assert.deepEqual([...j.clips.keys()], ["picture.mp4", "voice.wav"]);
  assert.match(await add(j, "剪映", ["voice.wav"], ctx), /already on the timeline/);
  await assert.rejects(add(j, "剪映", ["missing.wav"], ctx), /no media card "missing.wav"/);
});

test("add learns which element .apply is: the + itself works after the card guess fails", async () => {
  const j = new FakeJianying({ cards: CARDS, applyIs: "plus" });
  await add(j, "剪映", ["ding.wav", "ring.wav"], ctx);
  assert.deepEqual([...j.clips.keys()], ["ding.wav", "ring.wav"]);
  // The second card took two clicks: the mode that worked was remembered.
  assert.equal(j.clicks.length, 6);
});

test("snapping reads the switch, turns it off, and restore puts back what it was", async () => {
  const j = new FakeJianying({ cards: CARDS, snapping: true });
  assert.equal(await snapping(j, "剪映", "read", { maxWidth: 640 }), "snapping is on");
  assert.equal(await snapping(j, "剪映", "off", { maxWidth: 640 }), "snapping turned off");
  assert.equal(j.snapping, false);
  assert.equal(await snapping(j, "剪映", "off", { maxWidth: 640 }), "snapping was already off");
  assert.equal(await snapping(j, "剪映", "restore", { maxWidth: 640 }), "snapping turned on again");
  assert.equal(j.snapping, true);
  assert.equal(j.size.width, 640, "frames are captured at the plan's max_width");
});

test("calibrate fits pt/s and 0 s from ruler clicks with one clip on the timeline, and leaves the playhead at 0 s", async () => {
  const j = new FakeJianying({ cards: CARDS, pps: 13.825, x0: 640 });
  await add(j, "剪映", ["picture.mp4"], ctx);
  const note = await calibrate(j, "剪映", ctx);
  assert.match(note, /^timeline: 13\.8[12]\d pt\/s, 0 s at x 6(39|40)\./);
  assert.equal(j.playhead, 0);
});

test("seek closes the loop onto the target frame; place adds each file there, the cursor on the new clip", async () => {
  const j = new FakeJianying({ cards: CARDS, pps: 13.825, x0: 640 });
  const events = [];
  const c = { ...ctx, onStep: (e) => events.push(e) };
  await place(j, "剪映", [{ name: "picture.mp4", at: 0 }], c);
  await calibrate(j, "剪映", ctx);
  assert.equal(await seek(j, "剪映", 40.0167, ctx), 1201);
  j.x0 += 0.3; // the measured 0 s off by 0.3 pt: the loop still lands on the frame
  await Promise.all([
    place(j, "剪映", [{ name: "voice.wav", at: 0.333 }, { name: "ring.wav", at: 17.5142 }], c),
    place(j, "剪映", [{ name: "ding.wav", at: 7.6961 }], c),
  ]);
  assert.deepEqual(["voice.wav", "ding.wav", "ring.wav"].map((n) => Math.round(j.clips.get(n).start * 30)), [10, 231, 525]);
  const drags = events.filter((e) => e.action === "drag").map((e) => e.label);
  assert.deepEqual(drags.sort(), ["ding.wav", "picture.mp4", "ring.wav", "voice.wav"]);
  assert.ok(!events.some((e) => /card|\+ /.test(e.label ?? "")), "the cursor never goes to the media panel");
});

test("cut splits the clip at each time; verify counts the pieces and estimates starts from positions", async () => {
  const j = new FakeJianying({ cards: CARDS, pps: 13.825, x0: 640 });
  await place(j, "剪映", [{ name: "picture.mp4", at: 0 }], ctx);
  await calibrate(j, "剪映", ctx);
  await Promise.all([cut(j, "剪映", { clip: "picture.mp4", at: [2.583, 9.633] }, ctx), place(j, "剪映", [{ name: "ding.wav", at: 7.6961 }], ctx)]);
  assert.deepEqual(j.clips.get("picture.mp4").cuts.map((t) => Math.round(t * 30)), [77, 289]);
  const rows = verifyRows(await verify(j, "剪映", [{ clip: "picture.mp4", pieces: 3 }, { clip: "ding.wav", at: 7.6961, dur: 1 }], ctx));
  assert.deepEqual(rows.map((r) => [r.clip, r.frames, r.by]), [["picture.mp4", 0, "AX pieces"], ["ding.wav", 0, "playhead frame"]]);
});

test("align moves a clip to its time at the measured scale", async () => {
  const j = new FakeJianying({ cards: CARDS });
  await add(j, "剪映", ["picture.mp4", "ding.wav"], ctx);
  await calibrate(j, "剪映", ctx);
  await align(j, "剪映", [{ clip: "ding.wav", at: 7.6961 }], ctx);
  assert.equal(Math.round(j.clips.get("ding.wav").start * 30), 231);
});

test("align, place after 0 s and cut need a calibration first", async () => {
  const j = new FakeJianying({ cards: CARDS });
  await assert.rejects(align(j, "other", [{ clip: "ding.wav", at: 1 }], ctx), /calibrate/);
  await assert.rejects(place(j, "other2", [{ name: "ding.wav", at: 1 }], ctx), /calibrate/);
  await assert.rejects(calibrate(new FakeJianying({ cards: CARDS }), "剪映", ctx), /put a clip on the timeline first/);
});
