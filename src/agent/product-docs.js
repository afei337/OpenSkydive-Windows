// product_docs: OpenSkydive's self-knowledge lookup over docs/product/*.md (Mars product-docs
// pattern). Both the built-in command-bar planner and external channel deciders read the same
// curated sections when a user asks what OpenSkydive can do, how its virtual cursors work, how to
// set up permissions/shortcuts/models/MCP, or why something is not responding.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DOCS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "product");
const FILES = ["openskydive-guide.md", "openskydive-settings.md"];

export const PRODUCT_DOCS_HELP = "Look up OpenSkydive's own official feature, cursor, permission, shortcut, model, MCP and troubleshooting documentation. " +
  "Use it when the user asks what OpenSkydive can do, why they cannot see the virtual cursor, how permissions/shortcuts/voice/MCP/models work, or how to fix an OpenSkydive issue. " +
  "Omit query (or pass list: true) to list all section titles.";

export const PRODUCT_DOCS_PROPERTIES = {
  query: { type: "string", description: "Question or keywords in Chinese or English (e.g. '看不到鼠标', 'permissions', 'shortcuts', 'MCP')" },
  list: { type: "boolean", description: "Set true to list available documentation sections" },
};

const KEYWORDS_RE = /^<!--\s*keywords:\s*([\s\S]*?)-->\s*$/im;
const COMMENT_RE = /^<!--[\s\S]*?-->\s*$/gm;

let cache = null;

export function parseSections(doc, markdown) {
  const sections = [];
  const parts = String(markdown).split(/^## /m);
  for (let i = 1; i < parts.length; i++) {
    const nl = parts[i].indexOf("\n");
    const heading = (nl >= 0 ? parts[i].slice(0, nl) : parts[i]).trim();
    const rawBody = nl >= 0 ? parts[i].slice(nl + 1) : "";
    const kwMatch = rawBody.match(KEYWORDS_RE);
    const keywords = kwMatch ? kwMatch[1].split(/[,，]/).map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
    const body = rawBody.replace(COMMENT_RE, "").trim();
    sections.push({ doc, heading, keywords, body, searchText: `${heading}\n${body}`.toLowerCase() });
  }
  return sections;
}

export function loadProductDocs(dir = DOCS_DIR) {
  if (dir === DOCS_DIR && cache) return cache;
  const sections = [];
  for (const file of FILES) {
    try { sections.push(...parseSections(file, readFileSync(join(dir, file), "utf8"))); } catch { /* optional */ }
  }
  if (dir === DOCS_DIR) cache = sections;
  return sections;
}

// Tokenize English words (len >= 2) and Chinese character bigrams so Chinese queries match naturally.
function tokens(text) {
  const s = String(text ?? "").toLowerCase();
  const out = new Set();
  for (const m of s.matchAll(/[a-z0-9_+-]{2,}/g)) out.add(m[0]);
  for (const m of s.matchAll(/[\p{Script=Han}]{2,}/gu)) {
    const w = m[0];
    out.add(w);
    for (let i = 0; i < w.length - 1; i++) out.add(w.slice(i, i + 2));
  }
  return [...out];
}

export function searchProductDocs(query, { dir = DOCS_DIR, limit = 2 } = {}) {
  const sections = loadProductDocs(dir);
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return sections.slice(0, limit);
  const toks = tokens(q);
  const scored = sections.map((sec) => {
    let score = 0;
    if (sec.heading.toLowerCase().includes(q)) score += 12;
    for (const kw of sec.keywords) {
      if (q.includes(kw) || kw.includes(q)) score += 10;
    }
    for (const t of toks) {
      if (sec.keywords.some((kw) => kw.includes(t))) score += 4;
      if (sec.heading.toLowerCase().includes(t)) score += 3;
      if (sec.searchText.includes(t)) score += 1;
    }
    return { sec, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.sec);
}

export function lookupProductDocs(args = {}, { dir = DOCS_DIR } = {}) {
  const sections = loadProductDocs(dir);
  if (!sections.length) return "error: product documentation not found";
  if (args.list || !String(args.query ?? "").trim()) {
    const lines = sections.map((s) => `- ${s.doc} › ${s.heading}`);
    return `ok: OpenSkydive documentation sections:\n${lines.join("\n")}`;
  }
  const hits = searchProductDocs(args.query, { dir, limit: 2 });
  if (!hits.length) {
    const lines = sections.map((s) => `- ${s.doc} › ${s.heading}`);
    return `ok: no direct match for "${args.query}". Available sections:\n${lines.join("\n")}`;
  }
  return `ok:\n${hits.map((s) => `[${s.doc} › ${s.heading}]\n${s.body}`).join("\n\n---\n\n")}`;
}

// Offer product_docs to the built-in planner when the user asks about OpenSkydive itself, its
// cursors, permissions, shortcuts, models, MCP, voice or troubleshooting.
const SELF_HELP = /openskydive|你能做什么|你能做什麼|有什么功能|有什麼功能|怎么用|怎麼用|使用说明|使用說明|功能介绍|功能介紹|虚拟鼠标|虛擬滑鼠|看不到.{0,4}(鼠标|滑鼠|光标|游标|游標)|看不见.{0,4}(鼠标|滑鼠|光标|游标|游標)|看不見.{0,4}(鼠标|滑鼠|光标|游标|游標)|没有.{0,4}(鼠标|滑鼠|光标|游标|游標)|沒有.{0,4}(鼠标|滑鼠|光标|游标|游標)|多个鼠标|多個滑鼠|辅助功能|輔助使用|录屏|錄影|屏幕录制|螢幕錄製|权限|權限|快捷键|快捷鍵|mcp|上下文中枢|上下文中樞|doctor|为什么不能|為什麼不能|\b(what can you do|how do i use|how does openskydive|virtual cursor|cannot see.*cursor|permissions?|accessibility|screen recording|shortcuts?|hotkeys?|troubleshoot|wiki|help)\b/i;
export const wantsProductDocs = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && SELF_HELP.test(m.content));
