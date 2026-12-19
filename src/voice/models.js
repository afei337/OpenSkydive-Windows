// Local voice models on this computer: which are known (the built-in catalog plus the ones the user
// added, by download link or by a folder on disk), which are installed, the downloads in progress, and
// the voice worker that runs the one in use. Everything lives in <state dir>/voice:
//   runtime/<id>/node_modules/…   the sherpa-onnx addon (downloaded with the first model)
//   models/<id>/…                 a downloaded model, unpacked
//   custom.json                   the models the user added
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MODELS, runtimeFor, detectModel } from "./catalog.js";
import { downloadFrom, extract } from "./fetch.js";

const WORKER = fileURLToPath(new URL("./worker.js", import.meta.url));

export class VoiceModels {
  constructor({ dir, runtime = runtimeFor(), catalog = MODELS, log = () => {}, worker = WORKER, idleMs = 10 * 60_000 }) {
    Object.assign(this, { dir, runtime, catalog, log, workerPath: worker, idleMs });
    this.jobs = new Map();
    this.worker = null;
  }

  custom() {
    try { return JSON.parse(readFileSync(join(this.dir, "custom.json"), "utf8")); } catch { return []; }
  }

  saveCustom(list) {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, "custom.json"), JSON.stringify(list, null, 2));
  }

  entries() { return [...this.catalog.map((m) => ({ ...m, builtin: true })), ...this.custom()]; }
  entry(id) { return this.entries().find((e) => e.id === id) ?? null; }
  modelDir(e) { return e.path ?? join(this.dir, "models", e.id); }
  runtimeDir() { return join(this.dir, "runtime", this.runtime?.id ?? "none"); }

  runtimeInstalled() {
    return !!this.runtime && this.runtime.packages.every((p) => this.hasPart(p));
  }

  /** A runtime part on disk: an npm package, or a raw file (the VAD model) beside node_modules. */
  hasPart(p) {
    return existsSync(p.raw ? join(this.runtimeDir(), p.name) : join(this.runtimeDir(), "node_modules", p.name, "package.json"));
  }

  /** What Settings shows: the runtime, then every model with its state. */
  list() {
    return {
      runtime: { supported: !!this.runtime, installed: this.runtimeInstalled(), size: this.runtime?.size ?? 0 },
      active: this.worker?.id ?? null,
      models: this.entries().map((e) => {
        const job = this.jobs.get(e.id);
        return { id: e.id, name: e.name, detail: e.detail ?? "", languages: e.languages ?? [], size: e.size ?? 0,
          builtin: !!e.builtin, recommended: !!e.recommended, badge: e.badge ?? null, accuracy: e.accuracy ?? 0, speed: e.speed ?? 0, punctuation: !!e.punctuation, brand: e.brand ?? null, url: e.url ?? null, path: e.path ?? null, installed: !job && !!detectModel(this.modelDir(e), e.engine), streaming: e.engine ? e.engine === "online" : detectModel(this.modelDir(e))?.mode !== "offline",
          state: job?.state ?? "idle", progress: job?.progress ?? 0, error: job?.error ?? e.error ?? null };
      }),
    };
  }

  /** Starts downloading a model (and the runtime, the first time). Returns at once; list() shows progress. */
  install(id) {
    const e = this.entry(id);
    if (!e) throw new Error(`unknown voice model: ${id}`);
    if (!this.runtime) throw new Error("local voice models are not supported on this platform");
    if (this.jobs.get(id)?.state === "downloading") return;
    const job = { state: "downloading", progress: 0, error: null, abort: new AbortController() };
    this.jobs.set(id, job);
    this.run(e, job).then(
      () => { this.jobs.delete(id); this.log(`voice: installed ${id}`); },
      (err) => {
        job.state = job.abort.signal.aborted ? "idle" : "failed";
        job.error = job.abort.signal.aborted ? null : err.message;
        if (job.abort.signal.aborted) this.jobs.delete(id);
        this.log(`voice: ${id} not installed: ${err.message}`);
      });
  }

  async run(e, job) {
    const missing = this.runtime.packages.filter((p) => !this.hasPart(p)).map((p) => ({ ...p, runtime: true }));
    const model = e.url ? [{ name: e.id, url: e.url, size: e.size, sha256: e.sha256 }] : [];
    const total = [...missing, ...model].reduce((n, p) => n + (p.size || 0), 0) || 1;
    let done = 0;
    const progress = (got) => { job.progress = Math.min(0.99, (done + got) / total); };
    if (missing.length) {
      // Several downloads started together share one runtime download (the same files on disk).
      this.runtimeJob ??= (async () => { for (const p of missing) await this.fetchPart(p, e, job.abort.signal, progress); })()
        .finally(() => { this.runtimeJob = null; });
      await this.runtimeJob;
      done += missing.reduce((n, p) => n + (p.size || 0), 0);
    }
    for (const p of model) await this.fetchPart(p, e, job.abort.signal, progress);
    if (!detectModel(this.modelDir(e), e.engine)) throw new Error(`no model files in ${this.modelDir(e)}`);
  }

  /** Downloads one part: a raw runtime file, an npm package (unpacked into node_modules) or the model. */
  async fetchPart(p, e, signal, progress) {
    const file = p.raw ? join(this.runtimeDir(), p.name) : join(this.dir, "downloads", `${p.name}.archive`);
    // The origin first, then its mirrors (npmmirror for the npm runtime), each checked against the same pin.
    const urls = [p.url, ...(p.mirrors ?? [])];
    // GitHub release assets can be unreachable or 1-7 KB/s in mainland China: a mirror is the last source.
    if (/^https:\/\/github\.com\//.test(p.url)) {
      const mirror = (process.env.OPENSKYDIVE_GH_MIRROR ?? "https://gh-proxy.org/").replace(/\/?$/, "/");
      if (mirror) urls.push(mirror + p.url);
    }
    await downloadFrom(urls, file, { sha256: p.sha256, sha512: p.sha512, signal, onProgress: progress });
    if (p.raw) return;
    const dest = p.runtime ? join(this.runtimeDir(), "node_modules", p.name) : join(this.dir, "models", `${e.id}.unpacking`);
    rmSync(dest, { recursive: true, force: true });
    await extract(file, dest, p.runtime ? 1 : 0);
    rmSync(file, { force: true });
    if (p.runtime) return;
    if (!detectModel(dest, e.engine)) { rmSync(dest, { recursive: true, force: true }); throw new Error("the archive holds no sherpa-onnx model (tokens.txt with transducer, paraformer, CTC, Whisper or SenseVoice .onnx files)"); }
    rmSync(this.modelDir(e), { recursive: true, force: true });
    renameSync(dest, this.modelDir(e));
  }

  cancel(id) { this.jobs.get(id)?.abort.abort(); }

  /** Adds a model by download link (an archive of a sherpa-onnx streaming model) or by a folder holding one. */
  add({ name, url, sha256, path }) {
    const label = String(name || "").trim() || (path ? path.split(/[\\/]/).filter(Boolean).pop() : "Custom model");
    if (path) {
      if (!detectModel(path)) throw new Error(`no sherpa-onnx model in ${path}`);
    } else if (!/^https?:\/\//.test(url || "")) {
      throw new Error("give a download link (https://…) or a folder");
    }
    const id = `custom-${Date.now().toString(36)}`;
    const e = { id, name: label, detail: path ? path : url, ...(path ? { path } : { url, ...(sha256 ? { sha256 } : {}) }) };
    this.saveCustom([...this.custom(), e]);
    if (url && this.runtime) this.install(id);
    else if (path && this.runtime && !this.runtimeInstalled()) this.installRuntime(id);
    return id;
  }

  /** A folder model still needs the runtime: download only that. */
  installRuntime(id) {
    const job = { state: "downloading", progress: 0, error: null, abort: new AbortController() };
    this.jobs.set(id, job);
    this.run({ id, path: this.modelDir(this.entry(id)) }, job).then(() => this.jobs.delete(id),
      (err) => { job.state = "failed"; job.error = err.message; });
  }

  /** Deletes a downloaded model (a folder model stays on disk) and forgets an added one. */
  remove(id) {
    const e = this.entry(id);
    if (!e) return;
    this.cancel(id);
    this.jobs.delete(id);
    if (this.worker?.id === id) this.stop();
    if (!e.path) rmSync(join(this.dir, "models", id), { recursive: true, force: true });
    if (!e.builtin) this.saveCustom(this.custom().filter((c) => c.id !== id));
  }

  /** The worker running model `id`, started (or switched) on demand. */
  async ready(id) {
    const e = this.entry(id);
    if (!e) throw new Error(`unknown voice model: ${id}`);
    const found = detectModel(this.modelDir(e), e.engine);
    if (!found || !this.runtimeInstalled()) throw new Error(`voice model ${e.name} is not installed`);
    if (this.worker?.id === id) { this.touch(); return this.worker; }
    this.stop();
    const child = fork(this.workerPath, [], { serialization: "advanced", stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true });
    const w = { id, child, sessions: new Map(), ready: null };
    this.worker = w;
    child.stderr.on("data", (d) => this.log(`voice worker: ${String(d).trim()}`));
    child.on("message", (m) => { if (m.type === "result" || (m.type === "error" && m.sid)) w.sessions.get(m.sid)?.(m); });
    child.on("exit", (code) => {
      for (const cb of w.sessions.values()) cb({ type: "error", message: `voice worker exited (${code})` });
      if (this.worker === w) this.worker = null;
    });
    w.ready = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("voice model did not load within 60 s")), 60_000);
      child.once("message", (m) => { clearTimeout(t); m.type === "ready" ? resolve() : reject(new Error(m.message)); });
    });
    child.send({ type: "load", runtime: this.runtimeDir(), mode: found.mode, modelConfig: found.modelConfig,
      vad: join(this.runtimeDir(), "silero_vad.onnx") });
    try { await w.ready; } catch (err) { this.stop(); throw err; }
    this.log(`voice: model ${id} loaded (${found.kind})`);
    this.touch();
    return w;
  }

  /** A recognition stream on model `id`: feed(Float32Array 16 kHz), done(), close(). */
  async open(id, onResult) {
    const w = await this.ready(id);
    const sid = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    w.sessions.set(sid, onResult);
    w.child.send({ type: "open", sid });
    return {
      feed: (samples) => { this.touch(); w.child.connected && w.child.send({ type: "audio", sid, samples }); },
      done: () => w.child.connected && w.child.send({ type: "done", sid }),
      close: () => { w.sessions.delete(sid); w.child.connected && w.child.send({ type: "close", sid }); },
    };
  }

  /** The worker stops after idleMs without audio; the model loads again (a second or two) on the next take. */
  touch() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => { if (!this.worker?.sessions.size) this.stop(); else this.touch(); }, this.idleMs);
    this.idle.unref?.();
  }

  stop() {
    clearTimeout(this.idle);
    const w = this.worker;
    this.worker = null;
    if (w) { w.child.removeAllListeners("exit"); w.child.kill(); }
  }
}
