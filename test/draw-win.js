// End-to-end draw check on Windows:
//   node test/draw-win.js [--port 18797]
// Starts a spare service and helper, draws a small figure in Paint over MCP, verifies pixels changed,
// verifies the foreground window and cursor were restored, and verifies a toolbar/title-bar target
// is refused before drawing. Run in the signed-in interactive desktop at medium integrity.
import { spawn, execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { enterLiveQueue } from "../src/live-queue.js";
import { NativeClient } from "../src/executor/native/client.js";
import { imageSize } from "../src/vision/grounding.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const i = process.argv.indexOf("--port");
const port = Number(i > 0 ? process.argv[i + 1] : 18797);
const pipe = `\\\\.\\pipe\\openskydive-native-draw-${process.pid}`;
const results = [];
const note = (status, label, detail = "") => { results.push(status); console.log(`${status} ${label}${detail ? `: ${detail}` : ""}`); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const PS = `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool GetCursorPos(out System.Drawing.Point p);' -ReferencedAssemblies System.Drawing
$p = New-Object System.Drawing.Point; [void][W.U]::GetCursorPos([ref]$p)
"$([W.U]::GetForegroundWindow()) $($p.X) $($p.Y)"`;
const desk = () => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS], { windowsHide: true }).toString().trim();
const paintPids = () => {
  try { return execFileSync("tasklist", ["/fi", "imagename eq mspaint.exe", "/fo", "csv", "/nh"], { windowsHide: true }).toString().split(/\r?\n/).map((l) => Number(l.split('","')[1])).filter(Boolean); } catch { return []; }
};
const paintWindowIds = () => {
  try {
    return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "@(Get-Process mspaint -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Sort-Object Id | ForEach-Object { $_.MainWindowHandle.ToInt64() }) -join ','"], { windowsHide: true }).toString().trim();
  } catch { return ""; }
};
const waitStablePaint = async () => {
  let last = "";
  let same = 0;
  for (let t = 0; t < 80; t++) {
    await sleep(250);
    const now = paintWindowIds();
    if (now && now === last) same++; else same = 0;
    last = now;
    if (same >= 4) return now;
  }
  return last;
};
const picture = (res) => res.content.find((c) => c.type === "image");
const textOf = (res) => res.content.find((c) => c.type === "text")?.text ?? "";

if (process.platform !== "win32") { console.log("draw-win: Windows only"); process.exit(0); }
await enterLiveQueue("test/draw-win.js");
const paintBefore = new Set(paintPids());
if (!paintWindowIds()) {
  spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Start-Process -FilePath 'mspaint.exe'"], { windowsHide: true, stdio: "ignore" });
}
const stablePaint = await waitStablePaint();
console.log(`Paint window stable: ${stablePaint || "none"}`);
const env = { ...process.env, OPENSKYDIVE_EXECUTOR: "native", OPENSKYDIVE_NATIVE_SOCKET: pipe };
const service = spawn(process.execPath, [join(root, "bin", "openskydive.js"), "serve", "--port", String(port)], { env, windowsHide: true, stdio: ["ignore", "inherit", "inherit"] });
let helperPid = null;
const cleanup = () => {
  try { service.kill(); } catch { /* gone */ }
  if (helperPid) try { process.kill(helperPid); } catch { /* gone */ }
  for (const pid of paintPids()) if (!paintBefore.has(pid)) try { process.kill(pid); } catch { /* gone */ }
};
process.prependListener("exit", cleanup);

let failed = false;
try {
  let health = null;
  for (let t = 0; t < 60 && !health; t++) {
    await sleep(250);
    health = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json()).catch(() => null);
  }
  note(health ? "PASS" : "FAIL", "/health answers", health ? `version ${health.version}` : "no answer in 15 s");
  if (!health) throw new Error("service did not start");

  const client = new Client({ name: "openskydive-draw-win", version: "0" }, { capabilities: {} });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  const before = desk();
  const shot = await client.callTool({ name: "observe", arguments: { app: "mspaint.exe", screenshot: true, ocr: false } }, undefined, { timeout: 60000 });
  const beforePng = Buffer.from(picture(shot)?.data ?? "", "base64");
  const size = imageSize(beforePng);
  note(!shot.isError && size ? "PASS" : "FAIL", "observe Paint + screenshot", size ? `${size.width}x${size.height}` : textOf(shot).slice(0, 240));
  if (!size) throw new Error("no Paint screenshot");

  const w = size.width, h = size.height;
  const x0 = Math.round(w * 0.30), x1 = Math.round(w * 0.42);
  const y0 = Math.round(h * 0.40), y1 = Math.round(h * 0.55), ym = Math.round(h * 0.47);
  const lines = [
    [[x0, y1], [x0, y0], [x1, y0], [x1, y1], [x0, y1]],
    [[x0, ym], [x1, ym]],
  ];
  const drawn = await client.callTool({ name: "act", arguments: { app: "mspaint.exe", steps: [{ draw: lines }], screenshot: true } }, undefined, { timeout: 120000 });
  let out = null;
  try { out = JSON.parse(textOf(drawn)); } catch { /* error text */ }
  const drewNote = out?.events?.map((e) => e.note).filter(Boolean).join(" | ") ?? textOf(drawn);
  note(!drawn.isError && out?.ok ? "PASS" : "FAIL", "draw in Paint", out ? drewNote.slice(0, 260) : textOf(drawn).slice(0, 260));
  const afterPng = Buffer.from(picture(drawn)?.data ?? "", "base64");
  note(afterPng.length > 0 && !beforePng.equals(afterPng) ? "PASS" : "FAIL", "Paint pixels changed");

  const refused = await client.callTool({ name: "act", arguments: { app: "mspaint.exe", steps: [{ draw: [[[5, 5], [30, 5], [30, 15]]] }] } }, undefined, { timeout: 60000 });
  let r = null;
  try { r = JSON.parse(textOf(refused)); } catch { /* error text */ }
  const refusedText = JSON.stringify(r ?? textOf(refused));
  note(refused.isError || r?.ok === false ? (/not on the canvas|not on the app's window|nothing drawn/.test(refusedText) ? "PASS" : "FAIL") : "FAIL", "refuses title bar / toolbar target", (r?.failed?.error ?? textOf(refused)).slice(0, 220));

  const after = desk();
  note(after === before ? "PASS" : "FAIL", "foreground window and cursor restored", `${before} -> ${after}`);

  const hc = new NativeClient({ path: pipe });
  const hh = await hc.call("health", {}, { timeoutMs: 5000, launch: false }).catch(() => null);
  hc.close();
  helperPid = hh?.pid ?? null;
  note(hh?.interactive && hh?.integrity === "medium" ? "PASS" : "FAIL", "helper interactive at medium integrity", hh ? `session ${hh.session}, integrity ${hh.integrity}` : "no health reply");
  await client.close();
} catch (e) {
  failed = true;
  console.log(`FAIL draw-win: ${e.message}`);
}
const fails = results.filter((s) => s === "FAIL").length;
console.log(`draw-win: ${results.filter((s) => s === "PASS").length} pass, ${fails} fail`);
process.exit(failed || fails ? 1 : 0);
