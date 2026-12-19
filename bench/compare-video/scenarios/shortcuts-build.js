// shortcuts-build: create a shortcut named "Say Hello" that shows the text Hello. Readback, from the
// Shortcuts database read-only: a live (not deleted) shortcut of that name whose actions include a
// show action (Show Result, Show Alert or Show Notification) and the text "Hello".
// Reset deletes that shortcut only. Shortcuts' AppleScript `delete` hangs (macOS 27), so reset takes
// focus once: it clicks the tile, sends Command-Delete and presses Delete only when the
// confirmation names "Say Hello"; any other text gets Cancel.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { applescript, axDump, axPress, clearState, fail, focusTake, isRunning, loadState, pass, quitIfNew, saveState, sh, sleep, until } from "./lib.js";

const ID = "shortcuts-build";
const APP = "com.apple.shortcuts";
const NAME = "Say Hello";
const DB = join(homedir(), "Library", "Shortcuts", "Shortcuts.sqlite");
const SHOW = /is\.workflow\.actions\.(showresult|alert|notification)/;

// Live shortcuts named NAME with their action blobs decoded to latin1 text.
async function live() {
  const out = await sh("sqlite3", ["-readonly", "-separator", "\t", DB,
    `select s.Z_PK, hex(a.ZDATA) from ZSHORTCUT s left join ZSHORTCUTACTIONS a on a.Z_PK = s.ZACTIONS where s.ZNAME = '${NAME}' and coalesce(s.ZTOMBSTONED, 0) = 0`]);
  return out ? out.split("\n").map((l) => { const [pk, hex] = l.split("\t"); return { pk, actions: Buffer.from(hex || "", "hex").toString("latin1") }; }) : [];
}

const SE = (body) => applescript(`tell application "System Events" to tell (first process whose bundle identifier is "${APP}")\n${body}\nend tell`);

async function deleteOne() {
  // Close an editor window or a "Hello" result panel the take left, without focus.
  await SE(`repeat with w in (every window whose name is "${NAME}")
      click (first button of w whose subrole is "AXCloseButton")
    end repeat`).catch(() => {});
  await applescript(`tell application "System Events" to tell (first process whose name is "ShortcutsViewService")
      repeat with w in windows
        click button 2 of group 1 of w
      end repeat
    end tell`).catch(() => {});
  await focusTake(APP, async () => {
    // Find the tile in front. Its AX label is the name, or "Play, <name>" once it was hovered or
    // selected; only the whole tile is wider than 80 pt, so the small play button never matches.
    const tile = await until(async () => (await axDump(APP, 4000)).find((e) => e.role === "AXButton" && (e.desc === NAME || e.desc?.endsWith(`, ${NAME}`)) && e.size?.[0] > 80 && e.pos), 4000, 300);
    if (!tile) throw new Error(`no "${NAME}" tile in the Shortcuts library window`);
    const [x, y] = [Math.round(tile.pos[0] + tile.size[0] / 2), Math.round(tile.pos[1] + tile.size[1] / 2)];
    const sheets = () => SE(`count sheets of window "All Shortcuts"`).then(Number).catch(() => 0);
    for (let i = 0; i < 2 && !(await sheets()); i++) {
      await sh("cliclick", [`c:${x},${y}`]);
      await sleep(700);
      // One key event with the Command flag: separate cliclick modifier presses raised the system
      // "enable Dictation?" prompt.
      await applescript(`tell application "System Events" to key code 51 using command down`);
      await until(sheets, 3000, 250);
    }
    if (!(await sheets())) throw new Error("no delete confirmation appeared");
    // The confirmation's text, read from the AX elements inside the sheet only (the tile's own
    // label also holds the name).
    const els = await axDump(APP, 4000);
    const at = els.findIndex((e) => e.role === "AXSheet");
    const inside = [];
    for (let j = at + 1; at >= 0 && j < els.length && els[j].d > els[at].d; j++) inside.push(els[j].value, els[j].title, els[j].desc);
    const sheet = inside.filter(Boolean).join(" ");
    const named = sheet.includes(NAME);
    await SE(`click button "${named ? "Delete" : "Cancel"}" of sheet 1 of window "All Shortcuts"`);
    if (!named) throw new Error(`confirmation did not name "${NAME}" (${sheet.slice(0, 120)}); cancelled`);
  });
}

export default {
  id: ID,
  apps: [APP],
  instruction: "Create a shortcut named 'Say Hello' that shows the text Hello.",
  async setup() {
    saveState(ID, { running: await isRunning(APP) });
  },
  async readback() {
    const list = await live();
    if (!list.length) return fail(`no shortcut named "${NAME}"`);
    const good = list.find((s) => SHOW.test(s.actions) && s.actions.includes("Hello"));
    if (good) return pass(`"${NAME}" shows Hello (${good.actions.match(SHOW)[0]})`);
    return fail(`"${NAME}" exists but has no show action with Hello`);
  },
  async reset() {
    for (let i = 0; i < 3 && (await live()).length; i++) {
      await deleteOne();
      await until(async () => (await live()).length === 0 || null, 5000, 300);
    }
    if ((await live()).length) throw new Error(`"${NAME}" still exists after reset`);
    await quitIfNew(APP, loadState(ID)?.running ?? true);
    clearState(ID);
  },
  // Reference solution: build the shortcut file, sign it, import it and press "Add Shortcut" by AX.
  async solve() {
    const dir = mkdtempSync(join(tmpdir(), "osd-shortcut-"));
    try {
      const plist = { WFWorkflowActions: [{ WFWorkflowActionIdentifier: "is.workflow.actions.showresult", WFWorkflowActionParameters: { Text: "Hello" } }],
        WFWorkflowClientVersion: "2607", WFWorkflowMinimumClientVersion: 900, WFWorkflowMinimumClientVersionString: "900",
        WFWorkflowIcon: { WFWorkflowIconStartColor: 4282601983, WFWorkflowIconGlyphNumber: 59511 }, WFWorkflowImportQuestions: [],
        WFWorkflowInputContentItemClasses: [], WFWorkflowTypes: [], WFWorkflowOutputContentItemClasses: [] };
      writeFileSync(join(dir, "raw.json"), JSON.stringify(plist));
      await sh("plutil", ["-convert", "binary1", "-o", join(dir, "unsigned.shortcut"), join(dir, "raw.json")]);
      const signed = join(dir, `${NAME}.shortcut`);
      await sh("shortcuts", ["sign", "--mode", "anyone", "--input", join(dir, "unsigned.shortcut"), "--output", signed], { timeoutMs: 90000 });
      await sh("open", ["-g", signed]);
      const added = await until(() => axPress(APP, "Add Shortcut"), 15000, 500);
      if (!added) throw new Error("no Add Shortcut button appeared");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
};
