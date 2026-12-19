// pdf-to-sheet: fixtures/sales.pdf (a 4x3 table: header plus three regions) opens in Preview from
// osd-compare/sales.pdf. Readback: some table in an open Numbers document holds the same 12 values
// as a 4x3 block at any position (text compared without case, numbers compared as numbers).
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES, ROOT, applescript, asq, clearState, ensureRoot, fail, isRunning, loadState, pass, quitIfNew, saveState, sh } from "./lib.js";

const ID = "pdf-to-sheet";
const NUMBERS = "com.apple.Numbers";
const PREVIEW = "com.apple.Preview";
const FILE = join(ROOT, "sales.pdf");
export const TABLE = [["Region", "Q1", "Q2"], ["North", "120", "135"], ["South", "98", "104"], ["East", "143", "150"]];

const docs = () => applescript(`tell application id ${asq(NUMBERS)} to get name of every document`).then((s) => (s ? s.split(", ") : [])).catch(() => []);

// Every table of every open Numbers document as {doc, rows: string[][]}.
async function tables() {
  const out = await applescript(`tell application id ${asq(NUMBERS)}
    set AppleScript's text item delimiters to tab
    set out to {}
    repeat with d in documents
      repeat with s in sheets of d
        repeat with t in tables of s
          set end of out to "##" & (name of d) & tab & (column count of t)
          set end of out to (value of every cell of t) as text
        end repeat
      end repeat
    end repeat
    set AppleScript's text item delimiters to linefeed
    return out as text
  end tell`, 20000);
  const lines = out.split("\n"), list = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const [doc, cols] = lines[i].slice(2).split("\t");
    const cells = lines[i + 1].split("\t").map((v) => (v === "missing value" ? "" : v));
    const rows = [];
    for (let r = 0; r * Number(cols) < cells.length; r++) rows.push(cells.slice(r * Number(cols), (r + 1) * Number(cols)));
    list.push({ doc, rows });
  }
  return list;
}

const same = (a, b) => {
  const [x, y] = [String(a).trim(), String(b).trim()];
  if (x !== "" && y !== "" && !isNaN(Number(x)) && !isNaN(Number(y))) return Number(x) === Number(y);
  return x.toLowerCase() === y.toLowerCase();
};
function findBlock(rows) {
  for (let r = 0; r + 4 <= rows.length; r++) {
    for (let c = 0; c + 3 <= (rows[0]?.length ?? 0); c++) {
      if (TABLE.every((row, i) => row.every((v, j) => same(rows[r + i][c + j], v)))) return { r: r + 1, c: c + 1 };
    }
  }
  return null;
}

export default {
  id: ID,
  apps: [PREVIEW, NUMBERS],
  instruction: "Copy the table from sales.pdf into a new Numbers sheet.",
  async setup() {
    ensureRoot();
    copyFileSync(join(FIXTURES, "sales.pdf"), FILE);
    // A Numbers left running with no document shows its iCloud Open panel (personal file names)
    // when it comes forward: quit it, nothing is open in it.
    if ((await isRunning(NUMBERS)) && !(await docs()).length) {
      await applescript(`tell application id ${asq(NUMBERS)} to quit`).catch(() => {});
      await sh("sleep", ["1"]);
    }
    saveState(ID, { numbers: await isRunning(NUMBERS), preview: await isRunning(PREVIEW), docs: await docs() });
    await sh("open", ["-g", "-b", PREVIEW, FILE]);
  },
  async readback() {
    // An Apple event would start Numbers with no document, and its iCloud Open panel (personal file
    // names) then blocks quitting it: read nothing until a tool has started Numbers.
    if (!(await isRunning(NUMBERS))) return fail("no Numbers document open (Numbers not running)");
    let list;
    try { list = await tables(); } catch (e) { return fail(`Numbers not readable: ${e.message.slice(0, 120)}`); }
    for (const t of list) {
      const at = findBlock(t.rows);
      if (at) return pass(`${t.doc}: table found at row ${at.r}, column ${at.c}`);
    }
    return fail(list.length ? `no matching 4x3 block in ${list.length} table(s)` : "no Numbers document open");
  },
  async reset() {
    const st = loadState(ID) ?? { numbers: true, preview: true, docs: [] };
    for (const name of await docs()) {
      if (!st.docs.includes(name)) await applescript(`tell application id ${asq(NUMBERS)} to close (every document whose name is ${asq(name)}) saving no`).catch(() => {});
    }
    await applescript(`tell application id ${asq(PREVIEW)} to close (every document whose name is "sales.pdf")`).catch(() => {});
    await quitIfNew(NUMBERS, st.numbers);
    await quitIfNew(PREVIEW, st.preview);
    clearState(ID);
  },
  async solve() {
    const sets = TABLE.flatMap((row, r) => row.map((v, c) => `set value of cell ${c + 1} of row ${r + 1} of t to ${asq(v)}`)).join("\n");
    await applescript(`tell application id ${asq(NUMBERS)}
      set d to make new document
      set t to table 1 of sheet 1 of d
      ${sets}
    end tell`, 30000);
  },
};
