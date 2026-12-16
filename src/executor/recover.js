// Recovery when the runtime cannot reach the Computer Use service ("Sky Computer Use native pipe
// startup failed"). Two causes are known after a ChatGPT update:
//  1. our runtime child still runs the old build and the new service refuses it: restart the child
//     (decided by the caller from the build stamp, see runtime.js);
//  2. a service from the old build still holds the service socket lock, so the new one cannot
//     start. Stop it only when every check agrees it is that stale service; otherwise do nothing.
// Fail-closed: one SIGTERM to one proven-stale process, never SIGKILL, never the same pid twice,
// never a healthy service (other agents and ChatGPT itself share it).
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

export const NATIVE_PIPE_FAILURE = "Sky Computer Use native pipe startup failed";
export const isNativePipeFailure = (text) => typeof text === "string" && text.includes(NATIVE_PIPE_FAILURE);

const EXE = "/Contents/MacOS/SkyComputerUseService";
const signalled = new Set();

function exec(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 5000, encoding: "utf8" }, (err, stdout, stderr) =>
      resolve({ code: err ? (typeof err.code === "number" ? err.code : -1) : 0, out: `${stdout}${stderr}` }));
  });
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// The service bundles OpenSkydive may find running: the one the runtime launches and the copy the
// ChatGPT app installs under CODEX_HOME.
export function serviceBundles(skyApp, codexHome = join(homedir(), ".codex")) {
  return [skyApp, join(codexHome, "computer-use/Codex Computer Use.app")];
}

// Returns true when a stale service was stopped (the caller may retry once).
export async function recoverStaleService(bundles, { log = () => {}, run = exec, kill = process.kill.bind(process), isAlive = alive, uid = process.getuid() } = {}) {
  const ps = await run("/bin/ps", ["-axww", "-o", "pid=,uid=,comm="]);
  if (ps.code !== 0) return log("recover: ps failed; nothing stopped"), false;
  const services = ps.out.split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(l)).filter(Boolean)
    .map(([, pid, u, path]) => ({ pid: Number(pid), uid: Number(u), path: path.trim() }))
    .filter((p) => p.path.endsWith(EXE) && p.uid === uid);
  if (services.length !== 1) return log(`recover: ${services.length} Computer Use services running; nothing stopped`), false;
  const [svc] = services;
  if (!bundles.some((b) => svc.path === `${b}${EXE}`)) return log(`recover: service at ${svc.path} is not a known bundle; nothing stopped`), false;
  if (svc.pid <= 1 || signalled.has(svc.pid)) return log(`recover: service ${svc.pid} was already asked to quit; nothing stopped`), false;
  // A service whose code on disk no longer matches what runs is from a replaced build.
  const check = await run("/usr/bin/codesign", ["--verify", "--strict", String(svc.pid)]);
  if (check.code === 0) return log(`recover: service ${svc.pid} is current; nothing stopped`), false;
  if (!/code.*(modified|not match|no longer|invalid)|resource.*(modified|added|missing)|not signed|No such/i.test(check.out)) {
    return log(`recover: codesign could not decide about service ${svc.pid} (${check.out.trim().slice(0, 200)}); nothing stopped`), false;
  }
  signalled.add(svc.pid);
  log(`recover: stopping stale Computer Use service ${svc.pid} (${check.out.trim().slice(0, 200)})`);
  try { kill(svc.pid, "SIGTERM"); } catch { return false; }
  for (let i = 0; i < 30 && isAlive(svc.pid); i++) await new Promise((r) => setTimeout(r, 100));
  return !isAlive(svc.pid);
}

// Test hook: forget which pids were signalled.
export function _resetSignalled() { signalled.clear(); }
