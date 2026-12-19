// The {fill} act step: paint a pixel picture into Microsoft Excel's cells, one row at a time.
// Excel's own AppleScript dictionary colours ranges in the background, so focus, the pointer and the
// keyboard are never used: background keystrokes do not reach Excel's grid, and the Name Box and the
// Format Cells dialog only work with Excel in front, at several model turns per colour. One step here
// paints a whole picture in about 2-3 s, and each row is visible as it lands.
// A picture is a grid of strings (one character per cell, "." or " " for an empty cell) plus a
// palette {char: "#RRGGBB"}; named pictures live in skills/<name>/pattern.json.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SKILLS_DIR = fileURLToPath(new URL("../skills/", import.meta.url));
const MAX = 80; // rows and columns of one picture
const HEX = /^#?([0-9a-f]{6})$/i;
const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;

// Named pictures: [{name, description}] for every skills/<name>/pattern.json.
export function listPatterns(dir = SKILLS_DIR) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => NAME.test(n) && existsSync(join(dir, n, "pattern.json"))).sort().map((name) => {
    try { return { name, description: String(JSON.parse(readFileSync(join(dir, name, "pattern.json"), "utf8")).description ?? "") }; } catch { return { name, description: "" }; }
  });
}

export function loadPattern(name, dir = SKILLS_DIR) {
  if (!NAME.test(String(name))) throw new Error(`fill: unknown pattern ${JSON.stringify(name)}`);
  const file = join(dir, name, "pattern.json");
  if (!existsSync(file)) throw new Error(`fill: unknown pattern "${name}"; known: ${listPatterns(dir).map((p) => p.name).join(", ") || "none"}`);
  return JSON.parse(readFileSync(file, "utf8"));
}

