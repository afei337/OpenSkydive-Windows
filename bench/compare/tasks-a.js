// Comparison tasks, part one: Calculator (keys and AX index clicks), TextEdit (Chinese, emoji and
// multi-line text), Notes (a new note), Finder (navigate, then scroll a long list).
// Each task: setup() opens what it needs in the background, run(x, s) sends executor operations
// only, check(s) reads the result back on its own (AppleScript or the AX API), cleanup(x, s)
// restores the app state. `guard` names an app the person may be using: the task is skipped while
// that app is frontmost, so background keys never land in their typing.
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { axIndex } from "./backends.js";
import { SCRATCH, axFind, openBackground, until } from "./apps.js";
import { applescript, asq, axDump } from "./osa.js";

const CALC = "com.apple.calculator";
const display = async () => (await axFind(CALC, (e) => e.role === "AXStaticText" && e.desc === "Edit field"))?.value ?? null;
const calcCheck = (want) => async () => {
  const v = await until(async () => ((await display()) === want ? want : null), 3000);
  return { ok: v === want, detail: `display ${v ?? await display()}` };
};

const TE = "com.apple.TextEdit";
const TE_FILE = "bench-textedit.txt";
const TE_TEXT = "你好，世界 🚀\n第二行 line two\n第三行 ✅ émoji 👩‍💻";
const teDoc = `(first document whose name is ${asq(TE_FILE)})`;

const NOTES = "com.apple.Notes";
const FINDER = "com.apple.finder";

// A folder of 150 empty files, for navigation and a list long enough to scroll.
export function longFolder() {
  const dir = join(SCRATCH, "tree");
  mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= 150; i++) writeFileSync(join(dir, `file-${String(i).padStart(3, "0")}.txt`), "");
  return dir;
}

// Closes every Finder window showing path. A setup whose `make new Finder window` errors after the
// window opened has no id to clean up; such leftovers pile up across reps, and the Finder readback
// (an AX dump that walks every window) then outruns its 20 s limit for every tool.
export function closeFinderWindowsAt(path) {
  const want = `${realpathSync(path).replace(/\/$/, "")}/`;
  return applescript(`tell application id ${asq(FINDER)}
    repeat with i from (count Finder windows) to 1 by -1
      try
        if POSIX path of (target of Finder window i as alias) is ${asq(want)} then close Finder window i
      end try
    end repeat
  end tell`);
}

// A new Finder window on path in list view (made by Apple event, so Finder is not activated); its id.
// Leftover windows on the same path are closed first, and again when the setup itself fails.
export async function finderWindow(path) {
  await closeFinderWindowsAt(path);
  try {
    const id = await applescript(`tell application id ${asq(FINDER)}
      set w to make new Finder window to (POSIX file ${asq(path)} as alias)
      set current view of w to list view
      return id of w
    end tell`);
    await until(async () => (await axDump(FINDER, 1)).length > 0);
    return id;
  } catch (e) {
    await closeFinderWindowsAt(path).catch(() => {});
    throw e;
  }
}

export const closeFinderWindow = (id) => applescript(`tell application id ${asq(FINDER)} to close Finder window id ${id}`);

export const TASKS_A = [
  {
    name: "calculator-keys",
    app: CALC,
    what: "Escape, type 12+30=, display reads 42",
    setup: () => openBackground(CALC),
    async run(x) { await x.key(CALC, "Escape"); await x.type(CALC, "12+30="); },
    check: calcCheck("42"),
    async cleanup(x) { await x.key(CALC, "Escape"); },
  },
  {
    name: "calculator-ax-clicks",
    app: CALC,
    what: "AX index clicks AC 7 × 6 =, display reads 42",
    setup: () => openBackground(CALC),
    async run(x) {
      const t = await x.ax(CALC);
      const ids = [/ID: (AllClear|Clear)\b/, /ID: Seven\b/, /^button (Multiply\b|.*ID: Multiply\b)/, /ID: Six\b/, /^button (Equals\b|.*ID: Equals\b)/].map((re) => axIndex(t, re));
      if (ids.includes(null)) throw new Error(`calculator buttons not found in the AX text: ${ids}`);
      for (const i of ids) await x.click(CALC, i);
    },
    check: calcCheck("42"),
    async cleanup(x) { await x.key(CALC, "Escape"); },
  },
  {
    name: "textedit-unicode",
    app: TE,
    what: "type Chinese, emoji and three lines into an empty document; AppleScript reads the text",
    async setup() {
      const path = join(SCRATCH, TE_FILE);
      writeFileSync(path, "");
      await openBackground(TE, [path]);
      // TextEdit may already have other windows: wait for this document, then the executor's
      // keys go to it as TextEdit's main window.
      const open = await until(() => applescript(`tell application id ${asq(TE)} to exists ${teDoc}`).then((r) => r === "true"), 8000);
      if (!open) throw new Error(`TextEdit did not open ${TE_FILE}`);
      return { path };
    },
    async run(x) { await x.type(TE, TE_TEXT); },
    async check() {
      const got = await until(async () => {
        const t = await applescript(`tell application id ${asq(TE)} to get text of ${teDoc}`);
        return t === TE_TEXT ? t : null;
      }, 3000);
      const t = got ?? await applescript(`tell application id ${asq(TE)} to get text of ${teDoc}`).catch((e) => e.message);
      return { ok: got === TE_TEXT, detail: JSON.stringify(t).slice(0, 120) };
    },
    async cleanup() { await applescript(`tell application id ${asq(TE)} to close ${teDoc} saving no`); },
  },
  {
    name: "notes-new-note",
    app: NOTES,
    guard: NOTES,
    what: "Cmd-N, type a titled note; AppleScript finds it with its body",
    setup: () => ({ title: `OSD bench ${Date.now()}` }),
    async run(x, s) { await x.key(NOTES, "super+n"); await x.type(NOTES, `${s.title}\n测试正文 body ✅`); },
    async check(s) {
      const q = `tell application id ${asq(NOTES)} to get plaintext of notes whose name is ${asq(s.title)}`;
      const body = await until(async () => { const t = await applescript(q); return t.includes("测试正文") ? t : null; }, 8000);
      return { ok: !!body, detail: JSON.stringify(body ?? await applescript(q).catch((e) => e.message)).slice(0, 120) };
    },
    async cleanup(x, s) {
      await applescript(`tell application id ${asq(NOTES)} to delete (notes whose name is ${asq(s.title)})`);
    },
  },
  {
    name: "finder-navigate",
    app: FINDER,
    guard: FINDER,
    what: "Go to Folder (Cmd-Shift-G), type a path, Return; AppleScript reads the window's target",
    async setup() { return { id: await finderWindow(SCRATCH), dir: longFolder() }; },
    async run(x, s) {
      await x.key(FINDER, "super+shift+g");
      await new Promise((r) => setTimeout(r, 600));
      await x.type(FINDER, s.dir);
      await x.key(FINDER, "Return");
    },
    async check(s) {
      const q = `tell application id ${asq(FINDER)} to get POSIX path of (target of Finder window id ${s.id} as alias)`;
      const want = s.dir.replace(/^\/private/, "");
      const got = await until(async () => { const p = (await applescript(q)).replace(/^\/private/, "").replace(/\/$/, ""); return p === want ? p : null; }, 4000);
      return { ok: !!got, detail: got ?? await applescript(q).catch((e) => e.message) };
    },
    cleanup: (x, s) => closeFinderWindow(s.id),
  },
];
