// Comparison tasks, part two: System Settings (read a pane), Preview (zoom), Stocks (a Catalyst
// app), Cursor (an Electron app, in its own throwaway profile), Freeform (drag a sticky note),
// Finder (scroll a long list). Same shape as tasks-a.js.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { axIndex } from "./backends.js";
import { SCRATCH, axFind, isRunning, openBackground, quitIfStarted, run, sleep, until } from "./apps.js";
import { applescript, asq, axDump } from "./osa.js";
import { closeFinderWindow, finderWindow, longFolder } from "./tasks-a.js";

const SETTINGS = "com.apple.systempreferences";
const PREVIEW = "com.apple.Preview";
const STOCKS = "com.apple.stocks";
const CURSOR = "com.todesktop.230313mzl4w4u92";
const FREEFORM = "com.apple.freeform";
const FINDER = "com.apple.finder";

const previewImage = async () => (await axFind(PREVIEW, (e) => e.role === "AXImage" && e.size?.[0] > 10))?.size ?? null;
const stickies = async () => (await axDump(FREEFORM, 600)).filter((e) => e.role === "AXLayoutItem" && e.desc === "sticky note");
const verticalBar = async () => (await axDump(FINDER, 6000)).filter((e) => e.w === 0 && e.role === "AXScrollBar" && e.orient === "AXVerticalOrientation").at(-1);

// Global screen point -> pixel of the last frame the executor captured of app.
async function toPixels(x, app, point) {
  if (!x.lastSize(app)) await x.frame(app);
  const size = x.lastSize(app);
  const win = await x.windowFrame(app);
  if (!win) throw new Error(`no window frame for ${app}`);
  // The executor's frame must be the window whose frame we map against, or pixels mean nothing.
  if (Math.abs(size.width / size.height - win.width / win.height) > 0.02) {
    throw new Error(`the executor's frame (${size.width}x${size.height}) is not the main window (${win.width}x${win.height} points)`);
  }
  const s = size.width / win.width;
  return [Math.round((point[0] - win.x) * s), Math.round((point[1] - win.y) * s)];
}

