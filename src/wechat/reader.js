// Decodes decrypted WeChat snapshots into plain message objects and keeps a durable cursor
// (per Msg_* table local_id) with a pending queue, so repeated polls never lose or repeat messages.
import { createHash } from "node:crypto";
import { zstdDecompressSync } from "node:zlib";
import { existsSync } from "node:fs";
import { readJson, writeJsonAtomic } from "./store.js";

const md5 = (s) => createHash("md5").update(String(s), "utf8").digest("hex");
export const msgTableFor = (username) => "Msg_" + md5(username);

export function decodeXml(s) {
  return String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

export function tag(s, name) {
  const m = String(s).match(new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">"));
  return m ? decodeXml(m[1]) : "";
}

// Text-or-zstd content blob to UTF-8. WCDB_CT_message_content=4 (or zstd magic) means compressed.
export function decodedText(value) {
  if (value == null) return "";
  if (typeof value === "string") return value.replace(/\0+$/, "");
  const b = Buffer.isBuffer(value) ? value : Buffer.from(value);
  if (!b.length) return "";
  if (b.length >= 4 && b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd) {
    try { return zstdDecompressSync(b).toString("utf8").replace(/\0+$/, ""); } catch { return ""; }
  }
  return b.toString("utf8").replace(/\0+$/, "");
}

export const lowType = (v) => Number((typeof v === "bigint" ? v : BigInt(v)) & 0xffffffffn);

// Image message XML (<msg><img md5=... length=... hdlength=... cdnthumblength=... />) -> metadata.
export function parseImageMeta(raw) {
  const s = String(raw || "");
  if (!/<img\b/i.test(s) || !/<msg\b|<?xml/i.test(s)) return null;
  const attr = (name) => { const m = s.match(new RegExp("(?:^|[\\s<])" + name + "=\"([^\"]*)\"")); return m ? m[1] : ""; };
  const num = (name) => { const v = attr(name); const n = Number(v); return v !== "" && Number.isFinite(n) ? n : null; };
  const md5 = attr("md5"), aeskey = attr("aeskey");
  if (!md5 && !aeskey && !attr("length")) return null;
  return { md5: md5 || null, aeskey: aeskey || null, length: num("length"), hdLength: num("hdlength"),
    thumbLength: num("cdnthumblength"), thumbWidth: num("cdnthumbwidth"), thumbHeight: num("cdnthumbheight") };
}

export function localDate(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n)) return null;
  return new Date((n + 28800) * 1000).toISOString().slice(0, 19).replace("T", " ");
}

export function stripSenderPrefix(raw, senderUsername, isGroup) {
  let s = String(raw || "").replace(/\0+$/, "");
  if (isGroup && senderUsername) {
    const prefix = senderUsername + ":\n";
    if (s.startsWith(prefix)) s = s.slice(prefix.length);
  }
  return s;
}

const KIND_LABELS = { 3: "[图片]", 34: "[语音]", 42: "[名片]", 43: "[视频]", 47: "[表情]", 48: "[位置]", 50: "[通话]" };

// Returns { kind, text, quote, quotedAuthorId } for one decoded message row.
export function describeMessage(type, raw, { isGroup = false, senderUsername = null } = {}) {
  const text = stripSenderPrefix(raw, senderUsername, isGroup);
  if (type === 1) return { kind: "text", text };
  if (type === 49) {
    const appType = tag(text, "type");
    const title = tag(text, "title") || tag(text, "des");
    const ref = tag(text, "refermsg");
    const quote = ref ? stripSenderPrefix(decodedText(tag(ref, "content")), null, false) : "";
    const quotedAuthorId = ref ? (tag(ref, "chatusr") || tag(ref, "fromusr")) : "";
    let kind = "appmsg";
    if (appType === "57") kind = "quote";
    else if (appType === "6") kind = "file";
    else if (appType === "5") kind = "link";
    else if (appType === "33" || appType === "36") kind = "miniprogram";
    else if (appType === "19") kind = "forward";
    else if (appType === "2000") kind = "transfer";
    else if (appType === "2001") kind = "redpacket";
    const label = kind === "quote" ? "[引用]" : kind === "file" ? "[文件]" : kind === "link" ? "[链接]" : kind === "miniprogram" ? "[小程序]" : kind === "forward" ? "[合并转发]" : "[卡片]";
    return { kind, text: label + (title ? " " + title : ""), quote, quotedAuthorId };
  }
  if (KIND_LABELS[type]) return { kind: type === 3 ? "image" : type === 47 ? "emoji" : "media", text: KIND_LABELS[type] };
  if (type === 10000 || type === 10002) return { kind: "system", text };
  if (text && /<msg|<appmsg|<\?xml/.test(text)) return { kind: "card", text: `[消息类型 ${type}]` };
  return { kind: text ? "text" : `type-${type}`, text: text || `[消息类型 ${type}]` };
}

