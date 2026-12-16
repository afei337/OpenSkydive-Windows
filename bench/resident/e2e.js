// End-to-end timing of command-bar follow-ups through POST /agent, as the HUD sends them: each
// instruction in turn, timed from the request to the first tool call, its end and the final event.
// Shows whether the run was resident (no model turn) or went to the decider. Waits its turn in the
// live queue. The instructions should leave the app as it was (e.g. +10, -5, -5).
//   node bench/resident/e2e.js "BGM向后调整10秒" "再往前5秒" "再往前5秒"
import { enterLiveQueue } from "../../src/live-queue.js";

const base = process.env.BASE || "http://127.0.0.1:18790";
const said = process.argv.slice(2);
if (!said.length) { console.error("usage: node bench/resident/e2e.js <instruction> ..."); process.exit(2); }
await enterLiveQueue("bench/resident/e2e.js");

const seen = new Map(); // run_id -> [{at, ev}]: events may arrive before POST /agent answers
const ctl = new AbortController();
(async () => {
  const r = await fetch(`${base}/events`, { headers: { accept: "text/event-stream" }, signal: ctl.signal });
  let buf = "";
  for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const data = buf.slice(0, i).split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
      buf = buf.slice(i + 2);
      if (!data) continue;
      const ev = JSON.parse(data);
      if (ev.run_id) (seen.get(ev.run_id) ?? seen.set(ev.run_id, []).get(ev.run_id)).push({ at: Date.now(), ev });
    }
  }
})().catch(() => {});
await new Promise((ok) => setTimeout(ok, 300));

for (const [n, instruction] of said.entries()) {
  const t0 = Date.now();
  const res = await fetch(`${base}/agent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ instruction, thread: n === 0 && process.env.NEW !== "0" ? "new" : "continue" }) });
  const { run_id } = await res.json();
  const end = Date.now() + 120000;
  const final = () => (seen.get(run_id) ?? []).find((x) => x.ev.type === "final");
  while (!final() && Date.now() < end) await new Promise((ok) => setTimeout(ok, 50));
  const list = seen.get(run_id) ?? [];
  const tools = list.filter((x) => x.ev.type === "tool");
  const started = tools.filter((x) => x.ev.state === "started");
  const f = final();
  console.log(JSON.stringify({ instruction, run_id, resident: !!f?.ev.resident, tools: started.length,
    first_tool_ms: started[0] ? started[0].at - t0 : null, tool_names: started.map((x) => x.ev.name).join(","),
    final_ms: f ? f.at - t0 : null, ok: f?.ev.ok ?? null, text: String(f?.ev.text ?? "timeout").slice(0, 160) }));
  await new Promise((ok) => setTimeout(ok, 1500));
}
ctl.abort();
process.exit(0);
