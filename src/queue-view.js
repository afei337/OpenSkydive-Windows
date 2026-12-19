// `openskydive queue` (no command) prints, after the live-test queue, the work of real agents: who
// holds the host-wide desk for a foreground action (desk.js) and what the service's lanes run and
// hold back (lanes.js, through /health).
import { deskStatus } from "./desk.js";

const ago = (iso) => `${Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))} s`;

export function deskLines(status = deskStatus()) {
  const { holder, waiting } = status;
  if (!holder && !waiting.length) return ["desk: free (no foreground action)"];
  return [
    ...(holder ? [`desk: held ${ago(holder.at)} by pid ${holder.pid}  ${holder.label}`] : []),
    ...waiting.map((t, i) => `desk: waiting ${i + 1}  pid ${t.pid}  ${ago(t.at)}  ${t.label}`),
  ];
}

export function laneLines(lanes) {
  if (!lanes) return ["service lanes: not reported (an older service?)"];
  if (!lanes.running.length && !lanes.waiting.length) return ["service lanes: idle"];
  return [
    ...lanes.running.map((r) => `service: running  ${ago(r.since)}  [${r.lane}]  ${r.label ?? ""}`),
    ...lanes.waiting.map((r, i) => `service: waiting ${i + 1}  ${ago(r.since)}  [${r.lane}]  ${r.label ?? ""}`),
  ];
}

export async function printWork(port, { out = console.log, fetchImpl = fetch } = {}) {
  for (const l of deskLines()) out(l);
  try {
    const h = await (await fetchImpl(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) })).json();
    for (const l of laneLines(h.lanes)) out(l);
  } catch {
    out(`service: not answering on ${port}`);
  }
}
