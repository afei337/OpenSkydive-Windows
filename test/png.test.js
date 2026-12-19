import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { decodePng, encodePng, resize, scalePng } from "../src/executor/native/png.js";

// A 4x2 RGBA image: left half red, right half blue.
const img = { width: 4, height: 2, data: Buffer.from(Array.from({ length: 8 }, (_, i) => (i % 4 < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255])).flat()) };

test("png.js round-trips RGBA and box-averages on the way down", () => {
  const back = decodePng(encodePng(img));
  assert.equal(back.width, 4);
  assert.deepEqual([...back.data], [...img.data]);
  const half = decodePng(scalePng(encodePng(img), 2));
  assert.deepEqual([half.width, half.height], [2, 1]);
  assert.deepEqual([...half.data], [255, 0, 0, 255, 0, 0, 255, 255]);
  assert.deepEqual([...resize(img, 1).data], [128, 0, 128, 255]);
});

test("png.js reads RGB rows with every filter type", () => {
  // 3x1 RGB written five times, once per filter (0 none, 1 sub, 2 up, 3 average, 4 Paeth), each row
  // encoding the same pixels [10,20,30] [40,50,60] [70,80,90] against the row above.
  const px = [10, 20, 30, 40, 50, 60, 70, 80, 90];
  const rows = [];
  let prev = new Array(9).fill(0);
  for (const f of [0, 1, 2, 3, 4]) {
    const enc = px.map((v, i) => {
      const a = i >= 3 ? px[i - 3] : 0, b = prev[i], c = i >= 3 ? prev[i - 3] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
      return (v - pred) & 255;
    });
    rows.push(f, ...enc);
    prev = px;
  }
  const png = encodePng({ width: 1, height: 1, data: Buffer.from([0, 0, 0, 0]) });
  const ihdr = Buffer.from([0, 0, 0, 3, 0, 0, 0, 5, 8, 2, 0, 0, 0]);
  const head = png.subarray(0, 8);
  const ch = (t, d) => { const b = Buffer.alloc(8); b.writeUInt32BE(d.length); b.write(t, 4, "latin1"); return Buffer.concat([b, d, Buffer.alloc(4)]); };
  const rgb = decodePng(Buffer.concat([head, ch("IHDR", ihdr), ch("IDAT", deflateSync(Buffer.from(rows))), ch("IEND", Buffer.alloc(0))]));
  for (let y = 0; y < 5; y++) assert.deepEqual([...rgb.data.subarray(y * 12, y * 12 + 12)], [10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255], `filter ${y}`);
});
