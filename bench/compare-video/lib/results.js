// results.json under the output directory: one row per take, appended; the newest row of a
// scenario and tool is the one compose.js uses.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// --out <dir>, else $COMPARE_VIDEO_OUT, else ~/Movies/OpenSkydive/compare-video.
export function outDir(argv = process.argv) {
  const i = argv.indexOf("--out");
  const dir = i > 0 ? argv[i + 1] : process.env.COMPARE_VIDEO_OUT || join(homedir(), "Movies", "OpenSkydive", "compare-video");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function readRows(dir) {
  const f = join(dir, "results.json");
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : [];
}

export function appendRow(dir, row) {
  const rows = readRows(dir);
  rows.push(row);
  const f = join(dir, "results.json"), tmp = `${f}.tmp-${process.pid}`;
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(tmp, JSON.stringify(rows, null, 1) + "\n");
  renameSync(tmp, f);
}

// The newest kept take of each scenario and tool: {scenario: {tool: row}}.
export function latest(rows) {
  const out = {};
  for (const r of rows) if (r.file && !r.discarded) (out[r.scenario] ??= {})[r.tool] = r;
  return out;
}
