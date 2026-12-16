// Payload probe: what observe and act cost an agent on a busy app window, per call, without
// changing the app. Waits its turn in the live queue; every act here only waits on AX text.
//   node bench/resident/payload.js [app] [url]
// Prints round-trip ms, the service's own total_ms, the bytes an agent receives and the image size,
// for observe with and without a screenshot and for act with the default and the slim result.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { enterLiveQueue } from "../../src/live-queue.js";
import { imageSize } from "../../src/vision/grounding.js";

const app = process.argv[2] || "com.lemon.lvpro";
const url = process.argv[3] || "http://127.0.0.1:18790/mcp";
const RUNS = Number(process.env.RUNS || 3);
await enterLiveQueue("bench/resident/payload.js");
const client = new Client({ name: "openskydive-bench", version: "0" }, { capabilities: {} });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));

async function probe(label, name, args) {
  const rows = [];
  for (let i = 0; i < RUNS; i++) {
    const t0 = Date.now();
    const r = await client.callTool({ name, arguments: { app, ...args } }, undefined, { timeout: 120000 });
    const ms = Date.now() - t0;
    const bytes = JSON.stringify(r).length;
    const img = r.content.find((c) => c.type === "image");
    const dim = img ? imageSize(Buffer.from(img.data, "base64")) : null;
    let service = null;
    try { service = JSON.parse(r.content[0].text); } catch { /* observe text */ }
    rows.push({ ms, bytes, error: r.isError ? r.content[0].text.slice(0, 120) : null, total_ms: service?.total_ms, timing: service?.timing, image: dim ? `${dim.width}x${dim.height}` : null });
  }
  const med = (k) => rows.map((x) => x[k]).filter((v) => v != null).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
  console.log(JSON.stringify({ label, ms: med("ms"), service_ms: med("total_ms") ?? null, kb: Math.round(med("bytes") / 1024), image: rows[0].image, timing: rows.at(-1).timing ?? null, error: rows.find((x) => x.error)?.error ?? null }));
}

const wait = [{ wait: { ax_contains: "totalProgress" } }];
await probe("observe", "observe", {});
await probe("observe+screenshot", "observe", { screenshot: true });
await probe("act default", "act", { steps: wait });
await probe("act default+screenshot", "act", { steps: wait, screenshot: true });
if (process.env.SLIM !== "0") {
  await probe("observe+screenshot max_width 1280", "observe", { screenshot: true, max_width: 1280 });
  await probe("act state none", "act", { steps: wait, state: "none" });
  await probe("act state filter", "act", { steps: wait, state: "背景音乐|Progress" });
  await probe("act state none+screenshot 1280", "act", { steps: wait, state: "none", screenshot: true, max_width: 1280 });
}
await client.close();
process.exit(0);
