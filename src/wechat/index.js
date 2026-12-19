// Local WeChat (Weixin 4.x) incremental reader, read-only: no screenshots, no UIA, no sends.
export { WechatWatcher } from "./watcher.js";
export { WechatStore, resolveWechatOptions, findMessageDatabases } from "./store.js";
export { WechatReader, decodedText, describeMessage, buildDirectory, resolveConversation, msgTableFor, localDate, parseImageMeta } from "./reader.js";
export { decryptSnapshot, parseWal, verifyPage, decryptPage, deriveHmacKey, readStable, PAGE_SIZE } from "./cipher.js";
export { WechatImages, findImageMessages, resolveImageFile, decryptDatBuffer, detectImageFormat, extractHevcStream, decodeWxgfToJpeg, detectXorKey, readImageSize, defaultImageOutDir, listThumbFiles } from "./images.js";
export { probeImageKey, collectImageOracles } from "./imagekey.js";
