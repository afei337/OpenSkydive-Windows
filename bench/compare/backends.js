// The executors under comparison, imported directly (never through the service on port 18790),
// and a timing wrapper that records every operation a task sends.
import { access } from "node:fs/promises";

const ROOT = new URL("../../src/executor/", import.meta.url);

export const BACKENDS = {
  chatgpt: async (log) => {
    const { OpenSkydiveExecutor } = await import(new URL("openskydive.js", ROOT));
    return new OpenSkydiveExecutor({}, log);
  },
  native: async (log) => {
    const path = new URL("native.js", ROOT);
    try { await access(path); } catch { throw new Error("src/executor/native.js does not exist yet (NAT·接入)"); }
    const { NativeExecutor } = await import(path);
    return new NativeExecutor({}, log);
  },
  // A third-party tool for comparison (bench/compare/agent-desktop.js).
  "agent-desktop": async () => {
    const { AgentDesktopExecutor } = await import("./agent-desktop.js");
    return new AgentDesktopExecutor();
  },
};

const OPS = ["ax", "frame", "hash", "click", "type", "key", "drag", "scroll"];

// Proxy over an executor: each op in OPS is timed into `ops` as { op, ms, error? }.
export function timed(x) {
  const ops = [];
  const fns = {};
  for (const op of OPS) {
    fns[op] = async (...args) => {
      const t0 = performance.now();
      try {
        const r = await x[op](...args);
        ops.push({ op, ms: Math.round(performance.now() - t0) });
        return r;
      } catch (e) {
        ops.push({ op, ms: Math.round(performance.now() - t0), error: String(e.message).slice(0, 200) });
        throw e;
      }
    };
  }
  // The native backend's raw op(name, args) returns the helper's whole reply; a task calls it to
  // see reply fields such as focusTaken and focusMs, which the typed methods drop.
  if (typeof x.op === "function") {
    fns.op = async (name, args, ...rest) => {
      const t0 = performance.now();
      try {
        const r = await x.op(name, args, ...rest);
        ops.push({ op: name, ms: Math.round(performance.now() - t0),
          ...(r?.focusTaken !== undefined && { focusTaken: r.focusTaken, focusMs: r.focusMs }) });
        return r;
      } catch (e) {
        ops.push({ op: name, ms: Math.round(performance.now() - t0), error: String(e.message).slice(0, 200) });
        throw e;
      }
    };
  }
  // Other members pass through bound to the executor, so its own state is never shadowed.
  const wrapped = new Proxy(x, { get: (t, p) => fns[p] ?? (typeof t[p] === "function" ? t[p].bind(t) : t[p]) });
  return { x: wrapped, ops };
}

// Element index of the first AX line that matches re (the executor's own text, as a planner sees it).
export function axIndex(text, re) {
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (m && re.test(m[2])) return Number(m[1]);
  }
  return null;
}
