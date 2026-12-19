import { test } from "node:test";
import assert from "node:assert/strict";
import { shiftStep, parseTime, calibration } from "../src/shift.js";

// A timeline with a 10 pt drag threshold: the clip's centre in points, 9.264 pt per second, snapping that pulls a landing to
// the nearest whole 2/3 s unless the snap switch is off, and a totalProgress readout that moves
// with the clip's end.
function timeline({ snapping = true, readout = true } = {}) {
  const PT = 9.264;
  const s = { x: 1145, clicks: 0, drags: 0, snap: snapping };
  const fmt = (sec) => { const f = Math.round((sec % 1) * 30); const t = Math.floor(sec); return `00:0${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}:${String(f).padStart(2, "0")}`; };
  return {
    s,
    elementCentre: async (_app, want) => (want.text === "clip" ? { point: [s.x, 1152.5] } : want.text === "adsorb" ? { point: [2170, 783] } : null),
    elementLabel: async () => (readout ? `totalProgress|${fmt(137.033 + (s.x - 1145) / PT)}` : null),
    clickText: async () => { s.clicks++; s.snap = !s.snap; },
    dragPoints: async (_app, from, to) => {
      s.drags++;
      if (Math.abs(to[0] - from[0]) < 10) return; // under the drag threshold: nothing moves
      let x = s.x + (to[0] - from[0]);
      if (s.snap) x = 1145 + Math.round((x - 1145) / (PT * 2 / 3)) * (PT * 2 / 3);
      s.x = Math.round(x * 2) / 2; // half-point resolution
    },
    lastSize: () => ({ width: 5120, height: 2652 }),
    windowFrame: async () => ({ x: 0, y: 30, width: 2560, height: 1326 }),
  };
}

test("parseTime reads timecodes", () => {
  assert.equal(parseTime("totalProgress|00:02:17:01"), 137 + 1 / 30);
  assert.equal(parseTime("2:17"), 137);
  assert.equal(parseTime("01:00:00"), 3600);
  assert.equal(parseTime("none"), null);
});

test("a wrong scale is corrected by the readout, snapping switched off and back on", async () => {
  const x = timeline();
  const note = await shiftStep(x, "jy", { target: "clip", by: 10, px_per_unit: 17.7, readout: "Description: totalProgress", toggle: "Description: adsorb" });
  assert.match(note, /measured by totalProgress/);
  assert.equal(x.s.clicks, 2);
  assert.equal(x.s.snap, true);
  assert.ok(Math.abs((x.s.x - 1145) / 9.264 - 10) <= 0.1, `landed ${(x.s.x - 1145) / 9.264}`);
  assert.ok(Math.abs(calibration(x, "jy", "clip") - 9.264) < 0.3);
});

test("without a readout the element's displacement is the measure", async () => {
  const x = timeline({ snapping: false, readout: false });
  const note = await shiftStep(x, "jy", { target: "clip", by: -3, pt_per_unit: 9.264 });
  assert.match(note, /measured by element/);
  assert.equal(x.s.drags, 1);
});

test("a move that cannot land within tolerance fails with the reason", async () => {
  const x = timeline({ snapping: true, readout: true });
  await assert.rejects(shiftStep(x, "jy2", { target: "clip", by: 10.3, pt_per_unit: 9.264, readout: "totalProgress" }), /not within 0.1/);
  await assert.rejects(shiftStep(x, "jy", { target: "clip", by: 0, pt_per_unit: 9 }), /non-zero/);
  await assert.rejects(shiftStep(x, "jy", { target: "gone", by: 1, pt_per_unit: 9 }), /no element "gone"/);
});

test("with no frame seen yet, px_per_unit is read in the plan's max_width space", async () => {
  const x = timeline({ snapping: false, readout: false });
  let size = null;
  x.lastSize = () => size;
  x.frame = async (_app, { maxWidth } = {}) => { size = { width: maxWidth, height: 830 }; };
  // 9.264 pt/s on a 2560 pt window is 5.79 px/s on a 1600 px screenshot (it was read as 37 pt/s at 640).
  const note = await shiftStep(x, "jy3", { target: "clip", by: 2, px_per_unit: 5.79 }, { maxWidth: 1600 });
  assert.match(note, /9\.26\d pt\/s/);
  assert.equal(size.width, 1600);
});

test("a scale only given, never measured by a readout, is not kept for the next shift", async () => {
  const x = timeline({ snapping: false, readout: false });
  await shiftStep(x, "jy4", { target: "clip", by: 2, pt_per_unit: 9.5 });
  assert.equal(calibration(x, "jy4", "clip"), null);
  const note = await shiftStep(x, "jy4", { target: "clip", by: 2, pt_per_unit: 9.264 });
  assert.match(note, /9\.264 pt\/s/);
});
