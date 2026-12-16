// Shared start of every live test (one that drives real apps): wait for the host-wide live queue
// (src/live-queue.js), then approve the apps it drives and start them in the background. Apps
// this run approved are revoked when it exits, before its queue ticket goes, so one tab's
// cleanup never pulls an approval from under the next tab's run.
import { execFileSync } from "node:child_process";
import { approve, listApproved, revoke } from "../src/executor/approvals.js";
import { enterLiveQueue } from "../src/live-queue.js";

export async function liveSetup(label, apps = []) {
  await enterLiveQueue(label);
  const before = new Set(listApproved());
  const added = apps.filter((id) => !before.has(id) && approve(id));
  const cleanup = () => { for (const id of added.splice(0)) try { revoke(id); } catch { /* best effort */ } };
  // Prepended, so these run before the queue's own exit and signal handlers release the ticket;
  // once, so the signal the queue re-raises finds no listener and ends the process.
  process.prependListener("exit", cleanup);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.prependOnceListener(sig, cleanup);
  for (const id of apps) execFileSync("open", ["-g", "-b", id]);
  return { added };
}
