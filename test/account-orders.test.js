import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account, CLOUD_PROVIDER } from "../src/account/index.js";
import { Cloud } from "../src/account/cloud.js";
import { fakeAccountServer } from "./fake-account-server.js";

async function setup(t) {
  const fake = await fakeAccountServer({ plan: null }).start();
  const made = [];
  // Closed even when an assertion fails: an open server kept the file alive until its 120 s timeout.
  t.after(() => { for (const a of made) a.orders.stop(); fake.closeAllConnections(); fake.close(); });
  const dir = mkdtempSync(join(tmpdir(), "osd-orders-"));
  const cfg = { account: { api: fake.base, file: join(dir, "account.json") }, providers: [], logDir: dir };
  const make = () => made[made.push(new Account({ cfg, port: 18790, deps: { playbookDir: join(dir, "playbooks"), orders: { fastMs: 5, slowMs: 5 } } })) - 1];
  const account = make();
  const { url } = account.login();
  const back = new URL((await fetch(url, { redirect: "manual" })).headers.get("location"));
  await account.callback(back.searchParams);
  return { fake, cfg, account, make, cloud: new Cloud(account, { logDir: dir, version: "test" }) };
}

const until = async (check, ms = 2000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 5))) if (check()) return;
  assert.fail("timed out");
};

test("after checkout the service watches the order and switches the plan on once it is paid", async (t) => {
  const { fake, cfg, account, cloud } = await setup(t);
  assert.equal(account.status().hosted_model, null);
  const co = await cloud.checkout("pro", "USD");
  assert.equal(co.order_no, "OSD1");
  assert.deepEqual(account.status().pending_order, { order_no: "OSD1", plan: "pro" });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(account.status().plan, null, "still pending: nothing changes");
  fake.state.orders.get("OSD1").status = "paid";
  await until(() => account.status().plan === "pro");
  const s = account.status();
  assert.equal(s.hosted_model, CLOUD_PROVIDER, "the hosted models are providers without a Refresh");
  assert.ok(cfg.providers.some((p) => p.name === CLOUD_PROVIDER));
  assert.equal(s.pending_order, null);
  assert.deepEqual(s.paid_order, { order_no: "OSD1", plan: "pro" });
});

test("an expired or unknown order stops the watch; a restart resumes a pending one", async (t) => {
  const { fake, account, cloud, make } = await setup(t);
  await cloud.checkout("starter");
  fake.state.orders.get("OSD1").status = "expired";
  await until(() => account.status().pending_order === null);
  assert.equal(account.status().plan, null);

  await cloud.checkout("max");
  account.orders.stop(); // the service stops before the payment lands
  fake.state.orders.get("OSD2").status = "paid";
  const restarted = make();
  restarted.orders.resume();
  await until(() => restarted.status().plan === "max");
  restarted.orders.stop();

  restarted.orders.watch("OSDgone", "pro");
  await until(() => restarted.status().pending_order === null);
});
