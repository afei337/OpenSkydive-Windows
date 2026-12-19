#!/usr/bin/env node
// Which coordinate convention does a provider's model write? Grounds the same Calculator buttons with
// a reference provider (truth; local-qwen4 hits 20/20 in the 0.1.0 benchmark) and with the provider
// under test read as each convention of src/vision/grounding.js; the convention whose points land within `tol` pixels
// of the truth is the one to put in its config (docs/models.md).
//   node bench/grounding-conventions.js <provider> [reference=local-qwen4] [reps=2]
// The providers come from the config file; the hosted openskydive-cloud provider is taken from a
// signed-in account (OPENSKYDIVE_ACCOUNT_API, OPENSKYDIVE_ACCOUNT_FILE). Waits its turn in the live queue.
import { loadConfig } from "../src/config.js";
import { Account } from "../src/account/index.js";
import { OpenSkydiveExecutor } from "../src/executor/openskydive.js";
import { Vision } from "../src/vision/index.js";
import { liveSetup } from "../test/live-setup.js";

const [name, refName = "local-qwen4", repsArg = "2"] = process.argv.slice(2);
if (!name) { console.error("usage: node bench/grounding-conventions.js <provider> [reference] [reps]"); process.exit(2); }
const app = "com.apple.calculator";
const KEYS = ["7", "5", "0", "+", "=", "AC"];
const tol = 24;
const label = (k) => `the round calculator button labelled "${k}"`;

await liveSetup("bench/grounding-conventions.js", [app]);
const cfg = loadConfig();
new Account({ cfg }); // adds openskydive-cloud when the account has an active plan
const find = (n) => cfg.providers.find((p) => p.name === n) ?? (() => { throw new Error(`no provider "${n}"`); })();
const x = new OpenSkydiveExecutor(cfg.executor);
const dist = (a, b) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : Infinity);

try {
  const frame = await x.frame(app);
  const ref = new Vision(find(refName));
  const truth = [];
  for (const k of KEYS) truth.push((await ref.locate(frame, label(k)))?.point ?? null);
  const rows = [];
  for (const convention of ["norm1000", "norm1000yx", "norm1", "pixels"]) {
    const v = new Vision({ ...find(name), convention });
    let hits = 0, total = 0, errors = 0;
    const ms = [];
    for (let r = 0; r < Number(repsArg); r++) for (const [i, k] of KEYS.entries()) {
      total++;
      const t0 = Date.now();
      try { if (dist((await v.locate(frame, label(k)))?.point, truth[i]) <= tol) hits++; } catch { errors++; }
      ms.push(Date.now() - t0);
    }
    ms.sort((a, b) => a - b);
    rows.push({ convention, hits: `${hits}/${total}`, errors, median_ms: ms[Math.floor(ms.length / 2)] });
  }
  console.log(JSON.stringify({ provider: name, model: find(name).model, reference: refName, tol_px: tol, frame: frame.size ?? null, rows }, null, 1));
  console.table(rows);
} finally {
  await x.close();
}
