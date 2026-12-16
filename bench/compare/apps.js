// App lifecycle for the comparison tasks: open in the background (`open -g`), wait for a window,
// quit only what the harness itself started. Nothing here activates an app.
import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applescript, asq, axDump } from "./osa.js";

export const SCRATCH = join(process.env.TMPDIR || tmpdir(), "openskydive-compare");
mkdirSync(SCRATCH, { recursive: true });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function run(cmd, args, timeoutMs = 20000) {
  return new Promise((ok, fail) => execFile(cmd, args, { timeout: timeoutMs }, (e, out) => (e ? fail(e) : ok(out.trim()))));
}

export async function isRunning(bundleId) {
  try { return (await run("lsappinfo", ["info", "-only", "pid", "-app", bundleId])).includes("pid"); } catch { return false; }
}

// Poll fn until it returns a truthy value or timeoutMs passes; resolves to the last value.
export async function until(fn, timeoutMs = 4000, everyMs = 150) {
  const end = Date.now() + timeoutMs;
  let v;
  for (;;) {
    try { v = await fn(); } catch { v = null; }
    if (v || Date.now() > end) return v;
    await sleep(everyMs);
  }
}

// `open -g` (never activates) with optional arguments, then wait for an AX window of the app.
export async function openBackground(bundleId, args = [], timeoutMs = 15000) {
  await run("open", ["-g", "-b", bundleId, ...args]);
  const ok = await until(async () => (await axDump(bundleId, 1)).length > 0, timeoutMs, 300);
  if (!ok) throw new Error(`skip: ${bundleId} has no window on the current Space (AX lists none)`);
}

// Quit an app by Apple event (no activation), unless it was running before the harness began.
export async function quitIfStarted(bundleId, wasRunning) {
  if (wasRunning) return;
  try { await applescript(`tell application id ${asq(bundleId)} to quit`); } catch { /* already gone */ }
}

// The first element of the dump that matches pred, or null.
export async function axFind(bundleId, pred, max) {
  return (await axDump(bundleId, max)).find(pred) ?? null;
}
