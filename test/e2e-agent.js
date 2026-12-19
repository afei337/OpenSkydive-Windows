#!/usr/bin/env node
// End-to-end check and benchmark of the built-in agent through the app service, on Calculator.
//   node test/e2e-agent.js [--base http://127.0.0.1:18790] [--provider name] [--rounds 1] [--json out.json]
// Success is judged by an independent read of Calculator's display (MCP observe), never by the
// model's answer. Also checks steer and stop, and that the front app never changes. The agent
// memory is reset before every run, so runs are independent. Waits its turn in the live-test queue,
// approves and starts Calculator in the background, and revokes the approval it added on exit.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { liveSetup } from "./live-setup.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const base = arg("base", "http://127.0.0.1:18790");
const provider = arg("provider");
const rounds = Number(arg("rounds", 1));
const app = "com.apple.calculator";
await liveSetup("test/e2e-agent.js", [app]);
const TASKS = [
  ["In Calculator, compute 17 × 23 and tell me the result.", "391"],
  ["Use the Calculator app to work out 144 divided by 12.", "12"],
  ["Add 999 and 1 in Calculator. What does it show?", "1000"],
  ["What is 56 minus 19? Use Calculator.", "37"],
  ["Clear Calculator, then compute 8 × 7 + 6.", "62"],
];

// The user keeps working while this runs, so the front app may change on its own; the check is
// that Calculator itself never comes to the front (sampled every 200 ms).
const frontId = () => /bundleID="([^"]+)"/.exec(execFileSync("lsappinfo", ["info", "-only", "bundleid", execFileSync("lsappinfo", ["front"]).toString().trim()]).toString())?.[1] ?? "?";
let raised = 0;
const sampler = setInterval(() => { try { if (frontId() === app) raised++; } catch {} }, 200);
const mcp = new Client({ name: "openskydive-e2e-agent", version: "0" }, { capabilities: {} });
await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
const display = async () => {
  const r = await mcp.callTool({ name: "observe", arguments: { app } });
  return /Edit field, Value: ([^\n]*)/.exec(r.content[0].text)?.[1]?.replace(/[,\s‎ ]/g, "") ?? null;
};
const post = async (path, body) => (await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();

// Run one instruction; `during(runId, events)` may steer or stop. Resolves the event list.
async function runOnce(instruction, during) {
  await post("/agent/memory/reset", {}); // runs are measured independently
  const t0 = Date.now();
  const { run_id, error } = await post("/agent", { instruction, ...(provider && { provider }) });
  if (!run_id) throw new Error(error);
  const res = await fetch(`${base}/events?run_id=${run_id}`);
  const events = [];
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const l of lines) if (l.startsWith("data: ")) { const e = JSON.parse(l.slice(6)); e.at = Date.now() - t0; events.push(e); await during?.(run_id, e, events); }
    if (events.some((e) => e.type === "status" && ["done", "stopped", "error"].includes(e.state))) break;
  }
  res.body.cancel?.().catch(() => {});
  return { run_id, events, ms: Date.now() - t0 };
}

const rows = [];
for (let r = 0; r < rounds; r++) {
  for (const [instruction, want] of TASKS) {
    const { events, ms } = await runOnce(instruction);
    const fin = events.find((e) => e.type === "final");
    const shown = await display();
    const ok = shown === want;
    const firstStep = events.find((e) => e.type === "step");
    rows.push({ instruction, want, shown, ok, answer: fin?.text?.slice(0, 80), turns: fin?.turns, tool_calls: fin?.tool_calls, ms,
      first_action_ms: firstStep?.at ?? null, steps_with_point: events.filter((e) => e.type === "step" && e.point).length, answered: !!fin?.ok,
      trace: events.filter((e) => e.type === "tool" || e.type === "turn").map(({ type, name, args, state, ms, note, tool_calls }) => ({ type, name, args, state, ms, note, tool_calls })) });
    console.log(`${ok ? "PASS" : "FAIL"} ${instruction} -> display ${shown} (want ${want}); ${fin?.turns} turns, ${fin?.tool_calls} tools, ${fin?.video_frames ?? "-"} frames, ${ms} ms; "${fin?.text?.slice(0, 60)}"`);
  }
}

// Steer: change the task after the first action.
let steered = false;
const st = await runOnce("In Calculator, compute 2 + 2.", async (id, e) => {
  if (!steered && e.type === "tool" && e.state === "done") { steered = true; await post("/agent/steer", { run_id: id, text: "Change of plan: compute 9 × 9 instead." }); }
});
const steerShown = await display();
const steerOk = steered && steerShown === "81";
console.log(`${steerOk ? "PASS" : "FAIL"} steer 2+2 -> 9×9: display ${steerShown}, ${st.ms} ms`);

// Stop: stop right after the first event.
let stopAt = null;
const sp = await runOnce("In Calculator, compute 123 × 456, then 789 × 12.", async (id, e) => {
  if (stopAt === null && e.type === "status" && e.state === "planning") { stopAt = e.at; await post("/agent/stop", { run_id: id }); }
});
const stopEnd = sp.events.find((e) => e.type === "status" && e.state === "stopped");
const stopOk = !!stopEnd;
console.log(`${stopOk ? "PASS" : "FAIL"} stop: stopped ${stopEnd ? stopEnd.at - stopAt : "never"} ms after the request`);

clearInterval(sampler);
const same = raised === 0;
console.log(`${same ? "PASS" : "FAIL"} Calculator never came to the front (${raised} samples)`);
const pass = rows.filter((x) => x.ok).length;
const med = (k) => { const v = rows.map((x) => x[k]).filter((v) => v != null).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
const summary = { provider: provider ?? "(service default)", runs: rows.length, success: pass, answered: rows.filter((x) => x.answered).length, median_ms: med("ms"), median_turns: med("turns"),
  median_tool_calls: med("tool_calls"), median_first_action_ms: med("first_action_ms"), steer: steerOk, stop_ms: stopEnd ? stopEnd.at - stopAt : null, front_unchanged: same };
console.log(JSON.stringify(summary));
if (arg("json")) writeFileSync(arg("json"), JSON.stringify({ summary, rows, steer: { ok: steerOk, ms: st.ms, shown: steerShown, events: st.events.filter((e) => e.type !== "text") }, stop: { ok: stopOk } }, null, 1));
await mcp.close();
process.exit(pass === rows.length && steerOk && stopOk && same ? 0 : 1);