// Builds contact/session lookup tables and Msg_<md5> -> username reverse mapping.
export function buildDirectory(store) {
  const contacts = new Map();
  const sessions = new Map();
  try {
    const db = store.open("contact.db");
    try {
      for (const r of db.prepare("SELECT username, nick_name, remark, alias FROM contact").all()) {
        contacts.set(r.username, { username: r.username, nick: r.nick_name || "", remark: r.remark || "", alias: r.alias || "" });
      }
    } finally { db.close(); }
  } catch {}
  try {
    const db = store.open("session.db");
    try {
      for (const r of db.prepare("SELECT username, type, last_timestamp FROM SessionTable").all()) {
        sessions.set(r.username, { username: r.username, type: r.type });
      }
    } finally { db.close(); }
  } catch {}
  const usernames = new Set([...contacts.keys(), ...sessions.keys()]);
  const byHash = new Map();
  for (const u of usernames) byHash.set(md5(u), u);
  const displayName = (u) => {
    const c = contacts.get(u);
    return (c && (c.remark || c.nick)) || u;
  };
  const kindOf = (u) => u === "filehelper" ? "filehelper" : u.endsWith("@chatroom") ? "group" : "private";
  return { contacts, sessions, byHash, displayName, kindOf };
}

// Resolves a user-supplied conversation name/id (exact id or remark/nickname, then substring).
export function resolveConversation(directory, query) {
  if (!query) return null;
  const q = String(query).trim();
  if (directory.contacts.has(q) || directory.sessions.has(q)) return q;
  const exact = [];
  for (const u of new Set([...directory.contacts.keys(), ...directory.sessions.keys()])) {
    if (directory.displayName(u) === q) exact.push(u);
  }
  if (exact.length === 1) return exact[0];
  const loose = [];
  for (const u of new Set([...directory.contacts.keys(), ...directory.sessions.keys()])) {
    if (directory.displayName(u).includes(q) || u.includes(q)) loose.push(u);
  }
  return loose.length === 1 ? loose[0] : (exact[0] ?? null);
}

const COLUMNS = "local_id, CAST(server_id AS TEXT) AS server_id, local_type, sort_seq, real_sender_id, create_time, CAST(message_content AS BLOB) AS content";

function buildMessage(row, dbName, table, dir, selfUsername, senderMap) {
  const hash = table.replace(/^Msg_/, "");
  const conversationId = dir.byHash.get(hash) || `unknown:${hash.slice(0, 8)}`;
  const senderId = row.real_sender_id == null ? null : Number(row.real_sender_id);
  const senderUsername = senderId != null ? (senderMap.get(senderId) ?? null) : null;
  const authorId = senderUsername || conversationId;
  const type = lowType(row.local_type);
  const raw = decodedText(row.content);
  const isGroup = conversationId.endsWith("@chatroom");
  const desc = describeMessage(type, raw, { isGroup, senderUsername });
  const fromSelf = !!selfUsername && (authorId === selfUsername || senderUsername === selfUsername);
  const image = type === 3 ? parseImageMeta(raw) : null;
  return {
    conversationId,
    conversation: dir.displayName(conversationId),
    conversationType: dir.kindOf(conversationId),
    authorId,
    author: fromSelf ? "我" : dir.displayName(authorId),
    fromSelf,
    time: Number(row.create_time),
    date: localDate(row.create_time),
    type,
    kind: desc.kind,
    text: String(desc.text || "").slice(0, 4000),
    ...(desc.quote ? { quote: desc.quote.slice(0, 1000) } : {}),
    ...(desc.quote && desc.quotedAuthorId ? { quotedAuthor: dir.displayName(desc.quotedAuthorId) } : {}),
    serverId: row.server_id == null ? null : String(row.server_id),
    localId: Number(row.local_id),
    sortSeq: row.sort_seq == null ? null : Number(row.sort_seq),
    ...(image ? { image } : {}),
    source: { db: dbName, table },
  };
}

export class WechatReader {
  constructor(store) {
    this.store = store;
    this.selfUsername = store.opt.selfUsername || null;
  }

  messageDbs() {
    return this.store.databases().filter((d) => d.dir === "message" && existsSync(this.store.snapshotPath(d.name)));
  }

  loadState() {
    const s = readJson(this.store.opt.stateFile, null);
    if (!s || typeof s !== "object" || !s.cursors) return { version: 1, cursors: {}, pending: [], updatedAt: null };
    return { version: 1, cursors: s.cursors, pending: Array.isArray(s.pending) ? s.pending : [], updatedAt: s.updatedAt || null };
  }

  saveState(state) {
    state.updatedAt = new Date().toISOString();
    writeJsonAtomic(this.store.opt.stateFile, state);
  }

