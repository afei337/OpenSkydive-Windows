import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, createCipheriv, createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { decryptSnapshot, parseWal, verifyPage, deriveHmacKey, PAGE_SIZE } from "../src/wechat/cipher.js";
import { WechatReader, decodedText, describeMessage, msgTableFor, tag, localDate, parseImageMeta } from "../src/wechat/reader.js";
import { decryptDatBuffer, detectImageFormat, extractHevcStream, resolveImageFile, WechatImages } from "../src/wechat/images.js";
import { toPlan, toolsFor } from "../src/agent/tools.js";

const tmp = () => mkdtempSync(join(tmpdir(), "osk-wechat-"));

// Builds a SQLCipher 4 page from a plaintext SQLite page (mirrors the on-disk layout).
function encryptPage(plain, pageNo, key, salt, hmacKey) {
  const iv = randomBytes(16);
  const start = pageNo === 1 ? 16 : 0;
  const c = createCipheriv("aes-256-cbc", key, iv);
  c.setAutoPadding(false);
  const enc = Buffer.concat([c.update(plain.subarray(start, 4016)), c.final()]);
  const page = Buffer.alloc(PAGE_SIZE);
  if (pageNo === 1) { salt.copy(page, 0); enc.copy(page, 16); } else enc.copy(page, 0);
  iv.copy(page, 4016);
  const h = createHmac("sha512", hmacKey);
  h.update(page.subarray(start, 4032));
  const no = Buffer.alloc(4); no.writeUInt32LE(pageNo); h.update(no);
  h.digest().copy(page, 4032);
  return page;
}

function walHeader(salt1, salt2) {
  const h = Buffer.alloc(32);
  h.writeUInt32BE(0x377f0682, 0); h.writeUInt32BE(3007000, 4); h.writeUInt32BE(PAGE_SIZE, 8);
  h.writeUInt32BE(salt1, 16); h.writeUInt32BE(salt2, 20);
  let s0 = 0, s1 = 0;
  for (let i = 0; i < 24; i += 8) { s0 = (s0 + h.readUInt32LE(i) + s1) >>> 0; s1 = (s1 + h.readUInt32LE(i + 4) + s0) >>> 0; }
  h.writeUInt32BE(s0, 24); h.writeUInt32BE(s1, 28);
  return h;
}

function makePlainDb(file) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA page_size=4096; CREATE TABLE filler(x BLOB); INSERT INTO filler VALUES (zeroblob(9000));");
  db.exec("CREATE TABLE t(a INTEGER, b TEXT); INSERT INTO t VALUES (1,'x'),(2,'y');");
  const data = readFileSync(file); db.close();
  const pages = Math.ceil(data.length / PAGE_SIZE);
  const buf = Buffer.alloc(pages * PAGE_SIZE); data.copy(buf, 0);
  buf.writeUInt16BE(PAGE_SIZE, 16); buf[18] = 1; buf[19] = 1;
  return buf;
}

