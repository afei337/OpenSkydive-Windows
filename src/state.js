// The AX state an act returns after its plan. The whole tree of a busy window (剪映: ~345 elements,
// about 1 s to read and 23 KB of text) costs the agent time to read and the service time to dump,
// so the agent may ask for none, or for only the lines it will check.
//   undefined | "full"  the tree, cut at MAX_CHARS
//   "none"              nothing (no tree is read)
//   "a|b|c"             the window line plus the tree lines containing any of the substrings
export const MAX_CHARS = 12000;

export function filterState(tree, pattern) {
  const wants = String(pattern).split("|").map((w) => w.trim().toLowerCase()).filter(Boolean);
  const lines = String(tree).split("\n");
  const hits = lines.slice(1).filter((l) => wants.some((w) => l.toLowerCase().includes(w))).map((l) => l.trim());
  return [lines[0], ...(hits.length ? hits : [`(no line contains ${wants.join(" or ")})`])].join("\n");
}

export async function stateFor(x, app, mode, fresh = null) {
  if (mode === "none") return "";
  let tree = fresh;
  if (tree == null) {
    try { tree = await x.ax(app); } catch (e) { return `AX state unavailable: ${e.message}`; }
  }
  return !mode || mode === "full" ? tree.slice(0, MAX_CHARS) : filterState(tree, mode).slice(0, MAX_CHARS);
}
