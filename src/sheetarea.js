// JXA that finds Excel's workbook area (the AXLayoutArea holding the grid and its headings) in its
// main window and prints its frame in global screen points as JSON, or "null". Reading AX needs the
// service's Accessibility grant; AXIsProcessTrusted never prompts.
export const AREA_JXA = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function run() {
  if (!$.AXIsProcessTrusted()) return "null";
  const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.microsoft.Excel");
  if (!apps.count) return "null";
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? r[0] : null; };
  const str = (el, n) => { const v = get(el, n); if (!v) return ""; const u = ObjC.unwrap(ObjC.castRefToObject(v)); return typeof u === "string" ? u : ""; };
  const nums = (el, n) => { const v = get(el, n); if (!v) return null; return (ObjC.unwrap(ObjC.castRefToObject(v).description).match(/-?\\d+(\\.\\d+)?/g) || []).slice(-2).map(Number); };
  const app = $.AXUIElementCreateApplication(apps.objectAtIndex(0).processIdentifier);
  // The window list (front window first); a bare AXMainWindow ref cannot be passed back to AX from JXA.
  const wins = get(app, "AXWindows");
  if (!wins || !ObjC.castRefToObject(wins).count) return "null";
  const win = ObjC.castRefToObject(wins).objectAtIndex(0);
  const stack = [[win, 0]];
  let n = 0;
  while (stack.length && n < 400) {
    const [el, d] = stack.pop(); n++;
    if (str(el, "AXRole") === "AXLayoutArea") {
      const p = nums(el, "AXPosition"), z = nums(el, "AXSize");
      if (p && z) return JSON.stringify({ x: p[0], y: p[1], width: z[0], height: z[1] });
    }
    const k = get(el, "AXChildren");
    if (!k || d > 6) continue;
    const K = ObjC.castRefToObject(k);
    for (let i = K.count - 1; i >= 0; i--) stack.push([K.objectAtIndex(i), d + 1]);
  }
  return "null";
}`;
