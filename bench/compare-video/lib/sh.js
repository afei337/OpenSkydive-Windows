// Process helpers for the comparison-video harness. Every helper returns a promise; osascript
// readbacks reuse bench/compare/osa.js so their failures read the same as the benchmark's.
import { execFile } from "node:child_process";
export { applescript, jxa, asq } from "../../compare/osa.js";

export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// stdout of a command; rejects with its stderr on a non-zero exit or a timeout.
export function run(cmd, args = [], { timeout = 30000, env } = {}) {
  return new Promise((ok, fail) => {
    execFile(cmd, args, { timeout, maxBuffer: 64 << 20, env: env ? { ...process.env, ...env } : process.env }, (err, out, errOut) => {
      if (err) return fail(new Error(`${cmd} ${args.slice(0, 3).join(" ")}: ${(errOut || err.message).trim().slice(0, 400)}`));
      ok(out.replace(/\n$/, ""));
    });
  });
}

// Same as run, but a failure is null instead of an error.
export const tryRun = (cmd, args, opts) => run(cmd, args, opts).catch(() => null);

// Waits until check() returns a truthy value (polled every `every` ms) or the time is up (null).
export async function until(check, { timeout = 10000, every = 200 } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await check().catch(() => null);
    if (v) return v;
    if (Date.now() >= end) return null;
    await sleep(every);
  }
}

// The keyboard and pointer go through cliclick (https://github.com/BlueM/cliclick); it posts
// ordinary HID events, so only call it after the target has been verified.
export const cliclick = (...cmds) => run("cliclick", ["-w", "30", ...cmds], { timeout: 60000 });