// 0 -> "A", 25 -> "Z", 26 -> "AA".
export function colName(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const rgb = (hex) => { const h = HEX.exec(hex)[1]; return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };

// Checks a fill spec and returns {grid, palette, cell, rowMs, clear}. cell is the square cell's size in
// points (8-40, default 20); row_ms the pause between rows (0-1000, default 40).
export function normalize(spec = {}, dir = SKILLS_DIR) {
  const base = spec.pattern ? loadPattern(spec.pattern, dir) : {};
  const grid = spec.grid ?? base.grid;
  const palette = { ...(base.palette ?? {}), ...(spec.palette ?? {}) };
  if (!Array.isArray(grid) || !grid.length || grid.some((r) => typeof r !== "string")) throw new Error("fill needs pattern: <name> or grid: [strings] with palette: {char: \"#RRGGBB\"}");
  if (grid.length > MAX || grid.some((r) => Array.from(r).length > MAX)) throw new Error(`fill: a picture is at most ${MAX}x${MAX} cells`);
  for (const [k, v] of Object.entries(palette)) {
    if (Array.from(k).length !== 1 || !HEX.test(String(v))) throw new Error(`fill: palette entry ${JSON.stringify(k)}: ${JSON.stringify(v)} must map one character to #RRGGBB`);
  }
  const unknown = [...new Set(grid.join("").replace(/[. ]/g, ""))].filter((c) => !(c in palette));
  if (unknown.length) throw new Error(`fill: no palette colour for ${unknown.map((c) => JSON.stringify(c)).join(", ")}`);
  const cell = spec.cell ?? 20;
  const rowMs = spec.row_ms ?? 40;
  if (!(cell >= 8 && cell <= 40)) throw new Error("fill: cell must be 8-40 points");
  if (!(rowMs >= 0 && rowMs <= 1000)) throw new Error("fill: row_ms must be 0-1000");
  return { grid: grid.map((r) => Array.from(r)), palette, cell, rowMs, clear: spec.clear !== false };
}

// Splits address parts into unions under Excel's 255-character range text limit.
function unions(parts) {
  const out = [];
  let cur = [];
  for (const p of parts) {
    if (cur.length && [...cur, p].join(",").length > 240) { out.push(cur.join(",")); cur = []; }
    cur.push(p);
  }
  if (cur.length) out.push(cur.join(","));
  return out;
}

// One row's address parts per key: {key: ["B2:D2", "F2"]}. key(ch) names a cell's colour, or null
// for a cell left alone; neighbouring cells of one key merge into one range.
export function rowParts(cells, row, col0, key) {
  const by = {};
  for (let c = 0; c < cells.length;) {
    const k = key(cells[c]);
    let e = c;
    while (e + 1 < cells.length && key(cells[e + 1]) === k) e++;
    if (k != null) {
      const a = `${colName(col0 + c)}${row}`;
      (by[k] ??= []).push(e > c ? `${a}:${colName(col0 + e)}${row}` : a);
    }
    c = e + 1;
  }
  return by;
}

// The paint plan in two passes, which keeps Excel calls few (each costs 20-40 ms): rows paints every
// row's cells in that row's most common colour, from the top down (the silhouette grows); details then
// paints every other cell, one union per colour for the whole picture (the decorations light up).
// Each command is {ranges, rgb}.
export function paintPlan(grid, row0, col0, palette) {
  const cmd = (ch) => (ranges) => ({ ranges, rgb: rgb(palette[ch]) });
  const rows = [];
  const rest = {};
  grid.forEach((cells, i) => {
    const counts = {};
    for (const ch of cells) if (ch in palette) counts[ch] = (counts[ch] ?? 0) + 1;
    const order = Object.keys(palette);
    const base = Object.keys(counts).sort((x, y) => counts[y] - counts[x] || order.indexOf(x) - order.indexOf(y))[0];
    if (!base) return rows.push([]);
    rows.push(unions(rowParts(cells, row0 + i, col0, (ch) => (ch in palette ? base : null))[base]).map(cmd(base)));
    for (const [ch, parts] of Object.entries(rowParts(cells, row0 + i, col0, (ch) => (ch in palette && ch !== base ? ch : null)))) (rest[ch] ??= []).push(...parts);
  });
  const details = Object.entries(rest).flatMap(([ch, parts]) => unions(parts).map(cmd(ch)));
  return { rows, details };
}

const osa = (script, signal) => new Promise((ok, fail) => {
  execFile("osascript", ["-e", script], { timeout: 15000, signal }, (err, out, stderr) => {
    if (signal?.aborted) return fail(new Error("interrupted while painting"));
    if (err) return fail(new Error(`Excel: ${(stderr || err.message).trim().replace(/^\d+:\d+: execution error: /, "")}`));
    ok(String(out).trim());
  });
});

const TELL = 'tell application id "com.microsoft.Excel"';

// Square cells and the window's usable size in points: "<width> <height>". A sheet that already
// holds anything (cells, formats, sizes) is kept: the picture goes on a new sheet.
export function prepareScript(cell, rows = 20) {
  const w = Math.max(0.5, (cell - 5) / 6); // measured on Excel 16 for Mac: column width w -> 6w + 5 points
  return `${TELL}
if (count of workbooks) is 0 then make new workbook
set sh to active sheet
if (count of cells of used range of sh) > 1 or (value of range "A1" of sh) is not "" then
set sh to make new worksheet at end of active workbook
activate object sh
end if
set column width of range "A:CZ" of sh to ${w.toFixed(2)}
set row height of range "1:${Math.min(200, rows + 40)}" of sh to ${cell}
set scroll row of active window to 1
set scroll column of active window to 1
return ((usable width of active window) as integer as text) & " " & ((usable height of active window) as integer as text)
end tell`;
}

// One osascript call paints the whole plan, pausing rowMs between rows so each shows as it lands; a
// stop request kills it at once (the signal reaches execFile).
export function paintScript({ rows, details }, rowMs, clearBox) {
  const set = (r) => `set color of interior object of range "${r.ranges}" of sh to {${r.rgb.join(", ")}}`;
  const lines = [TELL, "set sh to active sheet"];
  if (clearBox) lines.push(`clear range formats range "${clearBox}" of sh`);
  rows.forEach((cmds, i) => {
    if (i && rowMs && cmds.length) lines.push(`delay ${(rowMs / 1000).toFixed(3)}`);
    lines.push(...cmds.map(set));
  });
  if (details.length && rowMs) lines.push(`delay ${(Math.min(400, rowMs * 4) / 1000).toFixed(3)}`);
  lines.push(...details.map(set), "end tell");
  return lines.join("\n");
}

// Runs a fill step on app (must be Microsoft Excel). Centres the picture in the visible window.
export async function fillStep(app, spec, { signal, onStep, run = osa, platform = process.platform } = {}) {
  if (!/excel/i.test(String(app))) throw new Error(`fill paints Microsoft Excel cells; app was ${JSON.stringify(app)}`);
  if (platform !== "darwin") throw new Error("fill needs Microsoft Excel on macOS");
  const { grid, palette, cell, rowMs, clear } = normalize(spec);
  const cols = Math.max(...grid.map((r) => r.length));
  const [w, h] = (await run(prepareScript(cell, grid.length), signal)).split(/\s+/).map(Number);
  const col0 = Math.max(1, Math.floor(((w || 0) / cell - cols) / 2));
  const row0 = Math.max(1, Math.floor(((h || 0) / cell - grid.length) / 2)) + 1;
  const box = `${colName(col0)}${row0}:${colName(col0 + cols - 1)}${row0 + grid.length - 1}`;
  if (signal?.aborted) throw new Error("interrupted before painting");
  await onStep?.("fill", null, null, `${box} (${grid.length} rows)`);
  const cells = grid.reduce((n, r) => n + r.filter((ch) => ch in palette).length, 0);
  await run(paintScript(paintPlan(grid, row0, col0, palette), rowMs, clear ? box : null), signal);
  return `painted ${cells} cells in ${box} (${grid.length} rows x ${cols} columns, ${cell} pt squares)`;
}
