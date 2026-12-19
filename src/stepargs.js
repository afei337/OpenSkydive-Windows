// Arguments of act steps the engine checks or rewrites before an executor sees them: draw
// polylines, modifier lists, and element targets of click and scroll.
//
// Element targets: both native helpers (native/, native-win/) take an element only as the index
// that starts its line in the AX tree. Agents read the same tree and also name the element by
// what the line shows: its ID ({click: "num1Button"}, {click: "3020292"} for a WinForms button)
// or its name ({click: "等于"}, {click: "1"}). Such a string is looked up in the app's tree, read
// once per plan when the first one is met, and replaced by that line's index: first an exact ID,
// then an exact name (title or description), then a string of digits as the index itself. A name
// that fits several lines, or none, fails the step with the candidates, never a guess.
import { parseAxLine } from "./executor/axframe.js";

// A draw step's polylines: at least one line of two or more [x, y] points, at most 8000 points.
export function penLines(v) {
  const pt = (p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Number.isFinite(n));
  const lines = Array.isArray(v) ? v.filter((l) => Array.isArray(l) && l.length > 1 && l.every(pt)) : [];
  if (!lines.length) throw new Error("draw needs polylines: [[[x, y], [x, y], ...], ...] in window screenshot pixels");
  if (lines.reduce((n, l) => n + l.length, 0) > 8000) throw new Error("draw takes at most 8000 points per step");
  return lines;
}

// A click or drag step's modifiers ["cmd", "shift", "alt", "ctrl"], or undefined.
export function modifiersOf(step) {
  const m = step.modifiers;
  if (m == null) return undefined;
  if (!Array.isArray(m) || m.some((k) => !/^(cmd|command|super|meta|shift|alt|option|opt|ctrl|control)$/i.test(k))) throw new Error("modifiers must be a list of cmd, shift, alt, ctrl");
  return m;
}

// The elements of an AX dump: [{index, id, text, label}] for each line that starts with an index.
export function axElements(dump) {
  const out = [];
  for (const line of String(dump ?? "").split("\n")) {
    const m = /^\s*(\d+)\s+\S/.exec(line);
    if (!m) continue;
    const el = parseAxLine(line);
    out.push({ index: Number(m[1]), id: el.id, text: el.text, label: el.label });
  }
  return out;
}

const listed = (els) => els.slice(0, 6).map((e) => `${e.index} (${e.label})`).join(", ") + (els.length > 6 ? ", …" : "");

// The index for a string target in `dump` (see the head of this file); throws when there is none
// or the name is ambiguous.
export function findElement(dump, target) {
  const want = String(target).trim();
  const els = axElements(dump);
  const byId = els.filter((e) => e.id === want);
  if (byId.length === 1) return byId[0].index;
  if (byId.length > 1) throw new Error(`element target "${want}" is the ID of ${byId.length} elements: ${listed(byId)}; click one by its index`);
  const byName = els.filter((e) => e.text === want);
  if (byName.length === 1) return byName[0].index;
  if (byName.length > 1) throw new Error(`element target "${want}" names ${byName.length} elements: ${listed(byName)}; click one by its index`);
  if (/^\d+$/.test(want) && els.some((e) => e.index === Number(want))) return Number(want);
  throw new Error(`no element "${want}" in the app's tree: give the number that starts the element's line (its index), its exact ID or name, or [x, y]`);
}

// Per plan: (target) => the target the executor takes. Numbers and [x, y] pass unchanged; a string
// is found in the app's tree, read once (x.ax) when the first string target is met. The helper
// keeps the indices of its last read, so the read and the click agree.
export function elementTargets(x, app) {
  let dump = null;
  return async (target) => {
    if (typeof target !== "string") return target;
    if (dump === null) {
      if (!x.ax) throw new Error(`element target "${target}": this executor cannot read the app's tree; give the element's index or [x, y]`);
      dump = await x.ax(app);
    }
    return findElement(dump, target);
  };
}
