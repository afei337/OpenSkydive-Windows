// End-to-end check on Windows (docs/windows-executor.md, acceptance):
//   node test/e2e-win.js [--port 18795]
// Run it in the signed-in desktop session at normal integrity (a scheduled task with an
// interactive logon, never over SSH: session 0 sees no windows). It waits for the live queue,
// starts its own service on a spare port with its own helper pipe, then over MCP observes
// Calculator, clears it and computes 12+30 to a checked 42 on its display (element CalculatorResults). The
// foreground window and the cursor must not move. Input ops the helper does not have yet answer
// `unsupported: <op>`: those steps print PENDING and do not fail the run. When it started Calculator itself, it then
// quits it with a {quit: true} step. Everything it started (service, helper, Calculator) is stopped on every exit
// path: a normal end, a failed step, an exception, Ctrl+C or a kill signal.
import { spawn, execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { enterLiveQueue } from "../src/live-queue.js";
import { NativeClient } from "../src/executor/native/client.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const i = process.argv.indexOf("--port");
const port = Number(i > 0 ? process.argv[i + 1] : 18795);
const pipe = `\\\\.\\pipe\\openskydive-native-e2e-${process.pid}`;
const app = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App";
const results = [];
const note = (status, label, detail = "") => { results.push(status); console.log(`${status} ${label}${detail ? `: ${detail}` : ""}`); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Foreground window, cursor position and integrity level of this process, read through Win32.
const PS = `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool GetCursorPos(out System.Drawing.Point p);' -ReferencedAssemblies System.Drawing
$p = New-Object System.Drawing.Point; [void][W.U]::GetCursorPos([ref]$p)
"$([W.U]::GetForegroundWindow()) $($p.X) $($p.Y)"`;
const desk = () => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS], { windowsHide: true }).toString().trim();
const pidsOf = (image) => {
  try { return execFileSync("tasklist", ["/fi", `imagename eq ${image}`, "/fo", "csv", "/nh"], { windowsHide: true }).toString().split(/\r?\n/).map((l) => Number(l.split('","')[1])).filter(Boolean); } catch { return []; }
};
const calcPids = () => pidsOf("CalculatorApp.exe");
const helperPids = () => pidsOf("openskydive-native.exe");

if (process.platform !== "win32") { console.log("e2e-win: Windows only"); process.exit(0); }
await enterLiveQueue("test/e2e-win.js");
const calcBefore = new Set(calcPids());
// This run's helper is the one on its own pipe; helpers already running (the default pipe's) stay.
const helpersBefore = new Set(helperPids());
const env = { ...process.env, OPENSKYDIVE_EXECUTOR: "native", OPENSKYDIVE_NATIVE_SOCKET: pipe };
const service = spawn(process.execPath, [join(root, "bin", "openskydive.js"), "serve", "--port", String(port)], { env, windowsHide: true, stdio: ["ignore", "inherit", "inherit"] });
let helperPid = null;
let cleaned = false;
const cleanup = () => {
  if (cleaned) return;
  cleaned = true;
  try { service.kill(); } catch { /* gone */ }
  const helpers = new Set([helperPid, ...helperPids().filter((p) => !helpersBefore.has(p))].filter(Boolean));
  for (const pid of helpers) try { process.kill(pid); } catch { /* gone */ }
  for (const pid of calcPids()) if (!calcBefore.has(pid)) try { process.kill(pid); } catch { /* gone */ }
};
process.prependListener("exit", cleanup);
for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) process.on(sig, () => { console.log(`e2e-win: ${sig}, stopping`); process.exit(130); });
process.on("uncaughtException", (e) => { console.log(`FAIL e2e-win: ${e.stack ?? e}`); process.exit(1); });
process.on("unhandledRejection", (e) => { console.log(`FAIL e2e-win: ${e?.stack ?? e}`); process.exit(1); });

