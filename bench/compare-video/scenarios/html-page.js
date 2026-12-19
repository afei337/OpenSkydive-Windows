// html-page: write an HTML page in TextEdit, save it as osd-compare/fish.html, open it in Safari.
// Readback: the file exists, holds a real heading element (h1-h3) whose text is "Fish facts" and
// at least three <li> items (escaped "&lt;h1&gt;" text from a rich-text save does not count), and a
// Safari tab shows file:///.../osd-compare/fish.html.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, applescript, asq, clearState, ensureRoot, fail, isRunning, loadState, pass, quitIfNew, saveState, sh } from "./lib.js";

const ID = "html-page";
const TE = "com.apple.TextEdit";
const SAFARI = "com.apple.Safari";
const FILE = join(ROOT, "fish.html");

const safariUrls = () => applescript(`tell application id ${asq(SAFARI)}
  set out to {}
  repeat with w in windows
    repeat with t in tabs of w
      set end of out to (URL of t as text)
    end repeat
  end repeat
  set AppleScript's text item delimiters to linefeed
  return out as text
end tell`).then((s) => s.split("\n").filter(Boolean)).catch(() => []);
const teDocs = () => applescript(`tell application id ${asq(TE)} to get name of every document`).then((s) => (s ? s.split(", ") : [])).catch(() => []);
const isFish = (u) => /^file:\/\/.*\/osd-compare\/fish\.html$/i.test(decodeURI(u));

async function closeFishTabs() {
  await applescript(`tell application id ${asq(SAFARI)}
    repeat with w in (every window)
      repeat with t in (reverse of (tabs of w as list))
        if (URL of t as text) ends with "/osd-compare/fish.html" then close t
      end repeat
    end repeat
  end tell`).catch(() => {});
}

// A running Safari's Start Page shows the user's Favourites and Privacy Report, and park() would
// move it into the recorded region: setup closes empty Start Page windows and parks a blank one;
// reset closes the blank window and opens the same number of Start Pages again.
async function blankSafari() {
  return Number(await applescript(`tell application id ${asq(SAFARI)}
    set n to 0
    repeat with w in (every window)
      if (name of w) is "Start Page" and (count of tabs of w) is 1 then
        close w
        set n to n + 1
      end if
    end repeat
    make new document with properties {URL:"about:blank"}
    return n
  end tell`).catch(() => 0)) || 0;
}
async function unblankSafari(startPages) {
  await applescript(`tell application id ${asq(SAFARI)}
    repeat with w in (every window)
      if (URL of current tab of w as text) is "about:blank" and (count of tabs of w) is 1 then close w
    end repeat
    repeat ${startPages} times
      make new document
    end repeat
  end tell`).catch(() => {});
}

export default {
  id: ID,
  apps: [TE, SAFARI],
  instruction: "In TextEdit, write a small HTML page with a heading 'Fish facts' and three bullet points, save it as fish.html in the osd-compare folder on the Desktop, then open it in Safari.",
  async setup() {
    ensureRoot();
    rmSync(FILE, { force: true });
    await closeFishTabs();
    const safari = await isRunning(SAFARI);
    const startPages = safari ? await blankSafari() : 0;
    saveState(ID, { te: await isRunning(TE), safari, docs: await teDocs(), blank: safari, startPages });
  },
  async readback() {
    if (!existsSync(FILE)) return fail("fish.html not saved");
    const html = readFileSync(FILE, "utf8");
    const heading = [...html.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => m[2].replace(/<[^>]+>/g, "").trim());
    const items = (html.match(/<li\b/gi) || []).length;
    const problems = [];
    if (!heading.some((h) => /^fish facts$/i.test(h))) problems.push(`no heading "Fish facts" (${heading.join(" | ") || "no h1-h3"})`);
    if (items < 3) problems.push(`${items} <li>`);
    const urls = await safariUrls();
    if (!urls.some(isFish)) problems.push("not open in Safari");
    return problems.length ? fail(problems.join("; ")) : pass(`heading Fish facts, ${items} items, open in Safari`);
  },
  async reset() {
    const st = loadState(ID) ?? { te: true, safari: true, docs: [] };
    await closeFishTabs();
    // Close only the TextEdit documents the take made (fish.html or a new Untitled), never saving.
    for (const name of await teDocs()) {
      if (st.docs.includes(name) && name !== "fish.html") continue;
      await applescript(`tell application id ${asq(TE)} to close (every document whose name is ${asq(name)}) saving no`).catch(() => {});
    }
    rmSync(FILE, { force: true });
    if (st.blank) await unblankSafari(st.startPages ?? 0);
    await quitIfNew(TE, st.te);
    await quitIfNew(SAFARI, st.safari);
    clearState(ID);
  },
  async solve() {
    writeFileSync(FILE, "<!DOCTYPE html>\n<html><body>\n<h1>Fish facts</h1>\n<ul>\n<li>Fish breathe through gills.</li>\n<li>Some fish can glow.</li>\n<li>Sharks never stop growing teeth.</li>\n</ul>\n</body></html>\n");
    await sh("open", ["-g", "-b", SAFARI, FILE]);
  },
};
