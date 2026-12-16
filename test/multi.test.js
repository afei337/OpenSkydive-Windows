import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeLLM, text } from "./fake-llm.js";
import { Vision } from "../src/vision/index.js";
import { parsePairs, locateManyPrompt } from "../src/vision/grounding.js";

const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x30, 0x01, 0xcc, 0, 0, 0]);

test("parsePairs reads every complete labelled pair in order", () => {
  assert.deepEqual(parsePairs('[{"point_2d": [1, 2]}, {"point_2d": [3, 4]}, {"point_2d": [5,'), [[1, 2], [3, 4]]);
  assert.match(locateManyPrompt(["a", "b"], "norm1000"), /1\. a\n2\. b/);
});

test("one-call grounding returns every point and stops once all are in", async () => {
  const tail = Array(30).fill(text(" explanation"));
  const llm = await fakeLLM([[text('[{"point_2d": [382, 650]}, '), text('{"point_2d": [500, 500]}, '), text('{"point_2d": [100, 100]}]'), ...tail]], 15);
  const v = new Vision({ name: "f", baseUrl: llm.url, model: "m", convention: "norm1000" });
  const r = await v.locateMany(jpg, ["5", "6", "="]);
  llm.close();
  assert.equal(llm.requests.length, 1, "one model call");
  assert.deepEqual(r.map((x) => x.point), [[176, 530], [230, 408], [46, 82]]);
  assert.ok(r[0].aborted, "stopped early");
});

test("a short batch answer falls back to one call per target", async () => {
  const llm = await fakeLLM([[text('[{"point_2d": [382, 650]}]')], [text('{"point_2d": [382, 650]}')]]);
  const v = new Vision({ name: "f", baseUrl: llm.url, model: "m", convention: "norm1000" });
  const r = await v.locateMany(jpg, ["5", "6"]);
  llm.close();
  assert.equal(llm.requests.length, 3, "batch, then two single calls");
  assert.ok(r.every((x) => x.point));
});