test("sqlcipher pages decrypt and WAL committed frames replay (same salt only)", () => {
  const dir = tmp();
  try {
    const key = randomBytes(32); const keyHex = key.toString("hex"); const salt = randomBytes(16);
    const hmacKey = deriveHmacKey(key, salt);
    const plain = makePlainDb(join(dir, "plain.db"));
    const pages = plain.length / PAGE_SIZE;
    const encPages = [];
    for (let p = 1; p <= pages; p++) encPages.push(encryptPage(plain.subarray((p - 1) * PAGE_SIZE, p * PAGE_SIZE), p, key, salt, hmacKey));
    const dbPath = join(dir, "message_0.db");
    writeFileSync(dbPath, Buffer.concat(encPages));
    // WAL: one committed frame rewriting page 2, plus a mismatched-salt frame that must be ignored.
    const salt1 = 0x11223344, salt2 = 0x55667788;
    const newPage2 = Buffer.from(plain.subarray(PAGE_SIZE, 2 * PAGE_SIZE)); newPage2.write("PATCHED!", 100, "latin1");
    const frame = Buffer.alloc(24 + PAGE_SIZE);
    frame.writeUInt32BE(2, 0); frame.writeUInt32BE(pages, 4); frame.writeUInt32BE(salt1, 8); frame.writeUInt32BE(salt2, 12);
    encryptPage(newPage2, 2, key, salt, hmacKey).copy(frame, 24);
    const stale = Buffer.alloc(24 + PAGE_SIZE);
    stale.writeUInt32BE(2, 0); stale.writeUInt32BE(pages, 4); stale.writeUInt32BE(salt1 + 1, 8); stale.writeUInt32BE(salt2, 12);
    encryptPage(Buffer.alloc(PAGE_SIZE), 2, key, salt, hmacKey).copy(stale, 24);
    const wal = Buffer.concat([walHeader(salt1, salt2), frame, stale]);
    writeFileSync(dbPath + "-wal", wal);
    const parsed = parseWal(wal);
    assert.equal(parsed.valid, true);
    assert.equal(parsed.committed, 1);
    assert.equal(parsed.frames[0].pageNo, 2);
    const out = join(dir, "out.db");
    const meta = decryptSnapshot({ dbPath, walPath: dbPath + "-wal", keyHex, outPath: out });
    assert.equal(meta.walFrames, 1);
    const decrypted = readFileSync(out);
    assert.equal(decrypted.subarray(PAGE_SIZE + 100, PAGE_SIZE + 108).toString("latin1"), "PATCHED!");
    assert.equal(decrypted.subarray(0, 16).toString("latin1"), "SQLite format 3\0");
    // Tampered page fails HMAC.
    const tampered = Buffer.from(encPages[1]); tampered[10] ^= 0xff;
    assert.equal(verifyPage(tampered, 2, hmacKey), false);
    assert.equal(verifyPage(encPages[1], 2, hmacKey), true);
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test("message content decoding covers text, zstd, media placeholders and appmsg quotes", () => {
  assert.equal(decodedText(Buffer.from("hello world")), "hello world");
  const z = zstdCompressSync(Buffer.from("压缩文本"));
  assert.equal(decodedText(z), "压缩文本");
  assert.equal(describeMessage(1, "wxid_a:\n你好", { isGroup: true, senderUsername: "wxid_a" }).text, "你好");
  assert.equal(describeMessage(1, "abc:\n原文", { isGroup: false, senderUsername: "wxid_a" }).text, "abc:\n原文");
  assert.equal(describeMessage(3, "").text, "[图片]");
  assert.equal(describeMessage(43, "").kind, "media");
  assert.equal(describeMessage(10000, "你撤回了一条消息").kind, "system");
  const xml = `<msg><appmsg><title>你好，引用测试</title><type>57</type><refermsg><type>1</type><chatusr>wxid_q</chatusr><content>原消息</content></refermsg></appmsg></msg>`;
  const q = describeMessage(49, xml);
  assert.equal(q.kind, "quote");
  assert.ok(q.text.includes("你好，引用测试"));
  assert.equal(q.quote, "原消息");
  assert.equal(q.quotedAuthorId, "wxid_q");
  assert.equal(tag(xml, "title"), "你好，引用测试");
  assert.equal(localDate(0), "1970-01-01 08:00:00");
  assert.equal(msgTableFor("filehelper").length, 4 + 32);
});

// Plaintext snapshot store: mimics WechatStore for reader tests without SQLCipher.
function makeStore(dir, { selfUsername = "self_user" } = {}) {
  const snapshot = join(dir, "snap");
  return {
    opt: { stateFile: join(dir, "state.json"), selfUsername, snapshotDir: snapshot },
    databases: () => [{ name: "message_0.db", dir: "message" }],
    snapshotPath: (name) => join(dir, name),
    open: (name) => new DatabaseSync(join(dir, name), { readOnly: false }),
  };
}

function seedSnapshot(dir) {
  const c = new DatabaseSync(join(dir, "contact.db"));
  c.exec("CREATE TABLE contact(username TEXT, nick_name TEXT, remark TEXT, alias TEXT)");
  c.prepare("INSERT INTO contact VALUES (?,?,?,?)").run("wxid_a", "小王", "", "");
  c.prepare("INSERT INTO contact VALUES (?,?,?,?)").run("wxid_b", "小李", "", "");
  c.prepare("INSERT INTO contact VALUES (?,?,?,?)").run("wxid_c", "小张", "", "");
  c.prepare("INSERT INTO contact VALUES (?,?,?,?)").run("room1@chatroom", "测试群", "", "");
  c.close();
  const s = new DatabaseSync(join(dir, "session.db"));
  s.exec("CREATE TABLE SessionTable(username TEXT, type INTEGER, last_timestamp INTEGER)");
  s.prepare("INSERT INTO SessionTable VALUES (?,?,?)").run("wxid_a", 1, 0);
  s.prepare("INSERT INTO SessionTable VALUES (?,?,?)").run("wxid_b", 1, 0);
  s.prepare("INSERT INTO SessionTable VALUES (?,?,?)").run("room1@chatroom", 2, 0);
  s.close();
  const m = new DatabaseSync(join(dir, "message_0.db"));
  m.exec("CREATE TABLE Name2Id(user_name TEXT PRIMARY KEY, is_session INTEGER)");
  m.prepare("INSERT INTO Name2Id(rowid, user_name) VALUES (?,?)").run(1, "self_user");
  m.prepare("INSERT INTO Name2Id(rowid, user_name) VALUES (?,?)").run(2, "wxid_a");
  m.prepare("INSERT INTO Name2Id(rowid, user_name) VALUES (?,?)").run(3, "wxid_b");
  m.prepare("INSERT INTO Name2Id(rowid, user_name) VALUES (?,?)").run(4, "wxid_c");
  for (const u of ["wxid_a", "wxid_b", "room1@chatroom"]) {
    m.exec(`CREATE TABLE ${msgTableFor(u)}(local_id INTEGER PRIMARY KEY AUTOINCREMENT, server_id INTEGER, local_type INTEGER, sort_seq INTEGER, real_sender_id INTEGER, create_time INTEGER, status INTEGER, upload_status INTEGER, download_status INTEGER, server_seq INTEGER, origin_source INTEGER, source TEXT, message_content TEXT, compress_content TEXT, packed_info_data BLOB, WCDB_CT_message_content INTEGER, WCDB_CT_source INTEGER)`);
  }
  // One historical row before baseline (must not be replayed by collectNew).
  m.prepare(`INSERT INTO ${msgTableFor("wxid_a")}(server_id, local_type, sort_seq, real_sender_id, create_time, message_content) VALUES (?,?,?,?,?,?)`).run(100, 1, 1, 2, 1000, "旧消息");
  m.close();
}

test("incremental reader baselines existing rows, collects new rows and respects filters", () => {
  const dir = tmp();
  try {
    seedSnapshot(dir);
    const store = makeStore(dir);
    const reader = new WechatReader(store);
    assert.deepEqual(reader.collectNew(), []); // baseline only
    assert.equal(reader.summary().trackedTables, 3);
    const m = new DatabaseSync(join(dir, "message_0.db"));
    const ins = (u, kind, sender, time, text) => m.prepare(`INSERT INTO ${msgTableFor(u)}(server_id, local_type, sort_seq, real_sender_id, create_time, message_content) VALUES (?,?,?,?,?,?)`).run(time, kind, time, sender, time, text);
    ins("wxid_a", 1, 2, 2000, "新消息A");
    ins("wxid_b", 1, 3, 2001, "新消息B");
    ins("wxid_a", 1, 1, 2002, "我自己发的");
    ins("room1@chatroom", 49, 4, 2003, "<msg><appmsg><title>群链接</title><type>5</type></appmsg></msg>");
    ins("wxid_a", 3, 2, 2004, "");
    m.close();
    const added = reader.collectNew();
    assert.equal(added.length, 5);
    assert.equal(reader.collectNew().length, 0); // cursor advanced, no duplicates
    assert.equal(reader.summary().pending, 5);
    // conversation filter consumes only that chat, leaving others pending
    const onlyB = reader.drainNew({ conversation: "小李" });
    assert.equal(onlyB.messages.length, 1);
    assert.equal(onlyB.messages[0].text, "新消息B");
    assert.equal(onlyB.messages[0].conversation, "小李");
    assert.equal(reader.summary().pending, 4);
    const rest = reader.drainNew({ incomingOnly: true, limit: 10 });
    assert.equal(rest.consumedSelf, 1);
    assert.ok(rest.messages.every((x) => !x.fromSelf));
    assert.equal(rest.messages.length, 3);
    const group = rest.messages.find((x) => x.conversationType === "group");
    assert.equal(group.kind, "link");
    assert.ok(group.text.includes("群链接"));
    assert.equal(group.author, "小张"); // wxid_c (real_sender_id 4) is 小张 in contacts fixture
    assert.equal(rest.remaining, 0);
    // readRecent does not touch pending/cursors and returns newest last
    const recent = reader.readRecent({ limit: 2 });
    assert.equal(recent.messages.length, 2);
    assert.ok(recent.messages[0].time <= recent.messages[1].time);
    assert.equal(reader.summary().pending, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("read_wechat tool is planned and offered on Windows", () => {
  const p = toPlan("read_wechat", { mode: "recent", limit: 999, conversation: "小李", incomingOnly: true });
  assert.deepEqual(p, { readWechat: { mode: "recent", limit: 200, conversation: "小李", incomingOnly: true } });
  assert.deepEqual(toPlan("read_wechat", {}), { readWechat: { mode: "new", limit: 30, conversation: null, incomingOnly: false } });
  const names = toolsFor([{ role: "user", content: "hi" }]).map((t) => t.function.name);
  if (process.platform === "win32") assert.ok(names.includes("read_wechat"));
});

test("image message metadata, V2 .dat decrypt and wxgf stream extraction", () => {
  const xml = `wxid_a: <?xml version="1.0"?><msg><img aeskey="2345a6a75887da14cf512bec366de651" cdnthumbwidth="503" cdnthumbheight="503" cdnthumblength="10429" length="10429" md5="524e02f293d3df1efcbddfa31f33e970"/></msg>`;
  const meta = parseImageMeta(xml);
  assert.equal(meta.md5, "524e02f293d3df1efcbddfa31f33e970");
  assert.equal(meta.thumbLength, 10429);
  assert.equal(meta.length, 10429);
  assert.equal(parseImageMeta("plain text"), null);
  // Build a synthetic V2 .dat: header + AES-128-ECB(jpeg prefix + pad) + XOR(0x77, jpeg tail).
  const key = Buffer.from("6ed974db7d49a904", "ascii");
  const jpegHead = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]);
  const jpegTail = Buffer.from([0x12, 0x34, 0x56, 0x78, 0xff, 0xd9]);
  const pad = Buffer.alloc(16, 16);
  const aesIn = Buffer.concat([jpegHead, pad]);
  const c = createCipheriv("aes-128-ecb", key, null); c.setAutoPadding(false);
  const ct = Buffer.concat([c.update(aesIn), c.final()]);
  const tailXor = Buffer.from(jpegTail); for (let i = 0; i < tailXor.length; i++) tailXor[i] ^= 0x77;
  const hdr = Buffer.alloc(15); Buffer.from([0x07, 0x08, 0x56, 0x32, 0x08, 0x07]).copy(hdr, 0);
  hdr.writeUInt32LE(16, 6); hdr.writeUInt32LE(jpegTail.length, 10); hdr[14] = 1;
  const dat = Buffer.concat([hdr, ct, tailXor]);
  const { plain } = decryptDatBuffer(dat, key, 0x77);
  assert.equal(detectImageFormat(plain), "jpg");
  assert.deepEqual(plain, Buffer.concat([jpegHead, jpegTail]));
  assert.equal(detectImageFormat(decryptDatBuffer(dat, Buffer.alloc(16), 0x77).plain), "bin");
  // wxgf -> Annex-B extraction keeps the first VPS start code.
  const wxgf = Buffer.concat([Buffer.from("wxgf", "latin1"), Buffer.alloc(40), Buffer.from([0, 0, 0, 1, 0x40, 0x01, 0xaa, 0xbb])]);
  const hevc = extractHevcStream(wxgf);
  assert.deepEqual(hevc.subarray(0, 6), Buffer.from([0, 0, 0, 1, 0x40, 0x01]));
});

test("image file resolution (attach thumbnail size) and decrypt save path", () => {
  const dir = tmp();
  try {
    const chatHash = "a723256cb8e20a29d3c596916d73cf4c";
    const imgDir = join(dir, "msg", "attach", chatHash, "2026-12", "Img");
    mkdirSync(imgDir, { recursive: true });
    const key = Buffer.from("6ed974db7d49a904", "ascii");
    const jpegHead = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]);
    const jpegTail = Buffer.from([0x99, 0x88, 0xff, 0xd9]);
    const pad = Buffer.alloc(16, 16);
    const c = createCipheriv("aes-128-ecb", key, null); c.setAutoPadding(false);
    const ct = Buffer.concat([c.update(Buffer.concat([jpegHead, pad])), c.final()]);
    const tx = Buffer.from(jpegTail); for (let i = 0; i < tx.length; i++) tx[i] ^= 0x77;
    const hdr = Buffer.alloc(15); Buffer.from([0x07, 0x08, 0x56, 0x32, 0x08, 0x07]).copy(hdr, 0);
    hdr.writeUInt32LE(16, 6); hdr.writeUInt32LE(jpegTail.length, 10); hdr[14] = 1;
    const dat = Buffer.concat([hdr, ct, tx]);
    writeFileSync(join(imgDir, "abc.dat"), dat);
    writeFileSync(join(imgDir, "abc_t.dat"), Buffer.alloc(100 + 31));
    const store = { opt: { privateDir: join(dir, "private"), dbStorage: join(dir, "db_storage") }, databases: () => [], open: () => { throw new Error("no hardlink"); } };
    const msg = { conversationId: chatHash + "@chatroom", conversation: "测试群", author: "张三", date: "2026-12-16 22:16:09", type: 3, kind: "image", localId: 1, source: { table: "Msg_" + chatHash }, image: { md5: "deadbeef", thumbLength: 100, length: null, hdLength: null } };
    const file = resolveImageFile(store, msg, { prefer: "full" });
    assert.equal(file.kind, "full");
    assert.equal(file.fileName, "abc.dat");
    const images = new WechatImages(store, { privateDir: join(dir, "private"), outDir: join(dir, "out") });
    images.saveKey(key.toString("hex"), 0x77);
    assert.equal(images.keyStatus().present, true);
    const res = images.decryptMessage(msg);
    assert.equal(res.ok, true);
    assert.equal(res.format, "jpg");
    assert.equal(res.width, null); // synthetic JPEG has no SOF
    assert.ok(existsSync(res.path));
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
});

test("read_wechat_image tool is planned", () => {
  assert.deepEqual(toPlan("read_wechat_image", { conversation: "13班英语群" }), { readWechatImage: { conversation: "13班英语群", index: 0, probe: true } });
  assert.deepEqual(toPlan("read_wechat_image", { index: 2, probe: false }), { readWechatImage: { conversation: null, index: 2, probe: false } });
  const names = toolsFor([{ role: "user", content: "hi" }]).map((t) => t.function.name);
  if (process.platform === "win32") assert.ok(names.includes("read_wechat_image"));
});
