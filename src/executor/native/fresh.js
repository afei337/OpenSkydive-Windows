// A helper process older than its own executable is stale: the app was updated or rebuilt while
// the old helper kept running, so newer ops (quit) answer "unknown op" until it restarts. On each
// new connection the client asks the helper for its pid, compares the process start time with the
// executable's modification time, and when the file is newer stops that process so the next dial
// launches the current build. macOS only; a failed probe never blocks the connection.
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";

const SLACK_MS = 2000; // lstart has one-second resolution

export function freshDeps() {
  return {
    path: (pid) => execFileSync("ps", ["-o", "comm=", "-p", String(pid)]).toString().trim() || null,
    started: (pid) => {
      const s = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C" } }).toString().trim();
      const t = Date.parse(s);
      return Number.isFinite(t) ? t : null;
    },
    modified: (file) => statSync(file).mtimeMs,
    kill: (pid) => process.kill(pid, "SIGTERM"),
  };
}

// Resolves true when the helper behind `client` was stale and has been asked to stop.
export async function replaceStale(client, log = () => {}, deps = freshDeps()) {
  let pid, file, started, modified;
  try {
    pid = (await client.call("health", {}, { timeoutMs: 5000, launch: false })).pid;
    if (!Number.isInteger(pid) || pid <= 0) return false;
    file = deps.path(pid);
    started = file && deps.started(pid);
    modified = started && deps.modified(file);
  } catch (e) {
    log(`native: helper freshness not checked: ${e.message}`);
    return false;
  }
  if (!started || !modified || modified <= started + SLACK_MS) return false;
  log(`native: helper pid ${pid} started ${new Date(started).toISOString()} but ${file} changed ${new Date(modified).toISOString()}; restarting it`);
  try { deps.kill(pid); } catch (e) { log(`native: could not stop stale helper ${pid}: ${e.message}`); return false; }
  return true;
}
