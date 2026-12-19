// Locates the local WeChat (Weixin 4.x) data root, the verified key map and the private snapshot
// directory; decrypts DB+WAL pairs only when their size/mtime signature changed.
// Keys, decrypted snapshots and cursors stay under the private directory and are never logged.
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, copyFileSync, writeFileSync, renameSync } from "node:fs";
import { join, basename, dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { decryptSnapshot } from "./cipher.js";

const LEGACY_KEYS = "D:\\Codex\\tmp\\wechat-verified-keys.private.json";
const DATABASES = [
  { name: "contact.db", dir: "contact" },
  { name: "session.db", dir: "session" },
  { name: "hardlink.db", dir: "hardlink" },
];

function findDataRoots() {
  const roots = [];
  const bases = ["D:\\weixin\\xwechat_files", join(process.env.USERPROFILE || "", "Documents", "xwechat_files")];
  for (const base of bases) {
    if (!existsSync(base)) continue;
    let entries = [];
    try { entries = readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const dbStorage = join(base, e.name, "db_storage");
      const main = join(dbStorage, "message", "message_0.db");
      if (existsSync(main)) {
        let mtime = 0;
        try { mtime = statSync(main).mtimeMs; } catch {}
        roots.push({ dbStorage, account: e.name, mtime });
      }
    }
  }
  roots.sort((a, b) => b.mtime - a.mtime);
  return roots;
}

export function findMessageDatabases(messageDir) {
  if (!existsSync(messageDir)) return [];
  return readdirSync(messageDir)
    .filter((f) => /^message_\d+\.db$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
    .map((name) => ({ name, dir: "message" }));
}

function signatureOf(dbPath) {
  const sig = (p) => { try { const s = statSync(p); return `${s.size}:${Math.round(s.mtimeMs)}`; } catch { return "0:0"; } };
  return sig(dbPath) + "|" + sig(dbPath + "-wal");
}

export function resolveWechatOptions(cfg = {}, env = process.env) {
  const w = cfg.wechat ?? {};
  const logDir = cfg.logDir || env.LOCALAPPDATA || process.cwd();
  // Keep keys, decrypted snapshots and cursors on D: (private local directory), not the C: profile.
  const defaultPrivate = existsSync("D:\\") ? "D:\\Codex\\wechat-private" : join(logDir, "wechat");
  const privateDir = env.OPENSKYDIVE_WECHAT_DIR || w.privateDir || defaultPrivate;
  let dbStorage = env.OPENSKYDIVE_WECHAT_ROOT || w.dataRoot || null;
  let account = null;
  if (dbStorage) {
    dbStorage = resolve(dbStorage);
    account = basename(dirname(dbStorage));
  } else {
    const found = findDataRoots()[0];
    if (found) { dbStorage = found.dbStorage; account = found.account; }
  }
  const selfUsername = w.selfUsername || (account ? account.split("_")[0] : null);
  return {
    enabled: w.enabled !== false && env.OPENSKYDIVE_WECHAT !== "0",
    dbStorage,
    account,
    selfUsername,
    privateDir,
    snapshotDir: join(privateDir, "snapshot"),
    keysFile: env.OPENSKYDIVE_WECHAT_KEYS || w.keysFile || join(privateDir, "keys.json"),
    stateFile: join(privateDir, "state.json"),
    pollMs: Math.max(1000, Number(env.OPENSKYDIVE_WECHAT_POLL_MS || w.pollMs || 5000)),
  };
}

export class WechatStore {
  constructor(options) {
    this.opt = options;
    this.keys = null;
    this.snaps = new Map(); // dbPath -> { signature, meta }
  }

  available() { return !!(this.opt.enabled && this.opt.dbStorage && existsSync(this.opt.dbStorage)); }

  // Loads keys as { basename: hex }; migrates the earlier verified key file into the private dir once.
  loadKeys() {
    if (this.keys) return this.keys;
    if (!existsSync(this.opt.keysFile) && existsSync(LEGACY_KEYS)) {
      mkdirSync(this.opt.privateDir, { recursive: true });
      try { copyFileSync(LEGACY_KEYS, this.opt.keysFile); } catch {}
    }
    if (!existsSync(this.opt.keysFile)) throw new Error("wechat keys missing: run the WeChat key probe first");
    const raw = JSON.parse(readFileSync(this.opt.keysFile, "utf8"));
    const map = {};
    for (const [path, hex] of Object.entries(raw)) if (typeof hex === "string" && /^[0-9a-f]{64}$/i.test(hex)) map[basename(path)] = hex;
    if (!Object.keys(map).length) throw new Error("wechat keys file has no usable keys");
    this.keys = map;
    return map;
  }

  databases() {
    if (!this.opt.dbStorage) return [];
    return [...DATABASES, ...findMessageDatabases(join(this.opt.dbStorage, "message"))];
  }

  // Decrypts changed DB/WAL pairs. Unchanged files are skipped by signature.
  refresh() {
    if (!this.available()) throw new Error("wechat data root not found");
    const keys = this.loadKeys();
    mkdirSync(this.opt.snapshotDir, { recursive: true });
    const refreshed = [];
    for (const db of this.databases()) {
      const dbPath = join(this.opt.dbStorage, db.dir, db.name);
      if (!existsSync(dbPath)) continue;
      const keyHex = keys[db.name];
      if (!keyHex) continue;
      const signature = signatureOf(dbPath);
      const prev = this.snaps.get(dbPath);
      const outPath = join(this.opt.snapshotDir, db.name);
      if (prev && prev.signature === signature && existsSync(outPath)) continue;
      try {
        let meta = decryptSnapshot({ dbPath, walPath: dbPath + "-wal", keyHex, outPath });
        if (!quickCheck(outPath)) {
          // Replayed WAL pages did not form a valid database: fall back to the main DB alone.
          if (!meta.walFrames) throw new Error(`snapshot integrity check failed for ${db.name}`);
          const fallback = decryptSnapshot({ dbPath, walPath: dbPath + "-wal", keyHex, outPath, ignoreWal: true });
          if (!quickCheck(outPath)) throw new Error(`snapshot integrity check failed for ${db.name}`);
          meta = { ...fallback, walFallback: true };
        }
        this.snaps.set(dbPath, { signature, meta, name: db.name });
        refreshed.push({ name: db.name, ...meta });
      } catch (e) {
        const err = new Error(/authentication failed/i.test(e.message)
          ? `wechat key rejected for ${db.name}; re-run the key probe (Weixin may have restarted or upgraded)`
          : `wechat snapshot failed for ${db.name}: ${e.message}`);
        err.code = /authentication failed/i.test(e.message) ? "WECHAT_KEY_INVALID" : "WECHAT_SNAPSHOT_FAILED";
        throw err;
      }
    }
    return refreshed;
  }

  snapshotPath(name) { return join(this.opt.snapshotDir, name); }

  open(name) {
    const file = this.snapshotPath(name);
    if (!existsSync(file)) throw new Error(`wechat snapshot missing: ${name}`);
    return new DatabaseSync(file, { readOnly: true });
  }

  // One-time cleanup of key material is never done automatically; status exposes paths only.
  info() {
    return {
      available: this.available(),
      dataRoot: this.opt.dbStorage,
      account: this.opt.account,
      selfUsername: this.opt.selfUsername,
      privateDir: this.opt.privateDir,
      pollMs: this.opt.pollMs,
      databases: this.databases().map((d) => d.name),
    };
  }
}

function quickCheck(file) {
  try {
    const db = new DatabaseSync(file, { readOnly: true });
    try { const r = db.prepare("PRAGMA quick_check(1)").get(); return r && (r.quick_check === "ok" || r.quick_check === 1); }
    finally { db.close(); }
  } catch { return false; }
}

export function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return fallback; }
}

export function writeJsonAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + ".tmp-" + process.pid;
  writeFileSync(tmp, JSON.stringify(value));
  try { renameSync(tmp, file); }
  catch { writeFileSync(file, JSON.stringify(value)); try { if (existsSync(tmp)) { renameSync(tmp, file + ".stale"); } } catch {} }
}
