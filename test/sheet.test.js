import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { colName, rowParts, paintPlan, normalize, listPatterns, loadPattern, fillStep, paintScript } from "../src/sheet.js";

test("colName counts like Excel", () => {
  assert.equal(colName(0), "A");
  assert.equal(colName(25), "Z");
  assert.equal(colName(26), "AA");
  assert.equal(colName(51), "AZ");
  assert.equal(colName(52), "BA");
});

test("rowParts merges neighbouring cells of one key", () => {
  const by = rowParts(Array.from(".GGG.R.G"), 4, 1, (ch) => (ch === "." ? null : ch));
  assert.deepEqual(by, { G: ["C4:E4", "I4"], R: ["G4"] });
});

test("paintPlan paints each row's main colour first, then one union per other colour", () => {
  const plan = paintPlan([Array.from(".GRG."), Array.from("GGBGG")], 2, 0, { G: "#00ff00", R: "#ff0000", B: "#0000ff" });
  assert.deepEqual(plan.rows, [[{ ranges: "B2:D2", rgb: [0, 255, 0] }], [{ ranges: "A3:E3", rgb: [0, 255, 0] }]]);
  assert.deepEqual(plan.details, [{ ranges: "C2", rgb: [255, 0, 0] }, { ranges: "C3", rgb: [0, 0, 255] }]);
});

test("paintPlan keeps each union under Excel's range text limit", () => {
  const plan = paintPlan([Array.from("GR".repeat(40))], 99999, 0, { G: "#000000", R: "#ffffff" });
  for (const r of [...plan.rows.flat(), ...plan.details]) assert.ok(r.ranges.length <= 240);
  assert.ok(plan.details.length > 1);
  assert.equal(plan.details.map((r) => r.ranges).join(",").split(",").length, 40);
});

test("normalize rejects bad specs with a reason", () => {
  assert.throws(() => normalize({}), /pattern: <name> or grid/);
  assert.throws(() => normalize({ grid: ["GX"], palette: { G: "#000000" } }), /no palette colour for "X"/);
  assert.throws(() => normalize({ grid: ["G"], palette: { G: "green" } }), /#RRGGBB/);
  assert.throws(() => normalize({ grid: ["G"], palette: { G: "#000000" }, cell: 2 }), /cell must be/);
  assert.throws(() => normalize({ pattern: "../etc" }), /unknown pattern/);
});

test("the christmas-tree skill ships a valid picture", () => {
  assert.ok(listPatterns().some((p) => p.name === "christmas-tree"));
  const p = loadPattern("christmas-tree");
  const n = normalize({ pattern: "christmas-tree" });
  assert.equal(n.grid.length, p.grid.length);
  assert.ok(n.grid.every((r) => r.length === n.grid[0].length), "rows have one width");
});

test("listPatterns reads skills/<name>/pattern.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-skills-"));
  mkdirSync(join(dir, "heart"));
  writeFileSync(join(dir, "heart", "pattern.json"), JSON.stringify({ description: "a heart", palette: { R: "#ff0000" }, grid: ["R.R", ".R."] }));
  mkdirSync(join(dir, "empty"));
  assert.deepEqual(listPatterns(dir), [{ name: "heart", description: "a heart" }]);
});

test("paintScript clears the box, pauses between rows, then lights the details", () => {
  const s = paintScript({ rows: [[{ ranges: "B2", rgb: [1, 2, 3] }], [{ ranges: "B3", rgb: [4, 5, 6] }]], details: [{ ranges: "C3", rgb: [7, 8, 9] }] }, 40, "B2:C3");
  assert.match(s, /clear range formats range "B2:C3"/);
  assert.match(s, /range "B2" of sh to \{1, 2, 3\}\ndelay 0\.040\nset color of interior object of range "B3"/);
  assert.match(s, /delay 0\.160\nset color of interior object of range "C3" of sh to \{7, 8, 9\}\nend tell$/);
});

test("fillStep centres the picture and paints it in one call after the setup", async () => {
  const calls = [];
  const run = async (script) => { calls.push(script); return calls.length === 1 ? "400 300" : ""; };
  const steps = [];
  const grid = ["R", "R", "R", "R", "R", "R", "R"];
  const note = await fillStep("Microsoft Excel", { grid, palette: { R: "#ff0000" } }, { run, platform: "darwin", onStep: (...a) => steps.push(a) });
  assert.match(calls[0], /set column width of range "A:CZ" of sh to 2\.50/);
  assert.equal(calls.length, 2);
  // 400 pt / 20 = 20 columns -> start at column index 9 (J); 300 / 20 = 15 rows -> row 5.
  assert.match(calls[1], /clear range formats range "J5:J11"/);
  assert.match(note, /painted 7 cells in J5:J11/);
  assert.equal(steps[0][0], "fill");
});

test("fillStep only drives Excel on macOS", async () => {
  await assert.rejects(fillStep("Notes", { pattern: "christmas-tree" }, { run: async () => "", platform: "darwin" }), /Microsoft Excel/);
  await assert.rejects(fillStep("Microsoft Excel", { pattern: "christmas-tree" }, { run: async () => "", platform: "win32" }), /macOS/);
});

test("fillStep does not paint after a stop during setup", async () => {
  const ctl = new AbortController();
  let n = 0;
  const run = async () => { n++; ctl.abort(); return "400 300"; };
  await assert.rejects(fillStep("Microsoft Excel", { pattern: "christmas-tree" }, { run, platform: "darwin", signal: ctl.signal }), /interrupted before painting/);
  assert.equal(n, 1);
});
