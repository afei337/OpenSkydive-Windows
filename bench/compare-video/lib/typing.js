// Type an instruction literally into a focused text field with cliclick, even when the user has
// macOS text replacements (System Settings > Keyboard > Text Replacements) whose shortcut is a word
// of the instruction. A replacement fires when a delimiter is typed right after its shortcut word,
// and a running app does not pick up NSAutomaticTextReplacementEnabled (measured 2026-12-17: the
// field still expanded the shortcut). So the text is typed with those words left out, then the
// caret walks back with the arrow keys and each word, with the space before it, is typed into its
// gap; nothing is typed after it, so no replacement fires. Only the shortcuts are read, never
// the replacement phrases.
import { homedir } from "node:os";
import { join } from "node:path";
import { cliclick, tryRun } from "./sh.js";

const DB = join(homedir(), "Library/KeyboardServices/TextReplacements.db");

export async function replacementShortcuts() {
  const out = await tryRun("sqlite3", [DB, "select ZSHORTCUT from ZTEXTREPLACEMENTENTRY where ZWASDELETED = 0"]);
  return new Set(String(out ?? "").split("\n").map((s) => s.trim().toLowerCase()).filter(Boolean));
}

// Split text into what to type first (with gaps) and the words to put into those gaps.
export function planTyping(text, shortcuts) {
  const gaps = [];
  let typed = "";
  const re = /[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu;
  for (const [tok] of text.matchAll(re)) {
    const isWord = /^[\p{L}\p{N}]/u.test(tok);
    if (isWord && shortcuts.has(tok.toLowerCase())) {
      // The space before the word goes into the gap too: a gap between two spaces would leave a
      // double space, which macOS turns into ". " (measured 2026-12-17).
      const lead = typed.match(/\s*$/)[0];
      typed = typed.slice(0, typed.length - lead.length);
      gaps.push({ at: typed.length, word: lead + tok });
    } else typed += tok;
  }
  return { typed, gaps };
}

export async function typeLiteral(text) {
  const { typed, gaps } = planTyping(text, await replacementShortcuts());
  await cliclick(`t:${typed}`);
  let caret = typed.length;
  for (const { at, word } of [...gaps].reverse()) {
    const left = Array(caret - at).fill("kp:arrow-left");
    if (left.length) await cliclick(...left);
    await cliclick(`t:${word}`);
    caret = at + word.length;
  }
  return gaps.length;
}
