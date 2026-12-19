#!/usr/bin/env node
// The public benchmark in one command: run the background-desktop suite through every tool, then
// rebuild the scoreboard (bench/results/scoreboard.json, docs/benchmarks.md) and the README charts.
// Our own refreshes, the watchdog's and anyone reproducing our numbers run exactly this.
//   npm run bench                        (all three tools, 5 reps)
//   npm run bench -- --backend native    (only the tools you have installed)
//   npm run bench -- --reps 10 --results /tmp/my-run   (keep your run apart from ours)
//   npm run bench -- --render-only       (rebuild scoreboard and charts from existing results)
// The run waits its turn in the host-wide live-test queue and restores every app it touches; see
// docs/benchmarks.md for what it needs and what it measures.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

export const SUITE = ["calculator-keys", "calculator-ax-clicks", "textedit-unicode", "settings-read-pane",
  "preview-zoom", "stocks-catalyst-click", "finder-scroll-list"];
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = new URL("../", import.meta.url).pathname;
const results = resolve(arg("results", `${ROOT}bench/compare/results/tools`));
const ours = results === resolve(`${ROOT}bench/compare/results/tools`);

function step(args) {
  console.error(`$ node ${args.join(" ")}`);
  const r = spawnSync(process.execPath, args, { cwd: ROOT, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

if (!process.argv.includes("--render-only")) {
  step(["bench/compare/run.js", "--backend", arg("backend", "native,chatgpt,agent-desktop"), "--task", SUITE.join(","),
    "--reps", arg("reps", "5"), "--results", results, "--fresh"]);
}
step(["bench/scoreboard.js", "--results", results, ...(ours ? [] : ["--json", `${results}/scoreboard.json`, "--md", `${results}/none.md`])]);
if (ours) { step(["docs/charts/build.js"]); step(["bench/site.js"]); }
else console.error(`your scoreboard: ${results}/scoreboard.json (compare with bench/results/scoreboard.json)`);
