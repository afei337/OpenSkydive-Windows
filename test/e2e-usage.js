// End-to-end check of the usage log (docs/usage-log.md) against a real account server (macOS):
//   node test/e2e-usage.js <account server origin> <file holding a test device token>
// Waits its turn in the live-test queue, starts a second service from this checkout on a free port,
// signed in with the given device token in a temporary state dir, runs one act that works and one
// that fails with a marker in its typed text and target, checks the marker never reaches the queue
// file, waits for the queue to drain, and prints the user id and record ids to look up on the server.
// The token is never printed; the temporary state dir is removed on exit.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { liveSetup } from "./live-setup.js";

const [api, tokenFile] = process.argv.slice(2);
if (!api || !tokenFile) { console.error("usage: node test/e2e-usage.js <origin> <token file>"); process.exit(2); }
const app = "com.apple.calculator";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "osd-usage-e2e-"));
const queue = join(dir, "usage-queue.jsonl");
const marker = `E2E-SECRET-${randomBytes(4).toString("hex")}`;
writeFileSync(join(dir, "account.json"), JSON.stringify({ token: readFileSync(tokenFile, "utf8").trim() }), { mode: 0o600 });

const port = await new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
await liveSetup("test/e2e-usage.js", [app]);
const env = { ...process.env, OPENSKYDIVE_ACCOUNT_API: api, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json"), OPENSKYDIVE_LOG_DIR: dir, OPENSKYDIVE_USAGE_FLUSH_MS: "20000" };
delete env.OPENSKYDIVE_TOKEN;
const svc = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { env, stdio: "ignore" });
const done = (code) => { svc.kill(); rmSync(dir, { recursive: true, force: true }); process.exit(code); };
process.on("SIGINT", () => done(130));

const base = `http://127.0.0.1:${port}`;
let account = {};
for (let i = 0; i < 60; i++) {
  account = await fetch(`${base}/account`).then((r) => r.json()).catch(() => ({}));
  if (account.user_id) break;
  await new Promise((ok) => setTimeout(ok, 500));
}
if (!account.user_id) { console.log("FAIL service did not sign in with the token"); done(1); }
console.log(`signed in: user ${account.user_id}, usage_log=${account.usage_log}`);

const client = new Client({ name: "openskydive-e2e-usage", version: "0" }, { capabilities: {} });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
const act = async (args) => JSON.parse((await client.callTool({ name: "act", arguments: { app, ...args } }, undefined, { timeout: 180000 })).content[0].text);
let failures = 0;
const check = (label, ok) => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} ${label}`); };

const good = await act({ steps: [{ key: "Escape" }, { type: "12+30=" }], until: { ax_contains: "42" } });
check(`act 12+30=42 ok=${good.ok}`, good.ok === true);
const bad = await act({ steps: [{ key: "Escape" }, { type: marker }], until: { ax_contains: `${marker}-absent` }, timeout_ms: 1500 });
check(`act waiting for text that never shows fails (ok=${bad.ok})`, bad.ok === false);
await client.close();

const raw = existsSync(queue) ? readFileSync(queue, "utf8") : "";
check("the marker is not in the queue file", !raw.includes(marker) && !raw.toLowerCase().includes(marker.toLowerCase()));
const records = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l));
for (const r of records) console.log(`  queued ${r.id} ${r.kind} ${r.tool} ${r.app} ok=${r.ok} ${r.error_code ?? ""} [${r.primitives?.join(",")}]`);
check(`two act records queued (${records.length})`, records.filter((r) => r.tool === "act").length >= 2);

for (let i = 0; i < 60 && existsSync(queue) && readFileSync(queue, "utf8").trim(); i++) await new Promise((ok) => setTimeout(ok, 1000));
check("the queue drained to the server", !existsSync(queue) || !readFileSync(queue, "utf8").trim());
console.log(`look up: user_id=${account.user_id} ids=${records.map((r) => r.id).join(",")} marker=${marker}`);
done(failures ? 1 : 0);
