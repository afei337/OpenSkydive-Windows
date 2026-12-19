import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCell, asText, setCell, parseGeometry, sheetToScreen, normalizeWrite, normalizeBox, sheetStep, isSheetStep } from "../src/sheetwrite.js";
import { laneOf } from "../src/tools.js";

test("parseCell reads Excel addresses and refuses anything else", () => {
  assert.deepEqual(parseCell("b3"), { col: 1, row: 3, addr: "B3" });
  assert.deepEqual(parseCell("AA10"), { col: 26, row: 10, addr: "AA10" });
  for (const bad of ["", "3B", "A0", "A1:B2", "ABCD1"]) assert.throws(() => parseCell(bad), /not a cell address/);
});

test("asText escapes quotes and backslashes and joins lines with linefeed", () => {
  assert.equal(asText('say "hi" \\ ok'), '"say \\"hi\\" \\\\ ok"');
  assert.equal(asText("a\nb"), '"a" & linefeed & "b"');
});

test("setCell writes formulas as formulas and numbers as numbers", () => {
  assert.equal(setCell("B9", "=SUM(B2:B8)"), 'set formula of range "B9" of sh to "=SUM(B2:B8)"');
  assert.equal(setCell("B2", 1200.5), 'set value of range "B2" of sh to 1200.5');
  assert.equal(setCell("A2", "上海"), 'set value of range "A2" of sh to "上海"');
});

test("sheetToScreen offsets by the headings and the scroll, scaled by zoom", () => {
  const area = { x: 579, y: 425 };
  const g = parseGeometry("130.0|64.0|65.0|16.0|0.0|0.0|100.0|true|40");
  // Measured on screen: C5's top-left corner sits at (579 + 34 + 130, 425 + 33 + 64) at 100%,
  // and the grid starts 68 x 67.5 pt into the workbook area at 200%.
  assert.deepEqual(sheetToScreen(g, area, g.left, g.top), [743, 522.5]);
  assert.deepEqual(sheetToScreen({ ...g, visTop: 32 }, area, 0, 32), [613, 458.5]);
  assert.deepEqual(sheetToScreen({ ...g, zoom: 200 }, area, 10, 10), [667, 512]);
  assert.deepEqual(sheetToScreen({ ...g, headings: false }, area, 0, 0), [579, 437]);
  assert.deepEqual(sheetToScreen({ ...g, lastRow: 1200 }, area, 0, 0), [627, 458.5]);
  assert.throws(() => parseGeometry("oops"), /no cell geometry/);
});

test("normalizeWrite and normalizeBox check their specs", () => {
  assert.throws(() => normalizeWrite({ at: "A1" }), /rows/);
  assert.throws(() => normalizeWrite({ rows: [[1]], cell_ms: 9999 }), /cell_ms/);
  assert.equal(normalizeWrite({ rows: [[1]] }).at.addr, "A1");
  assert.deepEqual(normalizeBox({ at: "E2" }, "chart").to.addr, "K16");
  assert.throws(() => normalizeBox({ at: "E9", to: "C2" }, "note"), /right of and below/);
});

test("write, chart and note share Excel in act_together; typing still runs alone", () => {
  assert.ok(isSheetStep({ chart: {} }) && !isSheetStep({ fill: {} }));
  assert.equal(laneOf("act", { app: "Microsoft Excel", steps: [{ write: { rows: [[1]] } }, { chart: {} }] }).shared, true);
  assert.equal(laneOf("act", { app: "Microsoft Excel", steps: [{ write: { rows: [[1]] } }, { type: "x" }] }).shared, false);
});

// A fake Excel: records every script and answers geometry for the cell it was asked about.
function fakeExcel() {
  const calls = [];
  const geo = (ref) => { const c = parseCell(ref); return `${c.col * 60}|${(c.row - 1) * 20}|60|20|0|0|100|true|40`; };
  const run = async (src) => {
    calls.push(src);
    const refs = [...src.matchAll(/set (r\d?) to range "([A-Z]+\d+)"/g)].map((m) => m[2]);
    if (/name of obj/.test(src)) return `${geo(refs[0])}#${geo(refs[1])}#Chart 1`;
    return refs.length ? geo(refs.at(-1)) : "";
  };
  return { calls, run };
}

test("write lands every cell after the cursor reaches it, header styled first", async () => {
  const { calls, run } = fakeExcel();
  const steps = [];
  const onStep = async (action, point, size, label) => steps.push({ action, point, label, writes: calls.filter((c) => /set (value|formula)/.test(c)).length });
  const out = await sheetStep("Microsoft Excel", { write: { at: "B2", rows: [["城市", "销售额"], ["上海", 120]], header: true, format: "#,##0" } },
    { run, onStep, frame: () => ({ x: 100, y: 50, width: 1400, height: 860 }), area: async () => ({ x: 100, y: 230 }), platform: "darwin" });
  assert.equal(out, "wrote 4 cells in B2:C3");
  assert.match(calls[0], /set bold of font object of range "B2:C2"/);
  assert.match(calls[0], /set number format of range "B3:C3" of sh to "#,##0"/);
  assert.deepEqual(steps.map((s) => s.writes), [0, 1, 2, 3], "each cell's cursor move comes before its value");
  // B2 centre: area (100, 230) + headings (34, 33.5) + (60 + 30, 20 + 10) - window (100, 50).
  assert.deepEqual(steps[0].point, [124, 243.5]);
  assert.match(calls[4], /set value of range "C3" of sh to 120/);
});

test("chart is drawn out with the cursor on its growing corner; Windows and other apps are refused", async () => {
  const { calls, run } = fakeExcel();
  const moves = [];
  const out = await sheetStep("com.microsoft.Excel", { chart: { data: "B2:C8", type: "pie", at: "E2", to: "F3", title: "占比", frames: 2 } },
    { run, onStep: async (a, p) => moves.push(p), frame: () => ({ x: 0, y: 0, width: 1400, height: 860 }), area: async () => ({ x: 0, y: 0 }), platform: "darwin" });
  assert.match(out, /pie chart of B2:C8 over E2:F3/);
  assert.match(calls[0], /set chart type of chart of obj to pie chart/);
  assert.match(calls[0], /set caption of chart title of chart of obj to "占比"/);
  assert.match(calls.at(-1), /set width of chart object "Chart 1" of sh to 120/);
  assert.deepEqual(moves, [[34 + 240 + 60, 33.5 + 20 + 20], [34 + 240 + 120, 33.5 + 20 + 40]]);
  await assert.rejects(sheetStep("TextEdit", { write: { rows: [[1]] } }, { run, platform: "darwin" }), /Microsoft Excel/);
  await assert.rejects(sheetStep("Excel", { write: { rows: [[1]] } }, { run, platform: "win32" }), /macOS/);
});

test("note types its text into the box a few characters at a time", async () => {
  const { calls, run } = fakeExcel();
  await sheetStep("Microsoft Excel", { note: { text: "深圳领先", at: "B10", to: "D12", frames: 2 } }, { run, platform: "darwin" });
  const texts = calls.map((c) => /set content of text range .* to "([^"]*)"/.exec(c)?.[1]).filter(Boolean);
  assert.deepEqual(texts, ["深圳", "深圳领先"]);
  assert.match(calls[0], /make new shape at sh/);
});
