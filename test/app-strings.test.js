// The macOS app's translation tables (app/Resources/<lang>.lproj): they parse, both Chinese tables carry the
// same keys, and every translation keeps its key's format specifiers. The keys the Swift code uses are
// checked by build.sh, which has the compiler list them (app/l10n.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { check, loadTable, parseStrings, specifiers, TRANSLATED } from "../app/l10n.js";

test("the .strings parser reads comments, escapes and positional specifiers", () => {
  const t = parseStrings('/* c */\n"a \\"b\\"" = "x\\ny";\n// line\n"%@ in %@" = "在 %2$@ 中%1$@";');
  assert.equal(t.get('a "b"'), "x\ny");
  assert.deepEqual(specifiers("%@ in %@"), ["@", "@"]);
  assert.deepEqual(specifiers("在 %2$@ 中%1$lld"), ["lld", "@"]);
  assert.throws(() => parseStrings('"a" = "b"; "a" = "c";'), /duplicate/);
});

test("the translated tables parse and keep every key's format specifiers", () => {
  const { errors } = check(null);
  assert.deepEqual(errors, []);
});

test("Simplified and Traditional Chinese translate the same keys", () => {
  for (const name of ["Localizable", "Runtime", "InfoPlist"]) {
    const [hans, hant] = TRANSLATED.map((lang) => [...loadTable(lang, name).keys()].sort());
    assert.deepEqual(hant, hans, `${name}.strings`);
  }
});
