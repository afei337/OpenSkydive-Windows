#!/usr/bin/env node
// Multi-target grounding benchmark: N targets on one frame, grounded sequentially, in parallel,
// and in one model call. Agreement is measured against the sequential single-target points
// (20/20 hits on Calculator in the 0.1.0 benchmark); a batch point agrees within `tol` pixels.
//   node bench/grounding-multi.js [reps=5] [app=com.apple.calculator]
// Waits its turn in the live-test queue, approves the app and starts it in the background, and
// revokes the approval it added on exit.
import { loadConfig } from "../src/config.js";
import { OpenSkydiveExecutor } from "../src/executor/openskydive.js";
import { Vision } from "../src/vision/index.js";
import { liveSetup } from "../test/live-setup.js";

const reps = Number(process.argv[2] || 5);
const app = process.argv[3] || "com.apple.calculator";
await liveSetup("bench/grounding-multi.js", [app]);
const tol = 24;
const label = (k) => `the round calculator button labelled "${k}"`;
const SETS = [["5", "6", "="], ["1", "2", "3", "+", "4", "="]];

const cfg = loadConfig();
const x = new OpenSkydiveExecutor(cfg.executor);
const vision = new Vision(cfg.provider);
const median = (a) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
const dist = (a, b) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : Infinity);

try {
  const frame = await x.frame(app);
  await vision.locate(frame, label("0")); // warm the model and the image prefix cache
  const rows = [];
  for (const keys of SETS) {
    const descs = keys.map(label);
    const truth = (await vision.locateMany(frame, descs, "sequential")).map((r) => r.point);
    for (const mode of ["sequential", "parallel", "batch"]) {
      const ms = [];
      let agree = 0;
      let total = 0;
      let fallbacks = 0;
      for (let i = 0; i < reps; i++) {
        const t0 = Date.now();
        const r = mode === "batch" ? await vision.locateBatch(frame, descs) : await vision.locateMany(frame, descs, mode);
        ms.push(Date.now() - t0);
        if (!r) { fallbacks++; total += descs.length; continue; }
        r.forEach((p, j) => { total++; if (dist(p.point, truth[j]) <= tol) agree++; });
      }
      rows.push({ targets: keys.length, mode, median_ms: median(ms), min_ms: Math.min(...ms), agree: `${agree}/${total}`, malformed: fallbacks });
    }
  }
  console.log(JSON.stringify({ provider: cfg.provider.name, model: cfg.provider.model, reps, tol_px: tol, rows }, null, 1));
  console.table(rows);
} finally {
  await x.close();
}
