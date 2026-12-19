import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, statSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { Account, CLOUD_PROVIDER, cloudModels, isCloud } from "../src/account/index.js";
import { reasoningLevel } from "../src/agent/reasoning.js";
import { plannerConfig } from "../src/agent/settings.js";
import { Cloud, redact, FALLBACK_PLANS } from "../src/account/cloud.js";
import { accountRoute, accountCallback } from "../src/account/routes.js";
import { fakeAccountServer } from "./fake-account-server.js";

// A failed assertion skips its test's fake.close(): close every fake server at the end, or the
// open server keeps the file running until the runner's timeout.
const fakes = [];
after(() => { for (const f of fakes) f.close(); });

// Only the user may read the token file: mode 0600, or on Windows an ACL with one entry, the user's
// (set asynchronously once the save created the file: wait for it).
async function assertPrivate(store) {
  const file = store.file;
  if (process.platform !== "win32") return assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(await store.restricted, true, "the ACL step succeeded");
  const me = execFileSync("whoami").toString().trim().toLowerCase(); // domain\user
  const aces = execFileSync("icacls", [file]).toString().split(/\r?\n/).filter((l) => /:\(/.test(l));
  assert.equal(aces.length, 1, aces.join("\n"));
  assert.ok(aces[0].toLowerCase().includes(`${me}:(f)`) && !aces[0].includes("(I)"), aces[0]);
}

async function setup({ plan = "pro" } = {}) {
  const fake = await fakeAccountServer({ plan }).start();
  fakes.push(fake);
  const dir = mkdtempSync(join(tmpdir(), "osd-account-"));
  writeFileSync(join(dir, "openskydive.log"), "line one\nauthorization: Bearer abcdefghijklmnopqrstuvwxyz\n");
  const cfg = { account: { api: fake.base, file: join(dir, "account.json") }, providers: [{ name: "local-qwen4", baseUrl: "http://127.0.0.1:8130/v1" }], logDir: dir };
  const playbooks = join(dir, "playbooks");
  const account = new Account({ cfg, port: 18790, deps: { playbookDir: playbooks } });
  const cloud = new Cloud(account, { logDir: dir, version: "test", doctor: async () => ["executor ok"], playbookDir: playbooks });
  return { fake, cfg, account, cloud, dir, playbooks };
}

// The browser leg: follow the website's redirect back to the loopback callback.
async function signIn(account) {
  const { url } = account.login();
  const res = await fetch(url, { redirect: "manual" });
  const back = new URL(res.headers.get("location"));
  assert.equal(back.origin + back.pathname, "http://127.0.0.1:18790/account/callback");
  return account.callback(back.searchParams);
}

test("sign-in exchanges a one-time code with PKCE and adds the hosted model", async () => {
  const { fake, cfg, account } = await setup();
  const { url } = account.login();
  const q = new URL(url).searchParams;
  assert.equal(q.get("code_challenge_method"), "S256");
  assert.equal(q.get("redirect_uri"), "http://127.0.0.1:18790/account/callback");
  const s = await signIn(account);
  assert.equal(s.signed_in, true);
  assert.equal(s.email, "test@example.com");
  assert.equal(s.hosted_model, CLOUD_PROVIDER);
  const p = cfg.providers.find((x) => x.name === CLOUD_PROVIDER);
  assert.equal(p.model, "fake-vision");
  assert.match(p.apiKey, /^osd_/);
  await assertPrivate(account.store);
  assert.equal(account.hostedProvider(), CLOUD_PROVIDER);
  assert.equal(account.setUseHosted(false).use_hosted, false);
  assert.equal(account.hostedProvider(), null);
  fake.close();
});

test("a callback with an unknown or reused state is refused", async () => {
  const { fake, account } = await setup();
  await assert.rejects(account.callback(new URLSearchParams({ state: "nope", code: "x" })), /expired/);
  const { url } = account.login();
  const back = new URL((await fetch(url, { redirect: "manual" })).headers.get("location"));
  await account.callback(back.searchParams);
  await assert.rejects(account.callback(back.searchParams), /expired/);
  fake.close();
});

test("no plan means no hosted model; a refused token signs out; sign-out revokes", async () => {
  const { fake, cfg, account } = await setup({ plan: null });
  await signIn(account);
  assert.equal(cfg.providers.some((x) => x.name === CLOUD_PROVIDER), false);
  fake.state.plan = "max";
  assert.equal((await account.refresh()).hosted_model, CLOUD_PROVIDER);
  const s = await account.logout();
  assert.equal(s.signed_in, false);
  assert.equal(cfg.providers.some((x) => x.name === CLOUD_PROVIDER), false);
  await signIn(account);
  account.store.update({ token: "osd_revoked" });
  assert.equal((await account.refresh()).signed_in, false);
  fake.close();
});

test("log upload sends redacted logs, doctor and system info", async () => {
  const { fake, account, cloud } = await setup();
  await assert.rejects(cloud.uploadLogs(), /Sign in/);
  await signIn(account);
  const preview = await cloud.preview();
  assert.deepEqual(preview.files.map((f) => f.name), ["openskydive.log", "doctor.txt", "system.txt"]);
  const r = await cloud.uploadLogs({ note: "clicks land wrong" });
  assert.equal(r.id, "T-1");
  const sent = fake.state.logs[0].files;
  assert.match(sent[0].text, /Bearer \[redacted\]/);
  assert.equal(sent.at(-1).text, "clicks land wrong");
  assert.equal(redact('"api_key": "sk-abcdefghijklmnopqrstu"'), '"api_key": "[redacted]"');
  fake.close();
});

test("long-term memory: off by default, then 🔴 and ✅ lines once each, in the system prompt", async () => {
  const { fake, account, cloud } = await setup();
  await signIn(account);
  const obs = '* 🔴 (09:12) User: "把结果填到 TextEdit"\n* 🟡 (09:13) Calculator shows 42\n* ✅ (09:14) Filled TextEdit with 42';
  assert.equal(await cloud.pushObservations(obs), 0);
  await cloud.setMemorySync(true);
  assert.equal(await cloud.pushObservations(obs), 2);
  assert.equal(await cloud.pushObservations(obs.replace("09:12", "10:00")), 0);
  assert.deepEqual(fake.state.notes.map((n) => n.text), ['🔴 User: "把结果填到 TextEdit"', "✅ Filled TextEdit with 42"]);
  assert.match(cloud.memoryBlock(), /Long-term memory[\s\S]*TextEdit/);
  await cloud.deleteMemory("m1");
  assert.equal(fake.state.notes.length, 1);
  await cloud.setMemorySync(false);
  assert.equal(cloud.memoryBlock(), "");
  fake.close();
});

test("plans fall back to the built-in list when the server cannot be reached", async () => {
  const { fake, cloud } = await setup();
  assert.equal((await cloud.plans()).live, true);
  fake.close();
  cloud.account.api.base = "http://127.0.0.1:9";
  const r = await cloud.plans();
  assert.equal(r.live, false);
  assert.deepEqual(r.plans, FALLBACK_PLANS);
});

test("routes: web pages are refused, support identity is 401 signed out, callback page", async () => {
  const { fake, account, cloud } = await setup();
  const svc = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/account/callback") return accountCallback(req, res, url, account);
    return accountRoute(req, res, url, { account, cloud });
  });
  await new Promise((r) => svc.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${svc.address().port}`;
  assert.equal((await fetch(`${base}/account`, { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await fetch(`${base}/account/logs`, { method: "POST", body: "note=x" })).status, 415);
  assert.equal((await fetch(`${base}/account/support-identity`)).status, 401);
  const login = await (await fetch(`${base}/account/login`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json();
  const back = new URL((await fetch(login.url, { redirect: "manual" })).headers.get("location"));
  const page = await fetch(`${base}/account/callback${back.search}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /connected/);
  const id = await (await fetch(`${base}/account/support-identity`)).json();
  assert.deepEqual(id, { app_id: "test-app", user_id: "u-test", token: "jwt.test" });
  const co = await (await fetch(`${base}/account/checkout`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"plan":"pro","currency":"CNY"}' })).json();
  assert.match(co.url, /\/pay\/pro$/);
  svc.close();
  fake.close();
});

