import { test } from "node:test";
import assert from "node:assert/strict";
import { layout, validate, environment } from "../src/executor/runtime.js";
import { recoverStaleService, serviceBundles, isNativePipeFailure, _resetSignalled } from "../src/executor/recover.js";

// The chatgpt backend drives the ChatGPT app for macOS: its POSIX layout and ps/codesign recovery
// do not exist on Windows, where the backend refuses to start (src/executor/native/backend.js).
const macOnly = { skip: process.platform === "win32" && "chatgpt backend is macOS only" };

test("validate refuses an app that is missing or not OpenAI's", () => {
  assert.throws(() => validate("/nonexistent/ChatGPT.app"), /not found/);
  const app = "/Applications/ChatGPT.app";
  const fake = (id, team) => (cmd) => (cmd.endsWith("plutil") ? `${id}\n` : `Identifier=${id}\nTeamIdentifier=${team}\n`);
  // On a Mac without the app both fail at "not found"; with it, at the identity checks.
  assert.throws(() => validate(app, fake("com.example.app", "2DC432GLL2")), /bundle id|not found/);
  assert.throws(() => validate(app, fake("com.openai.codex", "XXXXXXXXXX")), /not signed|not found/);
});

test("the runtime environment is built from scratch and trusts our Sky service", macOnly, () => {
  const env = environment(layout("/Applications/ChatGPT.app"), "s1", { HOME: "/Users/x", CODEX_HOME: "/Users/x/.codex", SECRET_TOKEN: "t", CLAUDE_CODE_SESSION_ID: "c", LANG: "en_US.UTF-8" });
  assert.equal(env.SECRET_TOKEN, undefined);
  assert.equal(env.CLAUDE_CODE_SESSION_ID, undefined);
  assert.equal(env.LANG, "en_US.UTF-8");
  assert.match(JSON.parse(env.NODE_REPL_TRUSTED_SERVICES).sky, /src\/executor\/trusted\/sky-service\.mjs$/);
  assert.match(env.NODE_REPL_TRUSTED_CODE_PATHS.split(":")[0], /src\/executor\/trusted$/);
  assert.match(env.SKY_CUA_SERVICE_PATH, /@oai\/sky\/Codex Computer Use\.app$/);
  assert.equal(env.CODEX_HOME, "/Users/x/.local/state/openskydive/runtime", "never the Codex home");
  assert.ok(!env.NODE_REPL_TRUSTED_CODE_PATHS.split(":").includes("/Users/x/.codex"));
  assert.equal(JSON.parse(env.NODE_REPL_REQUEST_META)["x-codex-turn-metadata"].session_id, "s1");
});

const EXE = "/Contents/MacOS/SkyComputerUseService";
function host({ rows, codesign }) {
  const killed = [];
  const run = async (cmd) => (cmd === "/bin/ps" ? { code: 0, out: rows.join("\n") } : codesign);
  return { killed, opts: { run, uid: 501, kill: (pid, sig) => killed.push([pid, sig]), isAlive: (pid) => !killed.some(([p]) => p === pid) } };
}

test("recovery stops only a single proven-stale service, once", macOnly, async () => {
  _resetSignalled();
  const bundles = serviceBundles("/A/Sky.app", "/Users/x/.codex");
  const stale = { code: 1, out: "13474: code or signature have been modified" };
  let h = host({ rows: [`13474 501 /Users/x/.codex/computer-use/Codex Computer Use.app${EXE}`], codesign: stale });
  assert.equal(await recoverStaleService(bundles, h.opts), true);
  assert.deepEqual(h.killed, [[13474, "SIGTERM"]]);
  h = host({ rows: [`13474 501 /Users/x/.codex/computer-use/Codex Computer Use.app${EXE}`], codesign: stale });
  assert.equal(await recoverStaleService(bundles, h.opts), false, "never the same pid twice");
  for (const [rows, codesign] of [
    [[`20 501 /A/Sky.app${EXE}`], { code: 0, out: "" }],
    [[`21 501 /A/Sky.app${EXE}`, `22 501 /Users/x/.codex/computer-use/Codex Computer Use.app${EXE}`], stale],
    [[`23 501 /Elsewhere/Sky.app${EXE}`], stale],
    [[`24 0 /A/Sky.app${EXE}`], stale],
    [[`25 501 /A/Sky.app${EXE}`], { code: 1, out: "something unexpected" }],
  ]) {
    h = host({ rows, codesign });
    assert.equal(await recoverStaleService(bundles, h.opts), false, JSON.stringify(rows));
    assert.deepEqual(h.killed, []);
  }
});

test("only the runtime's exact service failure triggers recovery", () => {
  assert.equal(isNativePipeFailure("Error: Sky Computer Use native pipe startup failed"), true);
  assert.equal(isNativePipeFailure("window not found"), false);
});
