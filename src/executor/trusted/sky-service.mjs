// OpenSkydive's Sky service for the runtime's trusted worker (registered through
// NODE_REPL_TRUSTED_SERVICES by runtime.js). It forwards every request to the original service
// and adds one thing the ChatGPT app normally does itself: when node_repl reports that a turn
// ended (the executor calls `turn_ended` before `js_reset`), it tells the native Computer Use
// service, which then drops that turn's event taps and agent cursor. Without this the service
// keeps per-app taps on every app a request touched until the service exits.
// This file runs inside the runtime's own Node, so it only uses Node built-ins.
import { pathToFileURL } from "node:url";
import { Buffer } from "node:buffer";

// node_repl waits 5 s for turn-ended handlers; answer before that and let a slow request finish
// in the background (the next request waits for it).
const HOOK_MS = 4000;
const NATIVE_TIMEOUT_S = 15;
const MAX_TURNS = 128;

const turns = new Map(); // "session\u0000turn" -> turn metadata seen on a Sky request
let original;
let client;
let hooked = false;
let pending = Promise.resolve();

const runtime = () => globalThis.nodeRepl;
const keyOf = (s, t) => `${s}\u0000${t}`;

function turnMetadata(rt) {
  try {
    let m = rt.requestMeta?.["x-codex-turn-metadata"];
    if (m instanceof Uint8Array) m = Buffer.from(m).toString("utf8");
    if (typeof m === "string") m = JSON.parse(m);
    if (!m || typeof m !== "object" || typeof m.session_id !== "string" || typeof m.turn_id !== "string") return null;
    if (!m.session_id.trim() || !m.turn_id.trim()) return null;
    return JSON.parse(JSON.stringify(m));
  } catch {
    return null;
  }
}

async function nativeClient(rt) {
  if (!client) {
    const { MacComputerUseClient } = await import(pathToFileURL(rt.env.OPENSKYDIVE_SKY_CLIENT_PATH).href);
    client = new MacComputerUseClient();
  }
  return client;
}

// Send the native turn-ended request; errors are logged, never thrown into a later request.
function notify(rt, metadata) {
  const started = Date.now();
  const run = nativeClient(rt)
    .then((c) => c.request("ComputerUseIPCCodexTurnEndedRequest",
      { threadID: metadata.session_id, turnID: metadata.turn_id },
      { codexMetadata: metadata, timeoutSeconds: NATIVE_TIMEOUT_S }))
    .then(() => {
      const ms = Date.now() - started;
      if (ms > 1000) console.error(`openskydive sky: native turn end took ${ms} ms`);
    }, (e) => console.error(`openskydive sky: native turn end failed: ${String(e?.message ?? e).slice(0, 300)}`));
  pending = pending.then(() => run);
  return run;
}

function hook(rt) {
  if (hooked) return;
  if (typeof rt?.addTurnEndedHandler !== "function") throw new Error("node_repl has no turn-ended hook");
  rt.addTurnEndedHandler({
    timeoutMs: HOOK_MS + 500,
    run: async (event) => {
      const { session_id, turn_id } = event ?? {};
      if (typeof session_id !== "string" || typeof turn_id !== "string") return;
      const key = keyOf(session_id, turn_id);
      const metadata = turns.get(key) ?? { session_id, turn_id };
      turns.delete(key);
      await Promise.race([notify(rt, metadata), new Promise((r) => setTimeout(r, HOOK_MS))]);
    },
  });
  hooked = true;
}

export async function handleRpc(request) {
  const rt = runtime();
  hook(rt);
  await pending;
  const metadata = turnMetadata(rt);
  if (metadata) {
    const key = keyOf(metadata.session_id, metadata.turn_id);
    if (!turns.has(key) && turns.size >= MAX_TURNS) turns.delete(turns.keys().next().value);
    turns.set(key, metadata);
  }
  original ??= import(pathToFileURL(rt.env.OPENSKYDIVE_SKY_SERVICE_PATH).href);
  return (await original).handleRpc(request);
}
