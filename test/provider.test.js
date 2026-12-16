import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Vision } from "../src/vision/index.js";

// A fake OpenAI-compatible server that streams a slow, verbose grounding answer.
function fakeServer(tokens, delayMs) {
  let closedEarly = false;
  const srv = createServer(async (req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.on("close", () => { if (!res.writableEnded) closedEarly = true; });
    for (const t of tokens) {
      if (res.destroyed) return;
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
    res.end("data: [DONE]\n\n");
  });
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok({ srv, port: srv.address().port, closedEarly: () => closedEarly })));
}

const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x30, 0x01, 0xcc, 0, 0, 0]);

test("streaming locate stops as soon as the coordinate pair closes", async () => {
  const tail = Array(40).fill(" and some more explanation");
  const { srv, port } = await fakeServer(['{"point_2d": [', "382, ", "650]}", ...tail], 20);
  const v = new Vision({ name: "fake", baseUrl: `http://127.0.0.1:${port}/v1`, model: "m", convention: "norm1000", stream: true });
  const r = await v.locate(jpg, "the 5 button");
  srv.close();
  assert.deepEqual(r.point, [176, 530]);
  assert.ok(r.aborted, "generation was stopped early");
  assert.ok(r.ms < 400, `took ${r.ms} ms, the full answer would take over 800 ms`);
});
