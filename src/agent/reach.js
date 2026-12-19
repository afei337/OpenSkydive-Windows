// Is the built-in planner's local model server running? A user without one (no oMLX, no Ollama,
// nothing on 127.0.0.1) still uses the command bar: in "auto" mode its words then go to the MCP
// agent (channel.js delegates) instead of failing with "fetch failed" (founder 2026-12-17: no
// model install is required; the agent's MCP decides). Hosted and streaming planners are not
// probed here: they are reachable as far as this check knows.
import { connect } from "node:net";
import { isLocal } from "../status.js";

const PROBE_MS = 1500;
const FRESH_MS = 20000;

// Up when the server's port accepts a TCP connection. No HTTP request is sent, so a probe never
// costs the model server a request (or a scripted reply of a test's fake one).
export function listening(baseUrl, ms = PROBE_MS) {
  let u;
  try { u = new URL(baseUrl); } catch { return Promise.resolve(false); }
  const port = Number(u.port) || (u.protocol === "https:" ? 443 : 80);
  return new Promise((ok) => {
    const s = connect({ host: u.hostname.replace(/^\[|\]$/g, ""), port });
    const done = (up) => { s.destroy(); ok(up); };
    s.setTimeout(ms, () => done(false));
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });
}

export class Reach {
  constructor(probe = listening) {
    this.probe = probe;
    this.seen = new Map(); // baseUrl -> { up, at, probing }
  }

  // true: answered lately; false: refused or timed out; undefined: never probed yet.
  known(p) { return this.seen.get(p.baseUrl)?.up; }

  // Whether the planner can be used now: false once a probe or a run found its server not answering.
  // RunManager probes at service start, long before the first words; the probe started here keeps
  // the answer fresh for the next run.
  usable(p) {
    if (!p || !isLocal(p)) return true;
    this.refresh(p);
    return this.known(p) !== false;
  }

  // Probe in the background when the last answer is older than FRESH_MS.
  refresh(p) {
    if (!p || !isLocal(p)) return Promise.resolve(true);
    const s = this.seen.get(p.baseUrl);
    if (s?.probing) return s.probing;
    if (s && Date.now() - s.at < FRESH_MS) return Promise.resolve(s.up);
    const probing = this.probe(p.baseUrl).then((up) => { this.seen.set(p.baseUrl, { up, at: Date.now() }); return up; });
    this.seen.set(p.baseUrl, { ...(s ?? { up: undefined, at: 0 }), probing });
    return probing;
  }

  // Record what is known without a probe (a run that failed to connect, a test's fake server).
  mark(p, up) { if (p) this.seen.set(p.baseUrl, { up, at: Date.now() }); }
}
