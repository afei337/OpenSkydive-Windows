// How `type` sends text. The runtime's macOS typeText presses one key of the active keyboard
// layout per character and silently skips characters that have no such key (Chinese, Korean,
// emoji, accents missing from the layout). Its paste inserts any text intact but loses key
// semantics: a pasted Return or Tab is just a character. So control characters stay typed keys,
// and each run between them is pasted when it holds a character above U+007F, typed otherwise.

const NON_ASCII = /[^\x00-\x7f]/;

// [{ paste: boolean, text: string }] in order. Plain ASCII text is a single typed segment.
export function textSegments(text) {
  if (!NON_ASCII.test(text)) return text ? [{ paste: false, text }] : [];
  const out = [];
  for (const part of text.split(/([\x00-\x1f\x7f]+)/)) {
    if (!part) continue;
    const paste = NON_ASCII.test(part);
    const last = out.at(-1);
    if (!paste && last && !last.paste) last.text += part;
    else out.push({ paste, text: part });
  }
  return out;
}

// Kernel script body that types text into app binding A.
export function typeScript(text) {
  const steps = textSegments(text).map(({ paste, text: t }) =>
    paste ? `await A.paste(${JSON.stringify(t)}, { format: "text" });` : `await A.typeText(${JSON.stringify(t)});`);
  return steps.join("\n");
}
