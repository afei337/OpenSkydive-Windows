#!/usr/bin/env node
// Make a results file safe to publish. Results are committed to a public repository, so they must
// not say which apps the person had in front, where the machine keeps its temp files, or what the
// executor logged. What a reader needs to judge a run stays: pass/fail, timings, whether the front
// app changed (and whether to the task's own app), taps, leftovers, CPU.
//   node bench/compare/scrub.js <results.json> ...   (rewrites each file in place)
import { readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";

const TMP = [process.env.TMPDIR, tmpdir()].filter(Boolean).map((p) => p.replace(/\/+$/, ""));
const HOME = homedir();

function path(s) {
  if (typeof s !== "string") return s;
  let out = s;
  for (const t of TMP) out = out.split(t).join("$TMPDIR");
  out = out.replace(/\/private\/var\/folders\/[^/\s"]+\/[^/\s"]+\/T/g, "$TMPDIR").replace(/\/var\/folders\/[^/\s"]+\/[^/\s"]+\/T/g, "$TMPDIR");
  return out.replace(/\$TMPDIR\/+/g, "$TMPDIR/").split(HOME).join("~");
}

// An app other than the task's own is "other": the benchmark only needs to know it was not the target.
const app = (id, target) => (id == null ? id : id === target ? id : "other");

export function scrubRow(r) {
  const out = { ...r, detail: path(r.detail), error: path(r.error), cleanupError: path(r.cleanupError) };
  for (const k of ["detail", "error", "cleanupError"]) if (out[k] === undefined) delete out[k];
  if (r.frontSeen) out.frontSeen = r.frontSeen.map((f) => ({ app: app(f.app, r.app), ms: f.ms }));
  if ("frontBefore" in r) out.frontBefore = app(r.frontBefore, r.app);
  if ("frontAfter" in r) out.frontAfter = app(r.frontAfter, r.app);
  if (r.leftover) out.leftover = r.leftover.map(path);
  return out;
}

export function scrub(res) {
  const host = { ...(res.host ?? {}) };
  if (Array.isArray(host.log)) { host.logLines = host.log.length; delete host.log; }
  return { ...res, host, rows: (res.rows ?? []).map(scrubRow), afterClose: res.afterClose && { ...res.afterClose, leftover: (res.afterClose.leftover ?? []).map(path) } };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const f of process.argv.slice(2)) {
    writeFileSync(f, `${JSON.stringify(scrub(JSON.parse(readFileSync(f, "utf8"))), null, 1)}\n`);
    console.error(`scrubbed ${f}`);
  }
}
