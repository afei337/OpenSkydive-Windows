import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Reach } from "../src/agent/reach.js";
import { RunManager } from "../src/agent/runs.js";
import { DelegateRun } from "../src/agent/delegate.js";

const local = (port) => ({ name: "local", baseUrl: `http://127.0.0.1:${port}/v1`, model: "m" });

test("a local planner server that is not running is unusable; one that answers is usable", async () => {
  const srv = createServer((req, res) => assert.fail(`the probe sent a request: ${req.url}`)).listen(0, "127.0.0.1");
  await new Promise((ok) => srv.once("listening", ok));
  const reach = new Reach();
  const up = local(srv.address().port);
  const down = local(1);
  assert.equal(reach.usable(down), true, "not probed yet: the built-in planner keeps it");
  assert.equal(await reach.refresh(up), true);
  assert.equal(reach.usable(up), true);
  assert.equal(await reach.refresh(down), false);
  assert.equal(reach.usable(down), false);
  assert.equal(reach.usable({ name: "hosted", baseUrl: "https://api.example.com/v1" }), true);
  srv.close();
});

test("auto mode hands the words to the MCP agent when the local planner is not installed", async () => {
  const provider = local(1);
  const rt = { cfg: { provider, providers: [provider], agent: {}, logDir: mkdtempSync(join(tmpdir(), "osd-")) }, engine: {}, log() {} };
  const runs = new RunManager(rt);
  await runs.reach.refresh(provider);
  assert.equal(runs.channel.delegates({}), true);
  assert.equal(runs.channel.delegates({ decider: "local" }), false, "an explicit built-in planner is kept");
  const sent = [];
  runs.channel.bridges.push({ id: 1, client: "claude-code/test", write: (m) => sent.push(m) });
  const run = runs.start("open Calculator");
  assert.ok(run instanceof DelegateRun);
  await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(sent[0]?.type, "task");
  runs.stop(run.id);
});
