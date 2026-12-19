#!/usr/bin/env node
// CLI and E2E smoke test for OpenSkydiveNative.app over ~/.local/state/openskydive/native.sock.
// Usage:
//   node native/bin/osd-native-test.js call <json>
//   node native/bin/osd-native-test.js test
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const SOCK = process.env.OPENSKYDIVE_NATIVE_SOCK || path.join(os.homedir(), ".local/state/openskydive/native.sock");

export function rpc(req, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const id = req.id ?? Math.floor(Math.random() * 1e9);
    const sock = net.createConnection(SOCK);
    let buf = "";
    const timer = setTimeout(() => { sock.destroy(); reject(new Error(`timeout on ${req.op}`)); }, timeoutMs);
    sock.on("error", (e) => { clearTimeout(timer); reject(e); });
    sock.on("connect", () => sock.write(JSON.stringify({ id, ...req }) + "\n"));
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl >= 0) {
        clearTimeout(timer);
        sock.end();
        try { resolve(JSON.parse(buf.slice(0, nl))); } catch (e) { reject(e); }
      }
    });
  });
}

function frontAndPointer() {
  const jxa = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
    const f = $.NSWorkspace.sharedWorkspace.frontmostApplication;
    const ev = $.CGEventCreate(null);
    const p = $.CGEventGetLocation(ev);
    JSON.stringify({ front: f ? ObjC.unwrap(f.bundleIdentifier) : null, x: Math.round(p.x), y: Math.round(p.y) });`;
  return JSON.parse(execFileSync("osascript", ["-l", "JavaScript", "-e", jxa], { encoding: "utf8" }).trim());
}

function findIndex(axText, pattern) {
  for (const line of axText.split("\n")) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (m && pattern.test(m[2])) return Number(m[1]);
  }
  return null;
}

async function waitForAx(app, pattern, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    const r = await rpc({ op: "ax", app, full: true });
    if (r.ok && r.text) {
      last = r.text;
      if (pattern.test(r.text)) return { matched: true, text: r.text };
    }
    await new Promise((r2) => setTimeout(r2, 100));
  }
  return { matched: false, text: last };
}

async function runTests() {
  const before = frontAndPointer();
  const health = await rpc({ op: "health" });
  console.log("health:", health);
  if (!health.ok) throw new Error(`health failed: ${health.error}`);
  if (!health.accessibility) throw new Error("accessibility permission not granted");
  if (!health.screenRecording) throw new Error("screen-recording permission not granted");

  // 1. Calculator: window, ax, frame, hash, element, AX click (7 * 6 = 42), key Escape
  execFileSync("open", ["-g", "-a", "Calculator"]);
  await new Promise((r) => setTimeout(r, 400));

  const win = await rpc({ op: "window", app: "com.apple.calculator" });
  console.log("calculator window:", win);
  if (!win.ok || win.width < 50) throw new Error("calculator window failed");

  const ax1 = await rpc({ op: "ax", app: "com.apple.calculator", full: true });
  if (!ax1.ok || !ax1.text.includes("App: Calculator.")) throw new Error("calculator ax failed");
  console.log("calculator ax lines:", ax1.text.split("\n").length);

  const frame1 = await rpc({ op: "frame", app: "com.apple.calculator" });
  if (!frame1.ok || !frame1.png || frame1.width < 50) throw new Error(`calculator frame failed: ${frame1.error}`);
  console.log(`calculator frame: ${frame1.width}x${frame1.height} scale=${frame1.scale} bytes=${Buffer.from(frame1.png, "base64").length}`);

  const h1 = await rpc({ op: "hash", app: "com.apple.calculator" });
  console.log("calculator hash1:", h1.hash);

  // Clear with Escape (and AllClear fallback if needed), polling up to 2 s for display 0.
  await rpc({ op: "key", app: "com.apple.calculator", key: "Escape" });
  let cleared = await waitForAx("com.apple.calculator", /Value: 0\b|value:0\b/, 600);
  if (!cleared.matched) {
    const iAC = findIndex(cleared.text, /ID: AllClear\b/);
    if (iAC != null) {
      await rpc({ op: "click", app: "com.apple.calculator", target: iAC });
      cleared = await waitForAx("com.apple.calculator", /Value: 0\b|value:0\b/, 2000);
    }
  }
  const axFresh = cleared.text ? { ok: true, text: cleared.text } : await rpc({ op: "ax", app: "com.apple.calculator", full: true });
  const i7 = findIndex(axFresh.text, /ID: Seven\b/);
  const iMul = findIndex(axFresh.text, /button Multiply\b|ID: Multiply\b/);
  const i6 = findIndex(axFresh.text, /ID: Six\b/);
  const iEq = findIndex(axFresh.text, /button Equals\b|ID: Equals\b/);
  if (i7 == null || iMul == null || i6 == null || iEq == null) {
    throw new Error(`missing calculator buttons: 7=${i7} *=${iMul} 6=${i6} ==${iEq}`);
  }
  const el7 = await rpc({ op: "element", app: "com.apple.calculator", index: i7 });
  const elWant = await rpc({ op: "element", app: "com.apple.calculator", want: { id: "Seven" } });
  console.log("element(index):", el7, "element(want):", elWant);

  for (const idx of [i7, iMul, i6, iEq]) {
    const r = await rpc({ op: "click", app: "com.apple.calculator", target: idx });
    if (!r.ok) throw new Error(`click ${idx} failed: ${r.error}`);
    await new Promise((r2) => setTimeout(r2, 80));
  }
  const res42 = await waitForAx("com.apple.calculator", /Value: 42\b|value:42\b/, 2000);
  const has42 = res42.matched;
  const h2 = await rpc({ op: "hash", app: "com.apple.calculator" });
  console.log("calculator 7*6=42:", has42, "hash2:", h2.hash);
  if (!has42) throw new Error("calculator did not compute 42");

  // 2. TextEdit: ensure a document window exists, type ASCII + Chinese + emoji + \n + \t, read back via AX
  execFileSync("osascript", ["-e", 'tell application "TextEdit" to make new document']);
  await new Promise((r) => setTimeout(r, 400));
  const sample = "Hello OpenSkydive\n你好火星🚀\tTabOK";
  const tRes = await rpc({ op: "type", app: "com.apple.TextEdit", text: sample });
  if (!tRes.ok) throw new Error(`TextEdit type failed: ${tRes.error}`);
  await new Promise((r) => setTimeout(r, 200));
  const docText = execFileSync("osascript", ["-e", 'tell application "TextEdit" to get text of front document'], { encoding: "utf8" }).trim();
  console.log("TextEdit readback:", JSON.stringify(docText));
  if (docText !== sample) {
    throw new Error(`TextEdit readback mismatch: got ${JSON.stringify(docText)}, want ${JSON.stringify(sample)}`);
  }
  const teAx = await rpc({ op: "ax", app: "com.apple.TextEdit", full: true });
  console.log("TextEdit ax lines:", teAx.text.split("\n").length);
  // Close the temporary unsaved TextEdit document cleanly without activating.
  execFileSync("osascript", ["-e", 'tell application "TextEdit" to close front document saving no']);

  // 3. Reset
  const resetRes = await rpc({ op: "reset" });
  if (!resetRes.ok) throw new Error(`reset failed: ${resetRes.error}`);

  const after = frontAndPointer();
  console.log("before:", before, "after:", after);
  if (before.front !== after.front) throw new Error(`front app changed: ${before.front} -> ${after.front}`);
  if (before.x !== after.x || before.y !== after.y) throw new Error(`pointer moved: (${before.x},${before.y}) -> (${after.x},${after.y})`);
  console.log("ALL TESTS PASSED");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , cmd, arg] = process.argv;
  if (cmd === "call" && arg) {
    const res = await rpc(JSON.parse(arg));
    console.log(JSON.stringify(res, null, 2));
  } else if (cmd === "test") {
    await runTests();
  } else {
    console.log("Usage: node native/bin/osd-native-test.js <test | call '<json>'>");
  }
}
