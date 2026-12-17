// Local WeChat (Weixin 4.x) incremental reader, read-only: no screenshots, no UIA, no sends.
export { WechatWatcher } from "./watcher.js";
export { WechatStore, resolveWechatOptions, findMessageDatabases } from "./store.js";
export { WechatReader, decodedText, describeMessage, buildDirectory, resolveConversation, msgTableFor, localDate } from "./reader.js";
export { decryptSnapshot, parseWal, verifyPage, decryptPage, deriveHmacKey, readStable, PAGE_SIZE } from "./cipher.js";
