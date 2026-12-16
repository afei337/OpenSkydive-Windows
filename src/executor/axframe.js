// Element geometry for AX-index clicks: the computer-use runtime prints no element frames, so
// the element named by an AX line (identifier, description or title) is looked up through the
// macOS Accessibility API in JXA, and its centre returned in global screen points. Needs the
// service process to be trusted for Accessibility; when it is not, it returns null and never
// prompts (AXIsProcessTrusted does not ask).
import { execFile } from "node:child_process";

const JXA = "ObjC.import('AppKit'); ObjC.import('ApplicationServices');\nfunction run(argv) {\n  if (!$.AXIsProcessTrusted()) return \"null\";\n  const [app, q] = argv; const want = JSON.parse(q);\n  let apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(app);\n  let pid = Number(apps.count) > 0 ? apps.objectAtIndex(0).processIdentifier : 0;\n  if (!pid) { const all = $.NSWorkspace.sharedWorkspace.runningApplications; for (let i = 0; i < all.count; i++) { const a = all.objectAtIndex(i); if (ObjC.unwrap(a.localizedName) === app) pid = a.processIdentifier; } }\n  if (!pid) return \"null\";\n  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? r[0] : null; };\n  const s = (el, n) => { const v = get(el, n); if (!v) return \"\"; const o = ObjC.castRefToObject(v); const u = ObjC.unwrap(o); return typeof u === \"string\" ? u : \"\"; };\n  const nums = (el, n) => { const v = get(el, n); if (!v) return null; return (ObjC.unwrap(ObjC.castRefToObject(v).description).match(/-?\\d+(\\.\\d+)?/g) || []).slice(-2).map(Number); };\n  const wins = get($.AXUIElementCreateApplication(pid), \"AXWindows\"); if (!wins) return \"null\";\n  const stack = []; const W = ObjC.castRefToObject(wins); for (let i = W.count - 1; i >= 0; i--) stack.push([W.objectAtIndex(i), 0]);\n  let n = 0; let best = null;\n  while (stack.length && n < 600) {\n    const [el, d] = stack.pop(); n++;\n    const id = s(el, \"AXIdentifier\"), desc = s(el, \"AXDescription\"), title = s(el, \"AXTitle\");\n    const hit = (want.id && id === want.id) ? 3 : (want.text && (desc === want.text || title === want.text)) ? 2 : 0;\n    if (hit && (!best || hit > best.hit)) {\n      const p = nums(el, \"AXPosition\"), z = nums(el, \"AXSize\");\n      if (p && z) best = { hit, x: p[0] + z[0] / 2, y: p[1] + z[1] / 2, label: desc || title || id };\n      if (hit === 3) break;\n    }\n    const k = get(el, \"AXChildren\"); if (!k || d > 14) continue;\n    const K = ObjC.castRefToObject(k); for (let i = K.count - 1; i >= 0; i--) stack.push([K.objectAtIndex(i), d + 1]);\n  }\n  return JSON.stringify(best);\n}\n";

const ROLE_NOUNS = new Set(["button", "area", "group", "window", "bar", "field", "text", "menu", "item", "image", "checkbox", "slider", "tab", "link", "cell", "row", "table", "list", "outline", "toolbar", "splitter", "container", "popover", "sheet", "dialog", "heading", "label", "switch", "stepper", "indicator",
  // Windows UIA control types (docs/windows-executor.md): "edit", "check box", "data grid", "tree item".
  "edit", "pane", "document", "hyperlink", "custom", "separator", "spinner", "thumb", "tree", "box", "tip", "zoom", "calendar", "grid", "header"]);

// One AX line from observe, e.g. "17 button Description: 5, ID: Five" or "11 button Divide":
// identifier, candidate texts (description, else the title after the role) and a label.
export function parseAxLine(line) {
  const body = line.replace(/^\s*\d+\s+/, "");
  const [head, ...rest] = body.split(", ");
  const attrs = {};
  for (const part of [head, ...rest]) {
    const m = /(Description|ID|Value|Help): (.*)$/.exec(part);
    if (m) attrs[m[1]] = m[2];
  }
  const words = head.replace(/\s*\(.*?\)/g, "").split(" ").filter((w) => !w.includes(":"));
  // The role ends at its first role noun ("button", "scroll area", "minimise button"); the rest is the title.
  let end = words.findIndex((w) => ROLE_NOUNS.has(w));
  // Two-noun roles ("list item", "tab item", "tree item") end at the second noun.
  if (end >= 0 && ROLE_NOUNS.has(words[end + 1]) && words.length > end + 2) end++;
  const title = head.includes(":") || end < 0 ? "" : words.slice(end + 1).join(" ");
  const text = attrs.Description ?? title;
  return { id: attrs.ID, text: text || undefined, label: text || attrs.ID || words.join(" ") };
}

export function elementCentre(app, want, timeoutMs = 3000) {
  if (!want.id && !want.text) return Promise.resolve(null);
  return new Promise((ok) => {
    execFile("osascript", ["-l", "JavaScript", "-e", JXA, app, JSON.stringify(want)], { timeout: timeoutMs }, (err, out) => {
      if (err) return ok(null);
      try { const v = JSON.parse(out.trim()); ok(v ? { point: [v.x, v.y], label: v.label } : null); } catch { ok(null); }
    });
  });
}

// Whether this process (as macOS attributes it) may use the Accessibility API; never prompts.
// Cached for 30 s: /health may be polled often, and a grant takes effect only after a restart anyway.
let trusted = null;
export function axTrusted() {
  if (trusted && Date.now() - trusted.at < 30000) return trusted.value;
  trusted = { at: Date.now(), value: axProbe() };
  return trusted.value;
}

function axProbe() {
  return new Promise((ok) => execFile("osascript", ["-l", "JavaScript", "-e", 'ObjC.import("ApplicationServices"); $.AXIsProcessTrusted()'],
    { timeout: 3000 }, (e, out) => ok(!e && out.trim() === "true")));
}
