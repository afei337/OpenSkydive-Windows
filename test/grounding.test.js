import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePair, toPixels, parseYes, imageSize } from "../src/vision/grounding.js";

test("parses labelled, xy and bare pairs", () => {
  assert.deepEqual(parsePair('{"point_2d": [382, 650]}'), [382, 650]);
  assert.deepEqual(parsePair('{"x": 12, "y": 34}'), [12, 34]);
  assert.deepEqual(parsePair("first I look... approximately (851, 917)."), [851, 917]);
  assert.equal(parsePair("approximately (851, 917)", false), null, "bare pairs wait for the final text");
});

test("scales conventions and rejects points outside the frame", () => {
  const size = { width: 460, height: 816 };
  assert.deepEqual(toPixels([382, 650], "norm1000", size), [176, 530]);
  assert.deepEqual(toPixels([650, 382], "norm1000yx", size), [176, 530]);
  assert.deepEqual(toPixels([0.5, 0.5], "norm1", size), [230, 408]);
  assert.deepEqual(toPixels([10, 20], "pixels", size), [10, 20]);
  assert.equal(toPixels([852, 774], "pixels", size), null);
});

test("yes/no answers", () => {
  assert.ok(parseYes("Yes."));
  assert.ok(parseYes("是的"));
  assert.ok(!parseYes("No"));
});

test("reads JPEG and PNG sizes", () => {
  const png = Buffer.alloc(24); png.writeUInt32BE(0x49484452, 12); png.writeUInt32BE(460, 16); png.writeUInt32BE(816, 20);
  assert.deepEqual(imageSize(png), { width: 460, height: 816, mime: "image/png" });
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x30, 0x01, 0xcc, 0, 0, 0]);
  assert.deepEqual(imageSize(jpg), { width: 460, height: 816, mime: "image/jpeg" });
});