test("every hosted model becomes a provider; a picked one wins and thinks at low by default", async () => {
  const { fake, cfg, account } = await setup();
  await signIn(account);
  const flare = cfg.providers.find((x) => x.name === `${CLOUD_PROVIDER}-flare`);
  assert.equal(flare.model, "Fake-2.0 Flare");
  assert.equal(flare.convention, "norm1000yx");
  assert.equal(flare.contextTokens, 131072);
  assert.equal(reasoningLevel(flare), "low");
  assert.equal(flare.maxTokens, 2048);
  assert.equal(plannerConfig(flare, { reasoningBy: {} }).agentMaxTokens, 4096);
  assert.equal(reasoningLevel(flare, { reasoningBy: { [flare.name]: "high" } }), "high");
  assert.equal(account.hostedProvider(), CLOUD_PROVIDER);
  assert.equal(account.hostedProvider(flare.name), flare.name);
  assert.equal(account.hostedProvider("local-qwen4"), CLOUD_PROVIDER);
  await account.logout();
  assert.equal(cfg.providers.some((x) => isCloud(x.name)), false);
  assert.deepEqual(cloudModels({ model: "m", convention: "pixels" }), [{ id: "m", convention: "pixels" }]);
  fake.close();
});

test("account skills sync into playbooks/synced without overwriting local files, and clear on sign-out", async () => {
  const { fake, account, cloud, playbooks } = await setup();
  mkdirSync(playbooks, { recursive: true });
  writeFileSync(join(playbooks, "local.md"), "---\ntriggers: local\n---\nKeep me.\n");
  fake.state.skills = [
    { id: "s1", name: "daily", triggers: ["日报", "daily report"], body: "Open Notes and write summary.", enabled: true },
    { id: "s2", name: "paused", triggers: ["paused"], body: "Should not sync.", enabled: false },
  ];
  await signIn(account);
  const r1 = await cloud.pullSkills();
  assert.equal(r1.synced, 1);
  assert.equal(account.status().skills_synced, 1);
  assert.equal(existsSync(join(playbooks, "synced", "daily.md")), true);
  assert.equal(existsSync(join(playbooks, "synced", "paused.md")), false);
  assert.equal(readFileSync(join(playbooks, "local.md"), "utf8"), "---\ntriggers: local\n---\nKeep me.\n");

  // Deleting or disabling removes the stale synced file
  fake.state.skills = [];
  const r2 = await cloud.pullSkills();
  assert.equal(r2.synced, 0);
  assert.equal(account.status().skills_synced, 0);
  assert.equal(existsSync(join(playbooks, "synced", "daily.md")), false);

  // Signing out clears synced/ and keeps local files intact
  fake.state.skills = [{ id: "s1", name: "daily", triggers: ["日报"], body: "Open Notes.", enabled: true }];
  await cloud.pullSkills();
  assert.equal(account.status().skills_synced, 1);
  cloud.clearSkills();
  await account.logout();
  assert.equal(account.status().skills_synced, 0);
  assert.equal(existsSync(join(playbooks, "synced")), false);
  assert.equal(existsSync(join(playbooks, "local.md")), true);
  fake.close();
});
