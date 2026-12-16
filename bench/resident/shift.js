// Live check of the {shift} act step on a timeline clip: moves it by each amount in turn, reads the
// readout after every move, and prints the service time and where it landed. The amounts should
// sum to zero so the draft ends as it began. Waits its turn in the live queue.
//   node bench/resident/shift.js [app] [amounts, default "10,-10"]
// Defaults fit 剪映's draft with a 背景音乐 clip; override with TARGET, READOUT, TOGGLE, PX.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { enterLiveQueue } from "../../src/live-queue.js";
import { parseTime } from "../../src/shift.js";

const app = process.argv[2] || "com.lemon.lvpro";
const amounts = (process.argv[3] || "10,-10").split(",").map(Number);
const target = process.env.TARGET || "MTLSAudioP:背景音乐";
const readout = process.env.READOUT || "totalProgress";
const toggle = process.env.TOGGLE ?? "Description: adsorb";
const px = Number(process.env.PX || 17.7);
await enterLiveQueue("bench/resident/shift.js");
const client = new Client({ name: "openskydive-bench", version: "0" }, { capabilities: {} });
await client.connect(new StreamableHTTPClientTransport(new URL(process.env.URL || "http://127.0.0.1:18790/mcp")));
const read = async () => {
  const r = await client.callTool({ name: "act", arguments: { app, steps: [{ wait: { ax_contains: readout } }], state: readout } });
  return JSON.parse(r.content[0].text).state.split("\n").find((l) => l.includes(readout))?.match(/\d+:\d{2}:\d{2}:\d{2}/)?.[0];
};
let before = await read();
console.log("start", before);
for (const by of amounts) {
  const t0 = Date.now();
  const r = await client.callTool({ name: "act", arguments: { app, state: "none", steps: [{ shift: { target, by, px_per_unit: px, readout, ...(toggle && { toggle }) } }] } });
  const ms = Date.now() - t0;
  const res = JSON.parse(r.content[0].text);
  const after = await read();
  const d = +(parseTime(after) - parseTime(before)).toFixed(3);
  console.log(JSON.stringify({ by, ok: res.ok, round_trip_ms: ms, service_ms: res.total_ms, kb: +(r.content[0].text.length / 1024).toFixed(1), readout: after, moved: d, off: +(d - by).toFixed(3), note: res.events[0]?.note }));
  before = after;
}
await client.close();
process.exit(0);
