#!/usr/bin/env node
// node bench/compare-video/scenarios/run.js <id|all> setup|check|reset|solve|verify|info
//   setup   prepare the fixture; fails if the readback already passes afterwards (a leftover from
//           an earlier take would otherwise count as a pass at t=0)
//   check   print the readback as JSON ({id, pass, detail}); exit 0 on pass, 1 on fail
//   reset   restore the Mac
//   solve   do the task with the scenario's scripted reference solution (no AI tool)
//   verify  setup -> check must fail -> solve -> check must pass -> reset -> check must fail
//   info    print id, apps and the exact instruction
// Live commands (all but info) drive real apps: run them inside `openskydive queue -- ...`.
import { SCENARIOS, byId } from "./index.js";
import { until } from "./lib.js";

const [, , which, cmd = "check"] = process.argv;
const list = which === "all" ? SCENARIOS : [byId(which)].filter(Boolean);
if (!list.length) {
  console.error(`usage: run.js <${SCENARIOS.map((s) => s.id).join("|")}|all> setup|check|reset|solve|verify|info`);
  process.exit(2);
}

async function check(s) {
  try { return await s.readback(); } catch (e) { return { pass: false, detail: `readback error: ${e.message}` }; }
}

async function setup(s) {
  await s.setup();
  const r = await check(s);
  if (r.pass) throw new Error(`setup left the readback passing (${r.detail}); reset first`);
  return r;
}

async function verify(s) {
  const steps = [];
  const step = (name, r, want) => { steps.push({ step: name, pass: r.pass, detail: r.detail, ok: r.pass === want }); return r.pass === want; };
  const t0 = Date.now();
  let ok = step("after setup", await setup(s), false);
  await s.solve();
  // A UI can take a moment to settle after the last Apple event (Mail drafts, Keynote export).
  const solved = (await until(async () => { const r = await check(s); return r.pass ? r : null; }, 20000, 500)) ?? await check(s);
  ok = step("after solve", solved, true) && ok;
  await s.reset();
  ok = step("after reset", await check(s), false) && ok;
  return { id: s.id, verified: ok, ms: Date.now() - t0, steps };
}

let exit = 0;
for (const s of list) {
  try {
    if (cmd === "info") console.log(JSON.stringify({ id: s.id, apps: s.apps, instruction: s.instruction }));
    else if (cmd === "setup") { await setup(s); console.log(JSON.stringify({ id: s.id, setup: "ok" })); }
    else if (cmd === "reset") { await s.reset(); console.log(JSON.stringify({ id: s.id, reset: "ok" })); }
    else if (cmd === "solve") { await s.solve(); console.log(JSON.stringify({ id: s.id, solve: "ok" })); }
    else if (cmd === "check") { const r = await check(s); console.log(JSON.stringify({ id: s.id, ...r })); if (!r.pass) exit = 1; }
    else if (cmd === "verify") { const r = await verify(s); console.log(JSON.stringify(r)); if (!r.verified) exit = 1; }
    else { console.error(`unknown command ${cmd}`); exit = 2; }
  } catch (e) {
    console.log(JSON.stringify({ id: s.id, [cmd]: "error", error: e.message }));
    exit = 1;
  }
}
process.exit(exit);
