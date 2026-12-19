// macOS side of the service: where config and state live, how the native helper app is found and
// started, how apps are reopened in the background, and the host tools other modules shell out to.
// Paths are POSIX on purpose, so Windows test runs exercise exactly what a Mac does.
import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { posix } from "node:path";
import { axTrusted } from "../executor/axframe.js";

const { join } = posix;
const home = () => homedir().replaceAll("\\", "/");

export const HELPER = "OpenSkydiveNative.app";

// Helper candidates, first existing wins:
//   1. executor.nativeApp in the config / OPENSKYDIVE_NATIVE_APP
//   2. the OpenSkydive.app this service is bundled in: Contents/Helpers/OpenSkydiveNative.app
//   3. /Applications/OpenSkydive.app/Contents/Helpers/OpenSkydiveNative.app
//   4. /Applications/OpenSkydiveNative.app (native/build.sh --install)
//   5. the repository build: native/build/OpenSkydiveNative.app
function helperCandidates(explicit, serviceRoot) {
  if (explicit) return [explicit];
  const list = [];
  const m = /^(.*\.app)\/Contents\/Resources\/service$/.exec(serviceRoot);
  if (m) list.push(join(m[1], "Contents/Helpers", HELPER));
  list.push(join("/Applications/OpenSkydive.app/Contents/Helpers", HELPER));
  list.push(join("/Applications", HELPER));
  list.push(join(serviceRoot, "native/build", HELPER));
  return list;
}

// The helper is its own responsible process for TCC, so it is started through LaunchServices in
// the background (`open -g -j -a`), never spawned as the service's child; resolves when `open` returns.
function launchHelper(path, _opts = {}, run = execFile) {
  return new Promise((ok, fail) => {
    run("/usr/bin/open", ["-g", "-j", "-a", path], { timeout: 10000 }, (err, _out, stderr) => {
      if (err) fail(new Error(`could not launch ${path}: ${(stderr || err.message).toString().trim()}`));
      else ok();
    });
  });
}

// `open -g` shows a hidden app and reopens its main window without activating it (the front app,
// focus and pointer stay where they are).
export function openArgs(app) {
  const a = String(app);
  if (a.startsWith("/") || a.endsWith(".app")) return ["-g", a];
  if (/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+){2,}$/.test(a)) return ["-g", "-b", a];
  return ["-g", "-a", a];
}

function reopenApp(app, run = execFile) {
  return new Promise((resolve, reject) => {
    run("/usr/bin/open", openArgs(app), { timeout: 10000 }, (err, _out, stderr) =>
      err ? reject(new Error(`could not reopen ${app}: ${(stderr || err.message).toString().trim()}`)) : resolve());
  });
}

// Launch in the background: `open -g` never activates the app. With front, plain `open` launches
// or activates it (and reopens a window if it has none); it needs no Apple Events permission.
// Resolves with the name or id that opened it. A bundle id no installed app has (a guessed or an old
// one: a planner wrote com.apple.iWork.Numbers for com.apple.Numbers) is tried once more by its last
// part as the app's name, so the request does not move on to another app.
function openApp(app, { front = false } = {}, run = execFile) {
  const once = (target) => new Promise((ok, fail) => run("open", front ? target : ["-g", ...target], { timeout: 15000 }, (e) => (e ? fail(e) : ok())));
  const failed = (e) => { throw new Error(`open ${app}: ${e.message}`); };
  if (!/^[\w-]+(\.[\w-]+)+$/.test(app) || app.endsWith(".app")) return once(["-a", app]).then(() => app, failed);
  const name = app.split(".").pop();
  return once(["-b", app]).then(() => app, (e) => once(["-a", name]).then(() => name, () => failed(e)));
}

// OpenSkydive's own Settings window: the app handles openskydive://settings (app/, AppDelegate).
// `open -b` sends the URL to that bundle even when another copy registered the scheme first.
export const APP_BUNDLE = "fun.brezza.openskydive.app";
function openSettings(run = execFile) {
  return new Promise((ok, fail) => run("/usr/bin/open", ["-b", APP_BUNDLE, "openskydive://settings"], { timeout: 15000 },
    (e) => (e ? fail(new Error(`could not open OpenSkydive Settings: ${e.message}`)) : ok())));
}

// Another openskydive:// link for the app, such as openskydive://scale?change=smaller (resize_bar, bar.js).
function openAppLink(link, run = execFile) {
  return new Promise((ok, fail) => run("/usr/bin/open", ["-b", APP_BUNDLE, link], { timeout: 15000 },
    (e) => (e ? fail(new Error(`could not reach the OpenSkydive app: ${e.message}`)) : ok())));
}

// Pid listening on a TCP port, or null.
function listener(port) {
  try {
    return Number(execFileSync("lsof", ["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"]).toString().trim().split("\n")[0]) || null;
  } catch { return null; }
}

// The process start time guards the live queue against pid reuse.
function processStart(pid) {
  try { return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C" } }).toString().trim() || null; } catch { return null; }
}

// A bundle id as given, or the id inside an .app path.
function appId(arg) {
  const a = arg.replace(/\/+$/, "");
  if (a.endsWith(".app") || a.includes("/")) {
    return execFileSync("/usr/bin/defaults", ["read", `${a}/Contents/Info`, "CFBundleIdentifier"]).toString().trim();
  }
  if (!/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$/.test(a)) throw new Error(`"${arg}" is neither a bundle id nor an .app path`);
  return a;
}

export const darwin = {
  name: "darwin",
  configFile: (env = process.env) => env.OPENSKYDIVE_CONFIG || join(home(), ".config/openskydive/config.json"),
  stateDir: () => join(home(), ".local/state/openskydive"),
  defaultSocket: () => join(home(), ".local/state/openskydive/native.sock"),
  // Approvals file of the Computer Use runtime the chatgpt backend drives.
  approvalsPath: () => join(home(),
    "Library/Group Containers/2DC432GLL2.com.openai.sky.CUAService/Library/Application Support/Software/ComputerUseAppApprovals.json"),
  heldSeparator: ":",
  helperName: HELPER,
  helperCandidates,
  launchHelper,
  // A Unix socket is a file; whether it exists says whether a helper may be listening.
  socketPresent: (path) => existsSync(path),
  reopenApp,
  openApp,
  openSettings,
  openAppLink,
  listener,
  processStart,
  appId,
  appIdUsage: "<bundle id | App.app>",
  axTrusted,
  chatgpt: true,
  draw: true,
  restartHost: "OpenSkydive.app",
  // The app starts the service again when its node process exits cleanly.
  stopService: (pid) => process.kill(pid, "SIGTERM"),
  // openskydive queue --app: launched hidden, never activated.
  startInBackground: (id) => { execFileSync("/usr/bin/open", ["-g", "-b", id]); },
  probeApp: "com.apple.finder",
};