  // Scans every Msg_* table for rows with local_id above the stored cursor. A table seen for the
  // first time is baselined to its current max local_id (existing history is not replayed).
  collectNew({ maxPending = 1000 } = {}) {
    const state = this.loadState();
    let changed = false;
    const dir = buildDirectory(this.store);
    const added = [];
    const seen = new Set(state.pending.map((m) => m.key));
    for (const d of this.messageDbs()) {
      const db = this.store.open(d.name);
      try {
        const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'Msg_%' ORDER BY name").all().map((r) => r.name);
        const senderMap = new Map();
        try { for (const r of db.prepare("SELECT rowid AS id, user_name FROM Name2Id").all()) senderMap.set(Number(r.id), r.user_name); } catch {}
        for (const table of tables) {
          const tableKey = d.name + "|" + table;
          if (state.cursors[tableKey] === undefined) {
            const m = db.prepare(`SELECT COALESCE(MAX(local_id), 0) AS m FROM "${table}"`).get();
            state.cursors[tableKey] = Number(m.m);
            changed = true;
            continue;
          }
          let last = Number(state.cursors[tableKey]);
          const stmt = db.prepare(`SELECT ${COLUMNS} FROM "${table}" WHERE local_id > ? ORDER BY local_id LIMIT 200`);
          stmt.setReadBigInts(true);
          for (;;) {
            const rows = stmt.all(BigInt(last));
            if (!rows.length) break;
            for (const r of rows) {
              const msg = buildMessage(r, d.name, table, dir, this.selfUsername, senderMap);
              msg.key = tableKey + "|" + msg.localId;
              last = Math.max(last, msg.localId);
              if (!seen.has(msg.key)) { seen.add(msg.key); state.pending.push(msg); added.push(msg); }
            }
            if (rows.length < 200) break;
          }
          if (last !== Number(state.cursors[tableKey])) { state.cursors[tableKey] = last; changed = true; }
        }
      } finally { db.close(); }
    }
    if (state.pending.length > maxPending) { state.pending = state.pending.slice(-maxPending); changed = true; }
    if (changed) this.saveState(state);
    return added;
  }

  // Drains pending messages (oldest first). With a conversation filter, other chats stay pending.
  drainNew({ limit = 50, conversation = null, incomingOnly = false } = {}) {
    const state = this.loadState();
    const dir = buildDirectory(this.store);
    let convId = null;
    if (conversation) {
      convId = resolveConversation(dir, conversation);
      if (!convId) return { messages: [], remaining: state.pending.length, note: `conversation not found: ${conversation}` };
    }
    const max = Math.max(1, Math.min(200, Number(limit) || 50));
    const sorted = [...state.pending].sort((a, b) => a.time - b.time || a.localId - b.localId);
    const out = [], keep = [];
    let consumedSelf = 0;
    for (const m of sorted) {
      if (convId && m.conversationId !== convId) { keep.push(m); continue; }
      if (incomingOnly && m.fromSelf) { consumedSelf++; continue; }
      if (out.length < max) out.push(m); else keep.push(m);
    }
    state.pending = keep;
    if (out.length || consumedSelf) this.saveState(state);
    return { messages: out, remaining: keep.length, ...(consumedSelf ? { consumedSelf } : {}) };
  }

  // Latest messages from the current snapshot, ascending by time; does not touch cursors/pending.
  readRecent({ limit = 30, conversation = null, incomingOnly = false } = {}) {
    const max = Math.max(1, Math.min(200, Number(limit) || 30));
    const dir = buildDirectory(this.store);
    const wantConv = conversation ? resolveConversation(dir, conversation) : null;
    const wantTable = conversation ? (wantConv ? msgTableFor(wantConv) : null) : null;
    if (conversation && !wantConv) return { messages: [], note: `conversation not found: ${conversation}` };
    const all = [];
    for (const d of this.messageDbs()) {
      const db = this.store.open(d.name);
      try {
        const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'Msg_%' ORDER BY name").all().map((r) => r.name);
        const senderMap = new Map();
        try { for (const r of db.prepare("SELECT rowid AS id, user_name FROM Name2Id").all()) senderMap.set(Number(r.id), r.user_name); } catch {}
        for (const table of tables) {
          if (wantTable && table !== wantTable) continue;
          const stmt = db.prepare(`SELECT ${COLUMNS} FROM "${table}" ORDER BY create_time DESC, local_id DESC LIMIT ?`);
          stmt.setReadBigInts(true);
          for (const r of stmt.all(max * 2)) {
            const msg = buildMessage(r, d.name, table, dir, this.selfUsername, senderMap);
            if (incomingOnly && msg.fromSelf) continue;
            all.push(msg);
          }
        }
      } finally { db.close(); }
    }
    all.sort((a, b) => a.time - b.time || a.localId - b.localId);
    return { messages: all.slice(-max) };
  }

  summary() {
    const state = this.loadState();
    return { trackedTables: Object.keys(state.cursors).length, pending: state.pending.length, updatedAt: state.updatedAt };
  }
}
