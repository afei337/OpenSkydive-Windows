// End-to-end check against a running app service (macOS):
//   node test/e2e-http.js [url]
// Waits its turn in the live-test queue, approves and starts Calculator in the background, and
// revokes the approval it added on exit.
// Runs an AX plan, a vision plan and a vision wait; the front app must not change.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { execFileSync } from "node:child_process";
import { liveSetup } from "./live-setup.js";

const url = process.argv[2] || "http://127.0.0.1:18790/mcp";
const front = () => execFileSync("lsappinfo", ["front"]).toString().trim();
const app = "com.apple.calculator";
await liveSetup("test/e2e-http.js", [app]);
const client = new Client({ name: "openskydive-e2e", version: "0" }, { capabilities: {} });
await client.connect(new StreamableHTTPClientTransport(new URL(url)));
const before = front();
let failures = 0;
async function act(label, args, expect) {
  const t0 = Date.now();
  const r = await client.callTool({ name: "act", arguments: { app, ...args } }, undefined, { timeout: 180000 });
  const res = JSON.parse(r.content[0].text);
  const ok = res.ok === expect;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}: ok=${res.ok} ${Date.now() - t0} ms; ${res.events.map((e) => e.note).join(" | ")}`);
}
console.log("tools:", (await client.listTools()).tools.map((t) => t.name).join(","));
await act("AX plan 12+30=42", { steps: [{ key: "Escape" }, { type: "12+30=" }], until: { ax_contains: "42" } }, true);
await act("vision plan 5,6,= -> 56", { steps: [{ key: "Escape" }, ..."56=".split("").map((k) => ({ locate_click: `the round calculator button labelled "${k}"` }))], until: { ax_contains: "56" } }, true);
await act("vision wait", { steps: [{ key: "Escape" }, { type: "9" }, { wait: { vision: "Does the calculator display show the number 9?" } }] }, true);
await act("timeout is reported", { steps: [{ key: "Escape" }], until: { ax_contains: "123456789" }, timeout_ms: 1000 }, false);
const same = front() === before;
console.log(`${same ? "PASS" : "FAIL"} front app unchanged`);
await client.close();
process.exit(failures || !same ? 1 : 0);
