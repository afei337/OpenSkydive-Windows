import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { normalizeIcon, stage, tileLines, iconStep } from "../src/sheeticon.js";
import { parseCell, isSheetStep } from "../src/sheetwrite.js";
import { laneOf } from "../src/tools.js";

const dir = mkdtempSync(join(tmpdir(), "osk-icon-"));
const png = (name) => { const p = join(dir, name); writeFileSync(p, Buffer.from("89504e470d0a1a0a", "hex")); return p; };
const a = png("a.png"), b = png("b.png");

test("normalizeIcon checks files, size and pacing", () => {
  assert.throws(() => normalizeIcon({ at: "A2" }), /needs files/);
  assert.throws(() => normalizeIcon({ files: ["rel.png"] }), /absolute/);
  assert.throws(() => normalizeIcon({ files: [join(dir, "x.svg")] }), /\.png/);
  assert.throws(() => normalizeIcon({ files: [join(dir, "missing.png")] }), /not found/);
  assert.throws(() => normalizeIcon({ files: [a], size: 2 }), /8-400/);
  const n = normalizeIcon({ at: "b3", files: [a, null, b], size: 28 });
  assert.equal(n.at.addr, "B3");
  assert.equal(n.down, true);
  assert.equal(n.size, 28);
});

test("stage keeps a picture Excel can read and copies any other once", () => {
  const box = join(dir, "pictures");
  assert.equal(stage(a, box, [dir]), a);
  const to = stage(a, box, []);
  assert.ok(to.startsWith(box) && to.endsWith(".png") && existsSync(to));
  assert.equal(stage(a, box, []), to);
});

test("tileLines fills a rounded tile with the picture; a size grows the cell first", () => {
  const plain = tileLines("/x/a.png", null).join("\n");
  assert.match(plain, /set s to \(my lesser\(width of r, height of r\)\) - 4/);
  assert.match(plain, /autoshape rounded rectangle/);
  assert.match(plain, /user picture \(fill format of obj\) picture file "\/x\/a\.png"/);
  assert.doesNotMatch(plain, /row height/);
  const sized = tileLines("/x/a.png", 28).join("\n");
  assert.match(sized, /if \(height of r\) < 34 then set row height of \(entire row of r\) to 34/);
  assert.match(sized, /set s to 28/);
});

test("icon places one tile per file down the column, cursor first; an empty entry skips its cell", async () => {
  const calls = [];
  const geo = (ref) => { const c = parseCell(ref); return `${c.col * 60}|${(c.row - 1) * 20}|60|20|0|0|100|true|40`; };
  const run = async (src) => { calls.push(src); const refs = [...src.matchAll(/set r to range "([A-Z]+\d+)"/g)].map((m) => m[1]); return refs.length ? geo(refs.at(-1)) : ""; };
  const moves = [];
  const onStep = async (action, point, size, label) => moves.push({ action, label, tiles: calls.filter((c) => /user picture/.test(c)).length });
  const out = await iconStep({ at: "A2", files: [a, "", b] }, { run, onStep, stage: (f) => `/box/${basename(f)}`,
    frame: () => ({ x: 0, y: 0, width: 1400, height: 860 }), area: async () => ({ x: 0, y: 0 }) });
  assert.equal(out, "placed 2 icons from A2 to A4");
  assert.deepEqual(moves.map((m) => [m.action, m.label, m.tiles]), [["icon", "A2 a.png", 0], ["icon", "A4 b.png", 1]]);
  assert.match(calls[1], /picture file "\/box\/a\.png"/);
  assert.match(calls[1], /on lesser\(a, b\)/);
  assert.ok(isSheetStep({ icon: {} }));
  assert.equal(laneOf("act", { app: "Microsoft Excel", steps: [{ icon: { files: [a] } }] }).shared, true);
});
