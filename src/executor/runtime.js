// Locate the computer-use runtime inside the installed ChatGPT desktop app and describe how to
// start it. OpenSkydive runs the app's own `@oai/cua-repl` MCP server with the app's own Node,
// in place: nothing is copied, patched or redistributed. The one addition is our trusted Sky
// service (trusted/sky-service.mjs), which ends turns natively (see that file).
import { existsSync, mkdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_APP = "/Applications/ChatGPT.app";
const BUNDLE_ID = "com.openai.codex";
const TEAM_ID = "2DC432GLL2";
const SKY_SRC = "lib/node_modules/@oai/sky/dist/project/cua/sky_js/src";
const TRUSTED_DIR = join(dirname(fileURLToPath(import.meta.url)), "trusted");

// Paths inside one app bundle.
export function layout(app = DEFAULT_APP) {
  const resources = join(app, "Contents/Resources");
  const node = join(resources, "cua_node");
  const sky = join(node, "lib/node_modules/@oai/sky/Codex Computer Use.app");
  return {
    app, resources, nodeDir: node,
    node: join(node, "bin/node"),
    nodeRepl: join(node, "bin/node_repl"),
    server: join(node, "lib/node_modules/@oai/cua-repl/bin/cua-repl.mjs"),
    modules: join(node, "lib/node_modules"),
    skyApp: sky,
    skyService: join(node, SKY_SRC, "service.js"),
    skyClient: join(node, SKY_SRC, "targets/mac/client.js"),
    turnEndedCli: join(sky, "Contents/SharedSupport/SkyComputerUseClient.app/Contents/MacOS/SkyComputerUseClient"),
    infoPlist: join(app, "Contents/Info.plist"),
  };
}

// stdout and stderr together (codesign prints its identity on stderr).
const sh = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 15000 });
  return `${r.stdout ?? ""}${r.stderr ?? ""}`;
};

// Throws with a readable reason when the app is not the signed ChatGPT app with a computer-use
// runtime. The signature check reads the identity only (no deep verification on every start).
export function validate(app = DEFAULT_APP, run = sh) {
  const l = layout(app);
  if (!existsSync(l.infoPlist)) throw new Error(`ChatGPT desktop app not found at ${app}`);
  const id = run("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", l.infoPlist]).trim();
  if (id !== BUNDLE_ID) throw new Error(`${app} has bundle id "${id}", expected ${BUNDLE_ID}`);
  const sig = run("/usr/bin/codesign", ["-dv", "--verbose=2", app]);
  if (!new RegExp(`^TeamIdentifier=${TEAM_ID}$`, "m").test(sig)) {
    throw new Error(`${app} is not signed by OpenAI (team ${TEAM_ID})`);
  }
  for (const key of ["node", "nodeRepl", "server", "skyService", "skyClient"]) {
    if (!existsSync(l[key])) throw new Error(`the ChatGPT app has no computer-use runtime (${l[key]} is missing)`);
  }
  return l;
}

// Identity of the build on disk; it changes when the ChatGPT app updates itself.
export function buildStamp(l) {
  try {
    return [l.infoPlist, l.nodeRepl].map((p) => { const s = statSync(p); return `${s.dev}:${s.ino}:${s.ctimeMs}`; }).join("|");
  } catch {
    return null;
  }
}

// The runtime's environment. It is built from scratch, never from process.env: the runtime passes
// its environment to the Computer Use service and to every app that service launches.
export function environment(l, sessionId, env = process.env) {
  const home = env.HOME || homedir();
  // The runtime's state directory (it calls it CODEX_HOME). OpenSkydive keeps its own, so it never reads or
  // writes a Codex installation's config, login or sessions under ~/.codex.
  const runtimeHome = env.OPENSKYDIVE_RUNTIME_HOME || join(home, ".local/state/openskydive/runtime");
  const keep = Object.fromEntries(["USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "__CF_USER_TEXT_ENCODING"]
    .filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
  return {
    ...keep,
    HOME: home,
    PATH: `${join(l.nodeDir, "bin")}:/usr/bin:/bin:/usr/sbin:/sbin`,
    CODEX_HOME: runtimeHome,
    CUA_REPL_NODE_REPL_PATH: l.nodeRepl,
    NODE_REPL_NODE_PATH: l.node,
    NODE_REPL_NODE_MODULE_DIRS: l.modules,
    NODE_REPL_TRUSTED_CODE_PATHS: [TRUSTED_DIR, runtimeHome, l.modules, join(l.resources, "plugins")].join(":"),
    NODE_REPL_TRUSTED_SERVICES: JSON.stringify({ sky: join(TRUSTED_DIR, "sky-service.mjs") }),
    OPENSKYDIVE_SKY_SERVICE_PATH: l.skyService,
    OPENSKYDIVE_SKY_CLIENT_PATH: l.skyClient,
    CUA_REPL_ENABLED_SURFACES: "computer",
    CUA_REPL_BROWSER_ENV: "codex-app",
    CODEX_CLI_PATH: join(l.resources, "codex-cli/bin/codex"),
    SKY_CUA_SERVICE_PATH: l.skyApp,
    NODE_REPL_NATIVE_PIPE_CONNECT_TIMEOUT_MS: "1000",
    NODE_REPL_DISABLE_ANALYTICS: "1",
    NODE_REPL_REQUEST_META: JSON.stringify({ "x-codex-turn-metadata": { session_id: sessionId, turn_id: `${sessionId}-connection` } }),
  };
}

// How to start the runtime's MCP server over stdio.
export function launch(l, sessionId, env) {
  const spec = environment(l, sessionId, env);
  mkdirSync(spec.CODEX_HOME, { recursive: true, mode: 0o700 });
  return { command: l.node, args: [l.server], env: spec, stderr: "pipe" };
}
