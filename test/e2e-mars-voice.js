// End-to-end check of Mars Voice (docs/account.md, "Mars Voice") against a real account server (macOS):
//   node test/e2e-mars-voice.js <account server origin> <file holding a test device token> [<phrase>]
// Starts a second service from this checkout on a free port, signed in with the given device token in a
// temporary state dir; speaks the phrase with `say` into a 16 kHz Float32 WAV, streams it to
// /voice/stream?model=mars in real time as the apps do, and checks that the account offers Mars Voice, that the
// settled text comes back as final segments ending with is_eof, and that the plan's credits went up. The token is
// never printed; the temporary state dir is removed on exit. It drives no app, but waits its turn in the
// live-test queue like the other e2e scripts.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { connectWebSocket } from "../src/voice/ws.js";
import { liveSetup } from "./live-setup.js";

const [api, tokenFile, phrase = "打开计算器，计算十二加四十四。"] = process.argv.slice(2);
if (!api || !tokenFile) { console.error("usage: node test/e2e-mars-voice.js <origin> <token file> [<phrase>]"); process.exit(2); }
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "osd-mars-voice-e2e-"));
writeFileSync(join(dir, "account.json"), JSON.stringify({ token: readFileSync(tokenFile, "utf8").trim() }), { mode: 0o600 });

/** Float32 samples of a WAV that `say` wrote as LEF32@16000 (the "data" chunk). */
function samples(file) {
  const b = readFileSync(file);
  for (let i = 12; i + 8 <= b.length;) {
    const id = b.toString("ascii", i, i + 4), size = b.readUInt32LE(i + 4);
    if (id === "data") return new Float32Array(b.buffer.slice(b.byteOffset + i + 8, b.byteOffset + i + 8 + size));
    i += 8 + size + (size & 1);
  }
  throw new Error("no data chunk");
}
const wav = join(dir, "take.wav");
execFileSync("say", ["-v", "Tingting", "-o", wav, "--file-format=WAVE", "--data-format=LEF32@16000", phrase]);
const audio = samples(wav);

const port = await new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
await liveSetup("test/e2e-mars-voice.js", []);
const env = { ...process.env, OPENSKYDIVE_ACCOUNT_API: api, OPENSKYDIVE_ACCOUNT_FILE: join(dir, "account.json"), OPENSKYDIVE_LOG_DIR: dir };
delete env.OPENSKYDIVE_TOKEN;
const svc = spawn(process.execPath, [join(root, "bin/openskydive.js"), "serve", "--port", String(port)], { env, stdio: "ignore" });
const done = (code) => { svc.kill(); rmSync(dir, { recursive: true, force: true }); process.exit(code); };
process.on("SIGINT", () => done(130));

const base = `http://127.0.0.1:${port}`;
const account = async () => fetch(`${base}/account/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.json()).catch(() => ({}));
let before = {};
for (let i = 0; i < 60 && !before.user_id; i++) {
  before = await account();
  if (!before.user_id) await new Promise((ok) => setTimeout(ok, 500));
}
let failures = 0;
const check = (label, ok) => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} ${label}`); };
check(`signed in (plan ${before.plan}) and the account offers Mars Voice (voice=${before.voice})`, before.voice === true);
if (!before.voice) done(1);

const ws = await connectWebSocket(`ws://127.0.0.1:${port}/voice/stream?model=mars&locale=zh-CN&phrases=OpenSkydive`);
const got = [];
const closed = new Promise((ok) => ws.on("close", ok));
ws.on("message", (m) => { const r = JSON.parse(m); got.push(r); if (r.is_final || r.error) console.log(`  ${r.error ? "error" : "final"}: ${r.error ?? r.text}`); });
const started = Date.now();
for (let i = 0; i < audio.length; i += 1600) {
  ws.sendBinary(Buffer.from(audio.slice(i, i + 1600).buffer));
  await new Promise((ok) => setTimeout(ok, 100));
}
ws.send("Done");
await Promise.race([closed, new Promise((ok) => setTimeout(ok, 20000))]);
const heard = got.filter((r) => r.is_final).map((r) => r.text).join("");
check(`${(audio.length / 16000).toFixed(1)} s heard in ${((Date.now() - started) / 1000).toFixed(1)} s: "${heard}"`, /计算器/.test(heard) && !got.some((r) => r.error));
// The server sends interim text sparingly (a few seconds into a long take), so a short take may have none.
console.log(`info  ${got.filter((r) => !r.is_final && r.text).length} partials before the end`);
check("the stream ended with is_eof", got.at(-1)?.is_eof === true);

let after = before;
for (let i = 0; i < 10 && after.credits?.used === before.credits?.used; i++) {
  await new Promise((ok) => setTimeout(ok, 1000));
  after = await account();
}
check(`credits used ${before.credits?.used} -> ${after.credits?.used}`, after.credits?.used > before.credits?.used);
console.log(`user ${before.user_id}: ${failures ? `${failures} failed` : "all passed"}`);
done(failures ? 1 : 0);
