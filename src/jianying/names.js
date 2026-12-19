// 剪映 (Jianying Pro for Mac, bundle com.lemon.lvpro) names its controls in the accessibility tree,
// so its steps find everything by name instead of by pixel. Names read from 剪映 12.0.0 (2026-12-16):
//   media panel card   "material.library.item.<hash>%2C<uuid>%2C<hash>.<file name, URL-encoded>.apply"
//   timeline clip      "MTLSVideoP:<file name>", "MTLSAudioP:<file name>"
//   playhead time      "currentProgress|HH:MM:SS:FF", project length "totalProgress|HH:MM:SS:FF"
//   snapping switch    "adsorb" (the second magnet above the timeline; "mainTrackAdsorb" is the first)
//   editor open        "MainTimeLineRoot"
export const PROGRESS = "currentProgress";
export const TOTAL = "totalProgress";
export const SNAP = "adsorb";
export const EDITOR = "MainTimeLineRoot";

const CARD = /material\.library\.item\.[^\s,]*?\.apply/g;
const AUDIO = /\.(wav|mp3|m4a|aac|flac|ogg|aif|aiff|wma)$/i;

// The file name a card's label carries: the part after the hashes, URL-decoded.
export function cardName(label) {
  const m = /^material\.library\.item\.(.*)\.apply$/.exec(label ?? "");
  if (!m) return null;
  const rest = m[1];
  const i = rest.lastIndexOf("%2C");
  const tail = i >= 0 ? rest.slice(i + 3) : rest;
  const dot = tail.indexOf(".");
  const enc = dot >= 0 ? tail.slice(dot + 1) : tail;
  try { return decodeURIComponent(enc); } catch { return enc; }
}

// Every media card in an AX dump: [{name, label}], each label once, in tree order.
export function cards(dump) {
  const seen = new Set();
  const out = [];
  for (const label of String(dump ?? "").match(CARD) ?? []) {
    if (seen.has(label)) continue;
    seen.add(label);
    const name = cardName(label);
    if (name) out.push({ name, label });
  }
  return out;
}

// The card label of the file `name`; throws, listing the cards there are, when there is none or
// when two cards carry the name (two imports of one file: the step cannot tell which is meant).
export function cardLabel(dump, name) {
  const all = cards(dump);
  const hit = all.filter((c) => c.name === name);
  if (hit.length === 1) return hit[0].label;
  if (hit.length > 1) throw new Error(`剪映: ${hit.length} media cards are named "${name}"; remove the extra import from the media panel`);
  const names = all.map((c) => c.name);
  throw new Error(`剪映: no media card "${name}" in the media panel (it shows: ${names.join(", ") || "no cards; open a draft whose media panel holds the material"})`);
}

// The AX label 剪映 is expected to give the clip of file `name` on the timeline.
export const clipGuess = (name) => `${AUDIO.test(name) ? "MTLSAudioP" : "MTLSVideoP"}:${name}`;

// The timeline clip labels in an AX dump: {name: label}.
export function clips(dump) {
  const out = {};
  for (const m of String(dump ?? "").matchAll(/(MTLS[A-Za-z]*:)([^\n,]+?)(?=,|\n|$)/g)) out[m[2].trim()] = `${m[1]}${m[2].trim()}`;
  return out;
}
