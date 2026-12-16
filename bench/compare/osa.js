// osascript helpers for the comparison harness. Every readback runs in its own osascript process,
// never through the executor under test, so a task's success never rests on the executor's own "ok".
// None of these activate an app: AppleScript commands go to the app as Apple events, and the JXA
// Accessibility walk only reads attributes (or presses an element when a cleanup asks for it).
import { execFile } from "node:child_process";

function osa(args, timeoutMs) {
  return new Promise((ok, fail) => {
    execFile("osascript", args, { timeout: timeoutMs, maxBuffer: 16 << 20 }, (err, out, errOut) => {
      if (err) return fail(new Error(`osascript: ${(errOut || err.message).trim().slice(0, 400)}`));
      ok(out.replace(/\n$/, ""));
    });
  });
}

export const applescript = (src, timeoutMs = 15000) => osa(["-e", src], timeoutMs);
export const jxa = (src, argv = [], timeoutMs = 15000) => osa(["-l", "JavaScript", "-e", src, ...argv], timeoutMs);

// AppleScript string literal.
export const asq = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

const AX_DUMP = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function run(argv) {
  const [want, maxN] = [argv[0], Number(argv[1] || 2500)];
  let pid = 0;
  const byId = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(want);
  if (byId.count > 0) pid = byId.objectAtIndex(0).processIdentifier;
  if (!pid) return "[]";
  const get = (el, n) => { const r = Ref(); return $.AXUIElementCopyAttributeValue(el, $(n), r) === 0 ? r[0] : null; };
  const str = (el, n) => { const v = get(el, n); if (!v) return undefined; const u = ObjC.unwrap(ObjC.castRefToObject(v));
    return typeof u === "string" ? u : typeof u === "number" || typeof u === "boolean" ? String(u) : undefined; };
  const nums = (el, n) => { const v = get(el, n); if (!v) return undefined;
    return (ObjC.unwrap(ObjC.castRefToObject(v).description).match(/-?\\d+(\\.\\d+)?/g) || []).slice(-2).map(Number); };
  const wins = get($.AXUIElementCreateApplication(pid), "AXWindows"); if (!wins) return "[]";
  const W = ObjC.castRefToObject(wins); const out = []; const stack = [];
  for (let i = W.count - 1; i >= 0; i--) stack.push([W.objectAtIndex(i), 0, i]);
  while (stack.length && out.length < maxN) {
    const [el, d, w] = stack.pop();
    out.push({ w, d, role: str(el, "AXRole"), sub: str(el, "AXSubrole"), title: str(el, "AXTitle"), desc: str(el, "AXDescription"),
      id: str(el, "AXIdentifier"), value: str(el, "AXValue"), pos: nums(el, "AXPosition"), size: nums(el, "AXSize"),
      orient: str(el, "AXOrientation") });
    const k = get(el, "AXChildren"); if (!k || d > 25) continue;
    const K = ObjC.castRefToObject(k); for (let i = K.count - 1; i >= 0; i--) stack.push([K.objectAtIndex(i), d + 1, w]);
  }
  return JSON.stringify(out);
}`;

// Flat list of the app's window elements (depth-first, window index w, depth d) with role,
// subrole, title, description, identifier, value, position and size in global screen points.
// An app that is busy answers AXWindows with an error now and then: an empty dump is retried twice.
export async function axDump(bundleId, max = 2500, timeoutMs = 20000) {
  for (let i = 0; ; i++) {
    const list = JSON.parse(await jxa(AX_DUMP, [bundleId, String(max)], timeoutMs));
    if (list.length || i >= 2) return list;
    await new Promise((r) => setTimeout(r, 250));
  }
}

