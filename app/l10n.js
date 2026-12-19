// Interface-string check for the macOS app (English, Simplified Chinese, Traditional Chinese).
//
//   node app/l10n.js [<keys dir>]
//
// <keys dir> holds the .stringsdata files `swift build -Xswiftc -emit-localized-strings` writes: the exact
// keys of every String(localized:) and SwiftUI literal. build.sh passes the one its compile wrote. With it,
// the check lists keys a translated table lacks (they show in English) and table entries no code uses.
// Without it, only the tables are checked. Exit 1 when a table does not parse or a translation's format
// specifiers differ from its key's; missing and unused keys are reported but do not fail.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const RESOURCES = join(dirname(fileURLToPath(import.meta.url)), "Resources");
export const TRANSLATED = ["zh-Hans", "zh-Hant"];

/** Parses an Apple .strings file ("key" = "value"; with block and line comments) into a Map. */
export function parseStrings(text) {
  const out = new Map();
  let i = 0;
  const skip = () => {
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text.startsWith("/*", i)) { const e = text.indexOf("*/", i + 2); if (e < 0) throw new Error("unclosed comment"); i = e + 2; }
      else if (text.startsWith("//", i)) { const e = text.indexOf("\n", i); i = e < 0 ? text.length : e + 1; }
      else return;
    }
  };
  const quoted = () => {
    if (text[i] !== '"') throw new Error(`expected a quoted string at offset ${i}`);
    let s = "";
    for (i++; i < text.length && text[i] !== '"'; i++) {
      if (text[i] !== "\\") { s += text[i]; continue; }
      const c = text[++i];
      s += c === "n" ? "\n" : c === "t" ? "\t" : c;
    }
    if (text[i] !== '"') throw new Error("unclosed string");
    i++;
    return s;
  };
  const expect = (c) => { skip(); if (text[i] !== c) throw new Error(`expected ${c} at offset ${i}`); i++; };
  for (skip(); i < text.length; skip()) {
    const key = quoted();
    expect("=");
    skip();
    const value = quoted();
    expect(";");
    if (out.has(key)) throw new Error(`duplicate key ${JSON.stringify(key)}`);
    out.set(key, value);
  }
  return out;
}

/** The format specifiers of a string as their types in argument order ("%2$@ %1$lld" -> ["lld", "@"]). */
export function specifiers(s) {
  const found = [];
  let next = 1;
  for (const m of s.matchAll(/%(?:(\d+)\$)?(@|lld|ld|d|f|\.\d+f|%)/g)) {
    if (m[2] === "%") continue;
    found.push({ at: m[1] ? Number(m[1]) : next++, type: m[2] });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.type);
}

export function loadTable(lang, name = "Localizable") {
  return parseStrings(readFileSync(join(RESOURCES, `${lang}.lproj`, `${name}.strings`), "utf8"));
}

/** Keys from the compiler's .stringsdata files, with one source location each. */
export function codeKeys(dir) {
  const keys = new Map();
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".stringsdata"))) {
    const data = JSON.parse(readFileSync(join(dir, f), "utf8"));
    for (const e of data.tables?.Localizable ?? []) {
      if (!keys.has(e.key)) keys.set(e.key, `${f.replace(/\.stringsdata$/, ".swift")}:${e.location?.startingLine ?? "?"}`);
    }
  }
  return keys;
}

/** Problems that make a table wrong (fail), and gaps that leave English on screen (warn). */
export function check(keysDir) {
  const errors = [], warnings = [];
  const code = keysDir && existsSync(keysDir) ? codeKeys(keysDir) : null;
  for (const lang of TRANSLATED) {
    for (const name of ["Localizable", "Runtime"]) {
      let table;
      try { table = loadTable(lang, name); } catch (e) { errors.push(`${lang}/${name}.strings: ${e.message}`); continue; }
      for (const [k, v] of table) {
        if (specifiers(k).join() !== specifiers(v).join()) errors.push(`${lang}/${name}: specifiers differ for ${JSON.stringify(k)}`);
      }
      if (!code || name !== "Localizable") continue;
      for (const [k, at] of code) if (!table.has(k)) warnings.push(`${lang}: missing ${JSON.stringify(k)} (${at})`);
      for (const k of table.keys()) if (!code.has(k)) warnings.push(`${lang}: unused ${JSON.stringify(k)}`);
    }
  }
  return { errors, warnings, codeKeys: code?.size ?? 0 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { errors, warnings, codeKeys: n } = check(process.argv[2]);
  for (const w of warnings) console.warn(`l10n warning: ${w}`);
  for (const e of errors) console.error(`l10n error: ${e}`);
  const missing = warnings.filter((w) => w.includes(": missing ")).length;
  console.log(`l10n: ${n ? `${n} keys in code, ` : ""}${missing} missing, ${errors.length} errors (${TRANSLATED.join(", ")})`);
  process.exit(errors.length ? 1 : 0);
}
