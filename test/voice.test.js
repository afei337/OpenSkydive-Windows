import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { detectModel, runtimeFor } from "../src/voice/catalog.js";
import { download } from "../src/voice/fetch.js";
import { VoiceModels } from "../src/voice/models.js";
import { voiceRoute, voiceUpgrade } from "../src/voice/routes.js";

const FAKE_WORKER = fileURLToPath(new URL("./voice-fake-worker.js", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "osk-voice-"));
const touch = (dir, ...names) => { mkdirSync(dir, { recursive: true }); for (const n of names) writeFileSync(join(dir, n), "x"); return dir; };
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const sha512 = (file) => createHash("sha512").update(readFileSync(file)).digest("base64");

/** Serves files from `dir` on port 0. */
async function files(dir) {
  const s = createServer((req, res) => {
    const p = join(dir, decodeURIComponent(req.url.slice(1)));
    if (!existsSync(p)) return res.writeHead(404).end();
    const data = readFileSync(p);
    res.writeHead(200, { "content-length": data.length }).end(data);
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${s.address().port}`, close: () => { s.closeAllConnections(); s.close(); } };
}

test("model folders are recognised by their files, int8 first", () => {
  const t = touch(join(tmp(), "m", "sub"), "tokens.txt", "encoder-epoch-99.onnx", "encoder-epoch-99.int8.onnx", "decoder.onnx", "joiner.int8.onnx");
  const found = detectModel(join(t, ".."));
  assert.equal(found.kind, "transducer");
  assert.match(found.modelConfig.transducer.encoder, /encoder-epoch-99\.int8\.onnx$/);
  assert.match(found.modelConfig.tokens, /tokens\.txt$/);
  assert.equal(detectModel(touch(tmp(), "tokens.txt", "encoder.onnx", "decoder.onnx")).kind, "paraformer");
  assert.equal(detectModel(touch(tmp(), "tokens.txt", "model.int8.onnx")).kind, "ctc");
  assert.equal(detectModel(touch(tmp(), "encoder.onnx", "decoder.onnx", "joiner.onnx")), null);
  assert.equal(detectModel(join(tmp(), "missing")), null);
});

test("whole-utterance models run offline: Whisper, SenseVoice, Parakeet; a catalog engine wins over names", () => {
  const whisper = detectModel(touch(join(tmp(), "sherpa-onnx-whisper-base"), "base-tokens.txt", "base-encoder.int8.onnx", "base-decoder.int8.onnx"));
  assert.equal(whisper.mode, "offline");
  assert.match(whisper.modelConfig.whisper.encoder, /base-encoder\.int8\.onnx$/);
  const sense = detectModel(touch(join(tmp(), "sherpa-onnx-sense-voice-zh-en"), "tokens.txt", "model.int8.onnx"));
  assert.deepEqual([sense.kind, sense.mode], ["sense-voice", "offline"]);
  const nemo = detectModel(touch(join(tmp(), "sherpa-onnx-nemo-parakeet_tdt"), "tokens.txt", "encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx"));
  assert.equal(nemo.modelConfig.modelType, "nemo_transducer");
  const plain = touch(tmp(), "tokens.txt", "encoder.onnx", "decoder.onnx", "joiner.onnx");
  assert.equal(detectModel(plain).mode, "online");
  assert.equal(detectModel(plain, "nemo-transducer").mode, "offline");
});

test("a runtime exists for Apple silicon, Intel Macs and Windows x64 only", () => {
  assert.deepEqual(runtimeFor("darwin", "arm64").packages.map((p) => p.name), ["sherpa-onnx-node", "sherpa-onnx-darwin-arm64", "silero_vad.onnx"]);
  assert.equal(runtimeFor("win32", "x64").packages[1].name, "sherpa-onnx-win-x64");
  assert.match(runtimeFor("win32", "x64").packages[1].url, /^https:\/\/registry\.npmjs\.org\/sherpa-onnx-win-x64\/-\/sherpa-onnx-win-x64-2\.0\.4\.tgz$/);
  assert.equal(runtimeFor("linux", "riscv64"), null);
});

test("a download with the wrong checksum leaves nothing behind", async () => {
  const src = tmp();
  writeFileSync(join(src, "a.bin"), "hello");
  const srv = await files(src);
  const dest = join(tmp(), "a.bin");
  await assert.rejects(download(`${srv.url}/a.bin`, dest, { sha256: "00" }), /checksum mismatch/);
  assert.equal(existsSync(dest) || existsSync(`${dest}.part`), false);
  let seen = 0;
  await download(`${srv.url}/a.bin`, dest, { sha256: sha256(join(src, "a.bin")), onProgress: (n) => { seen = n; } });
  assert.equal(readFileSync(dest, "utf8"), "hello");
  assert.equal(seen, 5);
  srv.close();
});

/** A served model archive and npm-style runtime packages, with a VoiceModels over them. */
async function fixture(t) {
  const src = tmp();
  touch(join(src, "build", "toy-model"), "tokens.txt", "encoder.int8.onnx", "decoder.onnx", "joiner.int8.onnx");
  execFileSync("tar", ["-cjf", join(src, "toy.tar.bz2"), "-C", join(src, "build"), "toy-model"]);
  for (const name of ["wrapper", "native"]) {
    touch(join(src, "pkg", name, "package"), "package.json");
    execFileSync("tar", ["-czf", join(src, `${name}.tgz`), "-C", join(src, "pkg", name), "package"]);
  }
  const srv = await files(src);
  const pkg = (name) => ({ name: `sherpa-${name}`, url: `${srv.url}/${name}.tgz`, size: 10, sha512: sha512(join(src, `${name}.tgz`)) });
  const runtime = { id: "rt-test", packages: [pkg("wrapper"), pkg("native")], size: 20 };
  const catalog = [{ id: "toy", name: "Toy", url: `${srv.url}/toy.tar.bz2`, size: 100, sha256: sha256(join(src, "toy.tar.bz2")) }];
  const voice = new VoiceModels({ dir: tmp(), runtime, catalog, worker: FAKE_WORKER });
  // Closed even when an assertion fails: an open server kept the file alive until its 120 s timeout.
  t.after(() => { voice.stop(); srv.close(); });
  return { voice, srv };
}

async function until(fn, ms = 10_000, what = () => "") {
  const end = Date.now() + ms;
  while (!fn()) { if (Date.now() > end) throw new Error(`timed out ${what()}`); await new Promise((r) => setTimeout(r, 20)); }
}

test("install downloads the runtime and the model; remove deletes the model", async (t) => {
  const { voice } = await fixture(t);
  assert.deepEqual(voice.list().models.map((m) => [m.id, m.installed]), [["toy", false]]);
  voice.install("toy");
  assert.equal(voice.list().models[0].state, "downloading");
  await until(() => voice.list().models[0].installed);
  assert.equal(voice.list().runtime.installed, true);
  voice.remove("toy");
  assert.equal(voice.list().models[0].installed, false);
});

test("models are added by folder or by link; a folder without a model is refused", async (t) => {
  const { voice } = await fixture(t);
  assert.throws(() => voice.add({ name: "Empty", path: tmp() }), /no sherpa-onnx model/);
  assert.throws(() => voice.add({ name: "Bad", url: "ftp://x" }), /download link/);
  const folder = touch(tmp(), "tokens.txt", "model.onnx");
  const id = voice.add({ name: "Mine", path: folder });
  const mine = () => voice.list().models.find((m) => m.id === id);
  // Not runtime.installed: that turns true when the last package is unpacked, before the job ends.
  await until(() => mine().installed, 10_000, () => JSON.stringify(mine()));
  assert.equal(voice.list().runtime.installed, true);
  voice.remove(id);
  assert.equal(existsSync(folder), true, "a folder model stays on disk");
  assert.equal(voice.list().models.some((m) => m.id === id), false);
});

test("the stream route sends audio to the worker and its results back", async (t) => {
  const { voice } = await fixture(t);
  voice.install("toy");
  await until(() => voice.list().models[0].installed);
  const http = createServer((req, res) => voiceRoute(req, res, new URL(req.url, "http://x"), voice));
  http.on("upgrade", (req, socket) => voiceUpgrade(req, socket, new URL(req.url, "http://x"), voice));
  await new Promise((r) => http.listen(0, "127.0.0.1", r));
  const base = `127.0.0.1:${http.address().port}`;
  const listed = await (await fetch(`http://${base}/voice/models`)).json();
  assert.equal(listed.models[0].installed, true);
  const results = await new Promise((resolve, reject) => {
    const got = [];
    const ws = new WebSocket(`ws://${base}/voice/stream?model=toy`);
    ws.onopen = () => { ws.send(new Float32Array(1600).buffer); ws.send(new Float32Array(400).buffer); ws.send("Done"); };
    ws.onmessage = (e) => got.push(JSON.parse(e.data));
    ws.onclose = () => resolve(got);
    ws.onerror = reject;
  });
  assert.deepEqual(results.at(-1), { text: "heard 2000", segment: 0, is_final: true, is_eof: true });
  const refused = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://${base}/voice/stream?model=nope`);
    ws.onmessage = (e) => resolve(JSON.parse(e.data));
  });
  assert.match(refused.error, /unknown voice model/);
  http.closeAllConnections();
  http.close();
});
