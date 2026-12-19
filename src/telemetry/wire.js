// Service wiring of the local run traces and the install-path events (docs/run-traces.md,
// docs/usage-log.md): built once in serve(), each failure logged, never thrown.
import { join } from "node:path";
import { TraceLog } from "./traces.js";
import { Lifecycle } from "./lifecycle.js";
import { AgentRun } from "../agent/loop.js";

// The traces of this service, or null when turned off ("traces": false). lookup(id): the run object.
export function startTraces(rt, { version, lookup }) {
  if (!rt.cfg.traces) return null;
  const model = (name) => rt.cfg.providers?.find((p) => p.name === name)?.model ?? null;
  const traces = new TraceLog({
    dir: rt.cfg.traces, log: rt.log,
    info: { app_version: String(version), executor: rt.cfg.executor?.backend ?? "native" },
    lookup: (id) => {
      const run = lookup(id);
      if (!run) return null;
      const kind = run instanceof AgentRun ? "agent" : "delegated";
      return { instruction: run.instruction ?? null, provider: run.provider ?? null, model: model(run.provider), thread_id: run.threadId ?? null, kind, result: run.result };
    },
  });
  traces.prune();
  return traces;
}

export function startLifecycle(rt, { version, check }) {
  const lc = new Lifecycle({ usage: rt.usage, file: join(rt.cfg.logDir, "install.json"), version: String(version), check, log: rt.log });
  try { lc.start(); } catch (e) { rt.log(`lifecycle: not started: ${e.message}`); }
  return lc;
}
