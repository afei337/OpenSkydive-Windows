// Resident read-only watcher: polls local WeChat SQLCipher snapshots, collects new rows into the
// durable pending queue and emits "messages" so the service can surface them on /events.
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { resolveWechatOptions, WechatStore } from "./store.js";
import { WechatReader } from "./reader.js";
import { WechatImages, findImageMessages } from "./images.js";
import { probeImageKey } from "./imagekey.js";

export class WechatWatcher extends EventEmitter {
  constructor(cfg, env = process.env) {
    super();
    this.opt = resolveWechatOptions(cfg, env);
    this.store = new WechatStore(this.opt);
    this.reader = new WechatReader(this.store);
    this.images = new WechatImages(this.store, { privateDir: this.opt.privateDir, outDir: cfg?.wechat?.imageOutDir });
    this.running = false;
    this.timer = null;
    this.busy = null;
    this.startedAt = null;
    this.lastPollAt = null;
    this.lastError = null;
    this.lastNew = 0;
    this.lastRefreshed = [];
  }

  get enabled() { return this.opt.enabled; }

  start() {
    if (!this.enabled || this.running) return this;
    this.running = true;
    this.startedAt = new Date().toISOString();
    this.poll().catch(() => {});
    this.timer = setInterval(() => { this.poll().catch(() => {}); }, this.opt.pollMs);
    this.timer.unref?.();
    return this;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.running = false;
  }

  // Serialized poll; never throws (errors are recorded in lastError and returned).
  poll() {
    if (this.busy) return this.busy;
    this.busy = Promise.resolve().then(() => this.pollNow()).finally(() => { this.busy = null; });
    return this.busy;
  }

  pollNow() {
    const result = { ok: false, refreshed: [], newMessages: 0, pending: 0 };
    this.lastPollAt = new Date().toISOString();
    if (!this.enabled) { this.lastError = "wechat reader disabled"; return { ...result, error: this.lastError }; }
    if (!this.store.available()) { this.lastError = "wechat data root not found"; return { ...result, error: this.lastError }; }
    try {
      const refreshed = this.store.refresh();
      this.lastRefreshed = refreshed.map((r) => r.name);
      const added = this.reader.collectNew();
      // Auto-decrypt newly arrived images when a key and local .dat are already available.
      for (const m of added) {
        if (m.kind === "image" && m.type === 3) {
          try {
            const r = this.images.decryptMessage(m);
            if (r.ok) { m.savedPath = r.path; m.imageWidth = r.width; m.imageHeight = r.height; }
          } catch {}
        }
      }
      this.lastError = null;
      this.lastNew = added.length;
      const summary = this.reader.summary();
      result.ok = true;
      result.refreshed = refreshed;
      result.newMessages = added.length;
      result.pending = summary.pending;
      if (added.length) this.emit("messages", added, summary);
      return result;
    } catch (e) {
      this.lastError = e.message || String(e);
      result.error = this.lastError;
      result.code = e.code || null;
      return result;
    }
  }

  status() {
    let summary = { trackedTables: 0, pending: 0, updatedAt: null };
    try { summary = this.reader.summary(); } catch {}
    const keys = existsSync(this.opt.keysFile);
    return {
      ...this.store.info(),
      running: this.running,
      startedAt: this.startedAt,
      lastPollAt: this.lastPollAt,
      lastError: this.lastError,
      lastNew: this.lastNew,
      lastRefreshed: this.lastRefreshed,
      keysPresent: keys,
      imageKey: this.images.keyStatus(),
      ...summary,
    };
  }

  probeImageKey() { return probeImageKey({ store: this.store, images: this.images }); }

  // Finds the latest (or Nth latest) image message and decrypts it; probes memory on a missing/rotated key.
  async fetchImage({ conversation = null, index = 0, probe = true } = {}) {
    if (!this.store.available()) return { ok: false, code: "WECHAT_UNAVAILABLE", error: this.lastError || "wechat data root not found" };
    const poll = await this.poll();
    const { messages, note } = findImageMessages(this.reader, { conversation });
    if (note) return { ok: false, code: "WECHAT_CONVERSATION_NOT_FOUND", error: note };
    if (!messages.length) return { ok: false, code: "WECHAT_IMAGE_NONE", error: conversation ? `no image messages found in ${conversation}` : "no image messages found" };
    const i = Math.max(0, Math.floor(Number(index) || 0));
    const msg = messages[i];
    if (!msg) return { ok: false, code: "WECHAT_IMAGE_INDEX", error: `only ${messages.length} image message(s) found` };
    let res = this.images.decryptMessage(msg);
    if (!res.ok && probe && (res.code === "WECHAT_IMAGE_KEY_MISSING" || res.code === "WECHAT_IMAGE_KEY_INVALID")) {
      const p = await this.probeImageKey();
      if (p.ok) res = this.images.decryptMessage(msg);
      else return { ...res, probe: p };
    }
    return { ...res, index: i, totalImages: messages.length, ...(poll.ok ? {} : { pollError: poll.error }) };
  }
}
