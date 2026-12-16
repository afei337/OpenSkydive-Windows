// End-to-end check of concurrent requests against a running app service (macOS, native backend):
//   node test/e2e-concurrent.js [base]
// Two MCP clients act at the same time: one types a sum into Calculator, the other types a line into
// a TextEdit document. Passes when both land (read back through observe), their step events on
// /events (what the HUD's cursors follow) interleave in time, the concurrent pair saves at least half
// the shorter plan against the same two plans one after the other, and neither app comes to the front.
// Waits its turn in the live-test queue; starts both apps in the background and closes the document.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { liveSetup } from "./live-setup.js";

const base = process.argv[2] || "http://127.0.0.1:18790";
const CALC = "com.apple.calculator";
const EDIT = "com.apple.TextEdit";
await liveSetup("test/e2e-concurrent.js", [CALC, EDIT]);
const dir = mkdtempSync(join(tmpdir(), "osd-e2e-"));
const doc = join(dir, "openskydive-concurrent.txt");
writeFileSync(doc, "");
execFileSync("open", ["-g", "-a", "TextEdit", doc]);
const closeDoc = () => {
  try { execFileSync("osascript", ["-e", `tell application id "${EDIT}" to close (every document whose name is "openskydive-concurrent.txt") saving no`]); } catch { /* best effort */ }
  rmSync(dir, { recursive: true, force: true });
};
process.prependListener("exit", closeDoc);
await new Promise((ok) => setTimeout(ok, 1500));

const client = async (name) => {
  const c = new Client({ name, version: "0" }, { capabilities: {} });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  return c;
};
const a = await client("e2e-concurrent-calc");
const b = await client("e2e-concurrent-text");
const act = async (c, args) => {
  const t0 = Date.now();
  const r = await c.callTool({ name: "act", arguments: { state: "none", ...args } }, undefined, { timeout: 120000 });
  return { ...JSON.parse(r.content[0].text), start: t0, end: Date.now() };
};
const ax = async (c, app) => (await c.callTool({ name: "observe", arguments: { app } }, undefined, { timeout: 60000 })).content[0].text;

// /events: step events with their client and time, for the interleaving check.
const steps = [];
const ctl = new AbortController();
const sse = fetch(`${base}/events`, { signal: ctl.signal }).then(async (res) => {
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      try { const e = JSON.parse(line.slice(5)); if (e.type === "step" && e.source === "mcp") steps.push({ id: e.agent_id, t: e.t ?? Date.now() }); } catch { /* not JSON */ }
    }
  }
}).catch(() => {});

const frontId = () => /bundleID="([^"]+)"/.exec(execFileSync("lsappinfo", ["info", "-only", "bundleid", execFileSync("lsappinfo", ["front"]).toString().trim()]).toString())?.[1] ?? "?";
let phase = "setup";
const fronts = new Set();
const stolen = []; // [phase, app] whenever a target app was in front
const sampler = setInterval(() => {
  try {
    const id = frontId();
    fronts.add(id);
    if (id === CALC || id === EDIT) stolen.push(`${phase}:${id}`);
  } catch { /* lsappinfo busy */ }
}, 100);

const SUM = "1+2+3+4+5+6+7+8+9+10+11+12+13+14+15+16+17+18+19+20=";
const LINE = "OpenSkydive types here while Calculator adds up, at the same time. ";
const calcPlan = () => ({ app: CALC, steps: [{ key: "Escape" }, { type: SUM }], until: { ax_contains: "210" }, timeout_ms: 8000 });
// Two type steps, so the text plan has a step event at its start and one in its middle.
const textPlan = () => ({ app: EDIT, steps: [{ type: LINE.slice(0, 34) }, { type: LINE.slice(34) }] });

let failures = 0;
const check = (ok, label) => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} ${label}`); };

// 1. One after the other: the baseline.
phase = "serial";
const s1 = await act(a, calcPlan());
const s2 = await act(b, textPlan());
const serialMs = (s1.end - s1.start) + (s2.end - s2.start);
check(s1.ok && s2.ok, `serial: calc ${s1.end - s1.start} ms, text ${s2.end - s2.start} ms (${serialMs} ms)`);

// 2. At the same time.
await new Promise((ok) => setTimeout(ok, 500));
phase = "concurrent";
const mark = steps.length;
const t0 = Date.now();
const [c1, c2] = await Promise.all([act(a, calcPlan()), act(b, textPlan())]);
const wallMs = Date.now() - t0;
check(c1.ok, `concurrent calc plan: ${c1.ok ? "210 shown" : c1.failed?.error}`);
check(c2.ok, `concurrent text plan: ${c2.ok ? "typed" : c2.failed?.error}`);
const shorter = Math.min(s1.end - s1.start, s2.end - s2.start);
check(wallMs < serialMs - shorter / 2, `concurrent pair ${wallMs} ms saves at least half the shorter plan (${shorter} ms) against serial ${serialMs} ms`);

await new Promise((ok) => setTimeout(ok, 300));
const span = (id) => { const t = steps.slice(mark).filter((s) => s.id === id).map((s) => s.t); return t.length ? [Math.min(...t), Math.max(...t)] : null; };
const sa = span("mcp:e2e-concurrent-calc");
const sb = span("mcp:e2e-concurrent-text");
check(!!sa && !!sb && sa[0] <= sb[1] && sb[0] <= sa[1], `step events interleave on /events (calc ${sa?.join("–")}, text ${sb?.join("–")})`);

phase = "readback";
const textAx = await ax(b, EDIT);
check(textAx.split(LINE.trim()).length - 1 >= 2, "TextEdit holds the line twice (serial and concurrent runs)");
const calcAx = await ax(a, CALC);
check(calcAx.includes("210"), "Calculator shows 210");

clearInterval(sampler);
check(!stolen.length, `neither app came to the front (fronts seen: ${[...fronts].join(", ")}${stolen.length ? `; in front: ${[...new Set(stolen)].join(", ")}` : ""})`);
ctl.abort();
await sse;
await a.close();
await b.close();
process.exit(failures ? 1 : 0);
