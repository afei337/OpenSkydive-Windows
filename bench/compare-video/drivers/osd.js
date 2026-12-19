// OpenSkydive: the instruction goes to the built-in agent as a new thread through POST /agent, the
// call the command bar makes; t0 is the moment that request is sent. The bar stays closed: a run
// started over HTTP does not show in it, and its agent pill names the attached MCP agent, which
// would mislabel the run. The recording shows OpenSkydive's cursor, labelled with the planner.
import { OSD, closeOsdBar } from "./common.js";

const BASE = process.env.OPENSKYDIVE_URL || "http://127.0.0.1:18790";

async function api(path, body) {
  const res = await fetch(BASE + path, body === undefined ? {} : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`OpenSkydive ${path}: ${res.status} ${j.error ?? ""}`);
  return j;
}

export default {
  id: "osd",
  name: "OpenSkydive",
  keep: [OSD],

  async info() {
    const health = await api("/health");
    const d = await api("/agent/decider");
    const p = d.providers?.find((x) => x.name === d.provider);
    return { version: health.version, model: p ? `${p.model}${p.level ? ` (${p.level})` : ""}` : d.provider, provider: d.provider };
  },

  async arm() {},

  async start(instruction, { submit = true } = {}) {
    if (!submit) return null;
    // provider names the built-in planner: without it a run is handed to an attached MCP agent
    // (src/agent/channel.js delegates()), which is another agent, not OpenSkydive's own planner.
    const provider = (await api("/agent/decider")).provider;
    const t0 = Date.now();
    this.runId = (await api("/agent", { instruction, thread: "new", provider })).run_id;
    return t0;
  },

  // "done" once the run has a result, with its text; "running" before.
  async status() {
    const { runs } = await api("/agent/runs", {});
    const r = runs.find((x) => x.run_id === this.runId);
    return r?.result ? { state: "done", text: r.result.text ?? "" } : { state: "running" };
  },

  async stop() {
    if (this.runId) await api("/agent/stop", { run_id: this.runId }).catch(() => null);
  },

  async disarm() {
    await closeOsdBar();
  },
};
