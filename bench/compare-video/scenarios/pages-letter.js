// pages-letter: write a short letter to Alex in a new Pages document, inviting them to Friday's demo
// at 3 PM. Replaces mail-draft (Mail shows the user's own inbox on screen). Readback: an open Pages
// document, new since setup, whose body text names "Alex", "Friday" and the hour 3, on at least two
// non-empty lines. Setup opens one blank document so Pages never shows its document chooser (the
// open panel lists the user's recent documents); the tool may write there or make another one.
// Reset closes every new document without saving and deletes any file the take saved.
import { readdirSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ROOT, applescript, asq, clearState, ensureRoot, fail, isRunning, loadState, pass, quitIfNew, saveState, sh, sleep } from "./lib.js";

const ID = "pages-letter";
const PAGES = "com.apple.Pages";
// Where a take could save a .pages file: Pages' iCloud folder, the Desktop, Documents, osd-compare.
const SAVE_DIRS = [join(homedir(), "Library", "Mobile Documents", "com~apple~Pages", "Documents"),
  join(homedir(), "Desktop"), join(homedir(), "Documents"), ROOT];
const tell = (body, ms = 15000) => applescript(`tell application id ${asq(PAGES)}\n${body}\nend tell`, ms);
const SEP = "\u001e";

// Open documents as {id, name, path, text}. Pages' document id is stable while it stays open.
async function documents() {
  const out = await tell(`set out to {}
    repeat with d in documents
      set p to ""
      try
        set p to POSIX path of (file of d as alias)
      end try
      set end of out to (id of d as text) & tab & (name of d) & tab & p & tab & (body text of d)
    end repeat
    set AppleScript's text item delimiters to ${asq(SEP)}
    return out as text`, 20000);
  return out ? out.split(SEP).map((s) => { const [id, name, path, ...t] = s.split("\t"); return { id, name, path, text: t.join("\t") }; }) : [];
}

// Pages' open panel (the document chooser) is a window whose title is no open document's name
// (an untitled document has no AXDocument either, so that attribute cannot tell them apart).
const closeChooser = () => applescript(`tell application id ${asq(PAGES)} to set names to name of every document
  tell application "System Events" to tell process "Pages"
    repeat with w in (every window)
      try
        if names does not contain (name of w) then click (first button of w whose subrole is "AXCloseButton")
      end try
    end repeat
  end tell`).catch(() => {});

// .pages files (packages or flat files) born since t0 in the save folders, not recursing.
function savedSince(t0) {
  const out = [];
  for (const dir of SAVE_DIRS) {
    let names = [];
    try { names = readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (!n.toLowerCase().endsWith(".pages")) continue;
      const p = join(dir, n);
      try { if (statSync(p).birthtimeMs >= t0) out.push(p); } catch { /* gone */ }
    }
  }
  return out;
}

const lines = (t) => t.split(/\r?\n|\r|\u2028|\u2029/).filter((l) => l.trim());
function letterOk(text) {
  const miss = [];
  if (!/\balex\b/i.test(text)) miss.push("Alex");
  if (!/\bfriday\b/i.test(text)) miss.push("Friday");
  if (!/\b3\b|\bthree\b/i.test(text)) miss.push("3");
  if (lines(text).length < 2) miss.push("two lines");
  return miss;
}

export default {
  id: ID,
  apps: [PAGES],
  instruction: "Create a new Pages document and write a short letter to Alex inviting them to Friday's demo at 3 PM.",
  async setup() {
    ensureRoot();
    const running = await isRunning(PAGES);
    if (!running) { await sh("open", ["-g", "-b", PAGES]); await sleep(3000); }
    const before = (await documents()).map((d) => d.id);
    const blank = await tell(`set d to make new document
      return id of d as text`, 30000);
    await sleep(800);
    await closeChooser();
    saveState(ID, { pages: running, before, blank, t0: Date.now() - 1000 });
  },
  async readback() {
    const st = loadState(ID);
    if (!st) return fail("no setup state");
    let docs;
    try { docs = (await documents()).filter((d) => !st.before.includes(d.id)); } catch (e) { return fail(`Pages not readable: ${e.message.slice(0, 120)}`); }
    if (!docs.length) return fail("no new Pages document open");
    for (const d of docs) if (!letterOk(d.text).length) return pass(`${d.name}: ${lines(d.text).length} lines naming Alex, Friday and 3`);
    return fail(docs.map((d) => `${d.name} lacks ${letterOk(d.text).join(", ")}`).join("; "));
  },
  async reset() {
    const st = loadState(ID) ?? { pages: true, before: [], t0: Date.now() };
    const saved = new Set(savedSince(st.t0));
    for (const d of await documents().catch(() => [])) {
      if (st.before.includes(d.id)) continue;
      if (d.path) saved.add(d.path.replace(/\/$/, ""));
      await tell(`close (first document whose id is ${asq(d.id)}) saving no`).catch(() => {});
    }
    await closeChooser();
    // Only .pages files born since setup are deleted, never an older document the take opened.
    for (const p of saved) {
      try { if (p.toLowerCase().endsWith(".pages") && statSync(p).birthtimeMs >= st.t0) rmSync(p, { recursive: true, force: true }); } catch { /* gone */ }
    }
    await quitIfNew(PAGES, st.pages);
    clearState(ID);
  },
  async solve() {
    const st = loadState(ID);
    // Saves the letter too, so verify also proves that reset deletes a file the take saved.
    await tell(`set d to first document whose id is ${asq(st.blank)}
      set body text of d to "Dear Alex," & return & return & "Please join us for the demo on Friday at 3 PM." & return & return & "Best regards"
      save d in POSIX file ${asq(join(ROOT, "letter.pages"))}`, 30000);
  },
};
