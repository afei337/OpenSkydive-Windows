#!/usr/bin/env node
// Waits for new kept takes in results.json, then checks and composes them.
//
//   node bench/compare-video/watch-takes.js [--out <dir>] [--every 60] [--once] [--hold <id,id>]
//
// A kept take is a row with a file and no `discarded`. For every new one: scan-text.js with the
// privacy pattern below (file browsers, file names, email addresses, screenshot names), the hits
// written to <out>/scan-report.json for a person to review. Then every scenario that has a kept
// take for all three tools and got a new one is composed (compose.js). The run exits after one
// round of work (or at once with --once when there is nothing new), so whoever started it can
// review the results before the next round. Seen takes are kept in <out>/.watch-seen.json.
// --hold names scenarios that are scanned but not composed (their takes are being re-made).
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ORDER } from "./drivers/index.js";
import { latest, outDir, readRows } from "./lib/results.js";
import { sleep } from "./lib/sh.js";

export const PRIVACY = String.raw`[^.\s]\.(numbers|pages|key|docx?|xlsx?)\b|(Numbers|Pages|Keynote) [—–-] iCloud|New Folder|Pasted \d|@(?!example\.)[A-Za-z0-9-]+\.[a-z]{2,}`;

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const every = Number(flag("--every") ?? 60) * 1000;
const hold = new Set((flag("--hold") ?? "").split(",").filter(Boolean));
const here = (f) => new URL(f, import.meta.url).pathname;
const node = (script, argv) => new Promise((ok) => execFile(process.execPath, [here(script), ...argv],
  { maxBuffer: 64 << 20, timeout: 3600000 }, (err, out, errOut) => ok({ code: err ? err.code ?? 1 : 0, out, err: errOut })));
const key = (r) => `${r.scenario}|${r.tool}|${r.started_at}`;

async function main() {
  const out = outDir(process.argv);
  const seenFile = join(out, ".watch-seen.json"), reportFile = join(out, "scan-report.json");
  const seen = new Set(existsSync(seenFile) ? JSON.parse(readFileSync(seenFile, "utf8")) : []);
  let fresh = [];
  for (;;) {
    const kept = readRows(out).filter((r) => r.file && !r.discarded && existsSync(r.file));
    fresh = kept.filter((r) => !seen.has(key(r)));
    if (fresh.length || args.includes("--once")) break;
    await sleep(every);
  }
  const report = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, "utf8")) : {};
  for (const r of fresh) {
    const res = await node("scan-text.js", [r.file, PRIVACY]);
    let ranges = null;
    try { ranges = JSON.parse(res.out); } catch { /* reported below */ }
    report[key(r)] = { scenario: r.scenario, tool: r.tool, file: r.file, scanned_at: new Date().toISOString(),
      ranges: ranges?.ranges ?? null, hits: ranges?.hits ?? null, error: ranges ? undefined : (res.err || "scan failed").slice(0, 300) };
    seen.add(key(r));
  }
  writeFileSync(reportFile, JSON.stringify(report, null, 1) + "\n");
  const byScenario = latest(readRows(out));
  const touched = [...new Set(fresh.map((r) => r.scenario))];
  const composed = [];
  for (const id of touched) {
    if (hold.has(id) || !ORDER.every((t) => byScenario[id]?.[t])) continue;
    const res = await node("compose.js", [id, "--out", out]);
    composed.push({ scenario: id, ok: res.code === 0, error: res.code ? res.err.slice(-300) : undefined });
  }
  writeFileSync(seenFile, JSON.stringify([...seen], null, 1) + "\n");
  console.log(JSON.stringify({
    new_takes: fresh.map((r) => ({ scenario: r.scenario, tool: r.tool, pass: r.pass, ms: r.ms, privacy_hits: report[key(r)].ranges })),
    composed,
  }, null, 1));
  return 0;
}

main().then((c) => process.exit(c), (e) => { console.error(e.stack || e.message); process.exit(1); });