let failed = false;
try {
  let health = null;
  for (let t = 0; t < 60 && !health; t++) {
    await sleep(250);
    health = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json()).catch(() => null);
  }
  note(health ? "PASS" : "FAIL", "/health answers", health ? `version ${health.version}, ax_trusted ${health.ax_trusted}` : "no answer in 15 s");
  if (!health) throw new Error("service did not start");

  const client = new Client({ name: "openskydive-e2e-win", version: "0" }, { capabilities: {} });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  const before = desk();
  const tools = (await client.listTools()).tools.map((t) => t.name);
  note(tools.includes("observe") && tools.includes("act") ? "PASS" : "FAIL", "tools", tools.join(","));

  const t0 = Date.now();
  const obs = await client.callTool({ name: "observe", arguments: { app } }, undefined, { timeout: 60000 });
  const text = obs.content.find((c) => c.type === "text")?.text ?? "";
  // The display's name follows the display language ("Display is 0", "显示为 0"); its id does not.
  const display = /\S[^\n]*, ID: CalculatorResults/.exec(text)?.[0];
  if (!display) console.log(text.split("\n").slice(0, 40).join("\n"));
  note(!obs.isError && display ? "PASS" : "FAIL", "observe Calculator", obs.isError ? text.slice(0, 300) : `${display ?? "no display line"}; ${text.split("\n").length} lines, ${Date.now() - t0} ms`);

  // XAML ignores a background Escape (it answers needs-focus), so the display is cleared with the
  // Clear button, by its AX index from this observe.
  const clear = Number(/^\s*(\d+) [^\n]*ID: clearButton\b/m.exec(text)?.[1]);
  if (!Number.isInteger(clear)) throw new Error("no clearButton in the Calculator tree");
  const c = await client.callTool({ name: "act", arguments: { app, steps: [{ click: clear }], until: { ax_contains: " 0, ID: CalculatorResults" }, timeout_ms: 5000 } }, undefined, { timeout: 60000 });
  const cleared = JSON.parse(c.content[0]?.text ?? "{}");
  note(cleared.ok ? "PASS" : "FAIL", "act click Clear -> display shows 0", cleared.ok ? "" : JSON.stringify(cleared).slice(0, 300));
  const t1 = Date.now();
  const r = await client.callTool({ name: "act", arguments: { app, steps: [{ type: "12+30=" }], until: { ax_contains: " 42, ID: CalculatorResults" }, timeout_ms: 10000 } }, undefined, { timeout: 60000 });
  const out = r.content[0]?.text ?? "";
  let res = null;
  try { res = JSON.parse(out); } catch { /* an error text */ }
  const why = res ? (res.events ?? []).map((e) => e.note).join(" | ") || res.failed?.error || "" : out;
  if (res?.ok) note("PASS", "act 12+30= -> display shows 42", `${Date.now() - t1} ms`);
  else if (/unsupported: /.test(JSON.stringify(res ?? out))) note("PENDING", "act 12+30= (input ops not in the helper yet)", why.slice(0, 300));
  else note("FAIL", "act 12+30= -> display shows 42", why.slice(0, 400));

  const after = desk();
  note(after === before ? "PASS" : "FAIL", "foreground window and cursor unchanged", `${before} -> ${after}`);

  // Quit closes Calculator's window in the background (helper op quit); only one this run started.
  if (calcBefore.size) note("PENDING", "quit Calculator", "it was running before the test: left open");
  else {
    const q = await client.callTool({ name: "act", arguments: { app, steps: [{ quit: true }] } }, undefined, { timeout: 60000 });
    let qr = null;
    try { qr = JSON.parse(q.content[0]?.text ?? ""); } catch { /* an error text */ }
    const said = JSON.stringify(qr ?? q.content[0]?.text ?? "");
    note(qr?.ok && /no longer running/.test(said) ? "PASS" : "FAIL", "act quit Calculator", said.slice(0, 300));
    note(desk() === before ? "PASS" : "FAIL", "foreground window and cursor unchanged after quit");
  }

  const h = new NativeClient({ path: pipe });
  const hh = await h.call("health", {}, { timeoutMs: 5000, launch: false }).catch(() => null);
  h.close();
  helperPid ??= hh?.pid ?? null;
  note(hh?.interactive && hh?.integrity === "medium" ? "PASS" : "FAIL", "helper in the interactive session at medium integrity",
    hh ? `session ${hh.session}, integrity ${hh.integrity}` : "no health reply");
  await client.close();
} catch (e) {
  failed = true;
  console.log(`FAIL e2e-win: ${e.message}`);
}
const fails = results.filter((s) => s === "FAIL").length;
console.log(`e2e-win: ${results.filter((s) => s === "PASS").length} pass, ${fails} fail, ${results.filter((s) => s === "PENDING").length} pending`);
process.exit(failed || fails ? 1 : 0);