export const TASKS_B = [
  {
    name: "settings-read-pane",
    app: SETTINGS,
    proc: "System Settings.app",
    what: "AX text of the About pane holds the macOS version (sw_vers) and chip (sysctl)",
    async setup() {
      const was = await isRunning(SETTINGS);
      await run("open", ["-g", "x-apple.systempreferences:com.apple.SystemProfiler.AboutExtension"]);
      await until(async () => (await axFind(SETTINGS, (e) => e.role === "AXWindow" && e.title === "About", 50)), 15000, 300);
      return { was, version: await run("sw_vers", ["-productVersion"]), chip: await run("sysctl", ["-n", "machdep.cpu.brand_string"]) };
    },
    run: (x) => x.ax(SETTINGS),
    async check(s, text) {
      const ok = typeof text === "string" && text.includes(`Version ${s.version}`) && text.includes(s.chip);
      return { ok, detail: `wants "Version ${s.version}" and "${s.chip}" in ${text?.length ?? 0} chars` };
    },
    cleanup: (x, s) => quitIfStarted(SETTINGS, s.was),
  },
  {
    name: "preview-zoom",
    app: PREVIEW,
    what: "two AX clicks on zoom in; the image element grows",
    async setup() {
      const was = await isRunning(PREVIEW);
      const png = join(SCRATCH, "bench.png");
      if (!existsSync(png)) await run("sips", ["-s", "format", "png", "/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericApplicationIcon.icns", "--out", png]);
      await openBackground(PREVIEW, [png]);
      return { was, before: await until(previewImage, 5000) };
    },
    async run(x) {
      const i = axIndex(await x.ax(PREVIEW), /^button Description: zoom in\b/);
      if (i === null) throw new Error("no zoom in button in the AX text");
      await x.click(PREVIEW, i);
      await x.click(PREVIEW, i);
    },
    async check(s) {
      const after = await until(async () => { const z = await previewImage(); return z && z[0] > s.before[0] * 1.2 ? z : null; }, 3000);
      return { ok: !!after, detail: `image ${s.before} -> ${after ?? await previewImage()}` };
    },
    async cleanup(x, s) {
      await applescript(`tell application id ${asq(PREVIEW)} to close (every window whose name is "bench.png")`);
      await quitIfStarted(PREVIEW, s.was);
    },
  },
  {
    name: "stocks-catalyst-click",
    app: STOCKS,
    what: "AX click on the last stock in the list; that row turns selected (AX value) or its detail heading appears",
    async setup() { const was = await isRunning(STOCKS); await openBackground(STOCKS); return { was }; },
    async run(x, s) {
      const t = await x.ax(STOCKS);
      const row = /^\s*(\d+) (?:generic )?(?:element|group) (?:\(selected\) )?Description: (.+?), [A-Z.]+, Value:/;
      const lines = t.split("\n").filter((l) => row.test(l));
      const m = row.exec(lines.at(-1) ?? "");
      if (!m) throw new Error("no stock rows in the AX text");
      s.company = m[2];
      await x.click(STOCKS, Number(m[1]));
    },
    async check(s) {
      const heading = (e) => e.role === "AXHeading" && [e.title, e.desc, e.value].some((v) => v?.startsWith(s.company));
      const selected = (e) => e.desc?.startsWith(`${s.company}, `) && /^selected\b/.test(e.value ?? "");
      const got = await until(() => axFind(STOCKS, (e) => heading(e) || selected(e), 800), 4000);
      const row = await axFind(STOCKS, (e) => e.desc?.startsWith(`${s.company}, `), 800);
      return { ok: !!got, detail: got ? `"${s.company}" ${heading(got) ? "heading shown" : "row selected"}` : `"${s.company}" not selected (row value: ${row?.value?.slice(0, 40)})` };
    },
    async cleanup(x, s) {
      const i = axIndex(await x.ax(STOCKS), /^text .*Business News/);
      if (i !== null) await x.click(STOCKS, i);
      await quitIfStarted(STOCKS, s.was);
    },
  },
  {
    name: "cursor-electron-type",
    app: CURSOR,
    proc: "Cursor.app",
    what: "type Chinese, emoji and two lines into an open file, Cmd-S; the file on disk holds the text",
    async setup() {
      const file = join(SCRATCH, "bench-cursor.txt");
      writeFileSync(file, "");
      const profile = join(SCRATCH, "cursor-profile");
      const mine = (await run("pgrep", ["-f", profile]).catch(() => "")).length > 0;
      const others = (await run("pgrep", ["-f", "Cursor.app/Contents/MacOS/Cursor"]).catch(() => "")).split("\n").filter(Boolean).length;
      // Electron brings itself to the front when it starts, `open -g` or not (measured: Cursor stayed
      // frontmost for 8 s), so the harness never starts it: run --start-cursor once, by hand.
      if (!mine) throw new Error(others ? "skip: the person's own Cursor is running; the task only drives a throwaway profile"
        : "skip: the throwaway Cursor profile is not running (start it with run.js --start-cursor; Electron takes focus at launch)");
      await until(async () => (await axFind(CURSOR, (e) => e.role === "AXWindow" && e.title?.includes("bench-cursor.txt"), 30)), 30000, 500);
      await sleep(1500); // the editor reloads the emptied file
      return { file, text: "OSD bench 中文 🚀 line one\nline two ✅" };
    },
    async run(x, s) {
      // Focus may sit on the workbench (a notification or the screen-reader prompt takes it): click
      // the editor first, as a planner would.
      const i = axIndex(await x.ax(CURSOR), /^editor\b/);
      if (i !== null) await x.click(CURSOR, i).catch(() => {}); // a failed click stays in the op log
      // Native: the raw op keeps the helper's focusTaken / focusMs in the op log.
      if (typeof x.op === "function") {
        await x.op("type", { app: CURSOR, text: s.text }, 30000);
        await x.op("key", { app: CURSOR, key: "super+s" });
      } else {
        await x.type(CURSOR, s.text);
        await x.key(CURSOR, "super+s");
      }
    },
    async check(s) {
      const got = await until(() => { const t = readFileSync(s.file, "utf8"); return t === s.text ? t : null; }, 4000);
      return { ok: !!got, detail: JSON.stringify(got ?? readFileSync(s.file, "utf8")).slice(0, 100) };
    },
    async cleanup() { /* the throwaway profile stays open for the next run; run.js quits it at the end */ },
  },
  {
    name: "freeform-drag",
    app: FREEFORM,
    what: "drag a sticky note 150,80 points by frame pixels (one is inserted by AX click when the board has none); AX reads its new position",
    async setup() {
      const was = await isRunning(FREEFORM);
      await openBackground(FREEFORM);
      return { was };
    },
    async run(x, s) {
      // A background Freeform keeps every Edit command disabled (its canvas is not first responder),
      // so no backend can delete a note it inserted: reuse a note, insert one only on an empty board.
      if (!(await stickies()).length) {
        const insert = /^button (Insert Sticky Note\b|Description: Insert Sticky Note\b)/;
        const t = await x.ax(FREEFORM);
        // Never create a board: Freeform boards sync to the person's iCloud and a background Freeform
        // cannot delete one (File > Delete stays disabled). Without an open board the task is skipped.
        if (axIndex(t, insert) === null) throw new Error("skip: no Freeform board is open (the harness never creates one)");
        await x.click(FREEFORM, axIndex(t, insert));
      }
      const note = await until(async () => (await stickies())[0] ?? null, 3000);
      if (!note) throw new Error("no sticky note on the board (independent AX read)");
      s.from = note.pos;
      s.centre = [note.pos[0] + note.size[0] / 2, note.pos[1] + note.size[1] / 2];
      await x.frame(FREEFORM);
      await x.drag(FREEFORM, await toPixels(x, FREEFORM, s.centre), await toPixels(x, FREEFORM, [s.centre[0] + 150, s.centre[1] + 80]));
    },
    async check(s) {
      if (!s.from) return { ok: false, detail: "no note to drag" };
      const moved = (p) => p && Math.abs(p[0] - s.from[0] - 150) < 20 && Math.abs(p[1] - s.from[1] - 80) < 20;
      const got = await until(async () => (await stickies()).map((e) => e.pos).find(moved) ?? null, 3000);
      s.moved = !!got;
      return { ok: !!got, detail: `sticky ${s.from} -> ${got ?? (await stickies()).map((e) => e.pos).join(" ")}` };
    },
    async cleanup(x, s) {
      if (!s.moved) return;
      const back = [s.centre[0] + 150, s.centre[1] + 80];
      await x.drag(FREEFORM, await toPixels(x, FREEFORM, back), await toPixels(x, FREEFORM, s.centre));
    },
  },
  {
    name: "finder-scroll-list",
    app: FINDER,
    guard: FINDER,
    what: "scroll the list view of a 150-file folder 3 pages (down from the top half, up from the bottom half: Finder restores a folder's position); the scroll bar value moves that way",
    async setup() {
      const id = await finderWindow(longFolder());
      const before = await until(verticalBar, 5000);
      const v = Number(before?.value ?? NaN);
      return { id, before: v, direction: v > 0.5 ? "up" : "down" };
    },
    async run(x, s) {
      const i = axIndex(await x.ax(FINDER), /^outline Description: list view\b/);
      if (i === null) throw new Error("no list view outline in the AX text");
      await x.scroll(FINDER, i, s.direction, 3);
    },
    async check(s) {
      const v = await until(async () => { const b = Number((await verticalBar())?.value); return (s.direction === "down" ? b > s.before + 0.05 : b < s.before - 0.05) ? b : null; }, 3000);
      return { ok: v !== null, detail: `scroll ${s.direction}: bar ${s.before} -> ${v ?? (await verticalBar())?.value}` };
    },
    cleanup: (x, s) => closeFinderWindow(s.id),
  },
];
