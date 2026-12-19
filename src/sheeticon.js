// The Excel {icon} step: pictures (product logos, avatars) placed into cells one by one, each centred
// in its cell as a rounded tile, with the plan's cursor on the cell as it lands.
// Excel for Mac is sandboxed: besides its own container it may read ~/Movies, ~/Music and ~/Pictures
// (its entitlements), and `make new picture` is not scriptable ("Can't make class picture"). A
// picture under those folders is used as it is; any other is copied to ~/Pictures/OpenSkydive/icons
// (the app-hosted service may not write into Excel's container: EPERM). Each is shown as a
// rounded-rectangle shape filled with it (`user picture`).
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, relative } from "node:path";
import { colName } from "./sheet.js";
import { parseCell, script, geoSet, geoExpr, parseGeometry, cursorFor, pause } from "./sheetwrite.js";

const KINDS = [".png", ".jpg", ".jpeg", ".gif"];
const MAX_FILES = 100;
const MAX_BYTES = 5 * 1024 * 1024;
export const STAGE_DIR = join(homedir(), "Pictures/OpenSkydive/icons");
// Folders Excel's sandbox may read (com.apple.security.assets.* entitlements).
export const READABLE = ["Movies", "Music", "Pictures"].map((d) => join(homedir(), d));
const inside = (file, dir) => { const r = relative(dir, file); return !!r && !r.startsWith("..") && !isAbsolute(r); };

// {icon: {at, files, down?, size?, cell_ms?}} checked: files land in consecutive cells from `at`,
// down a column (default) or along a row (down: false). size: the tile's side in points (default:
// the cell's shorter side less 4 pt).
export function normalizeIcon(spec = {}) {
  const at = parseCell(spec.at ?? "A1");
  const files = spec.files;
  if (!Array.isArray(files) || !files.length) throw new Error("icon needs files: [\"/absolute/path.png\", ...], one per cell");
  if (files.length > MAX_FILES) throw new Error(`icon takes at most ${MAX_FILES} files per step`);
  for (const f of files) {
    if (f == null || f === "") continue; // an empty entry leaves its cell empty
    if (typeof f !== "string" || !isAbsolute(f)) throw new Error(`icon files must be absolute paths; got ${JSON.stringify(f)}`);
    if (!KINDS.includes(extname(f).toLowerCase())) throw new Error(`icon files must be ${KINDS.join(", ")}; got ${basename(f)}`);
    if (!existsSync(f) || !statSync(f).isFile()) throw new Error(`icon file not found: ${f}`);
    if (statSync(f).size > MAX_BYTES) throw new Error(`icon file over 5 MB: ${basename(f)}`);
  }
  const size = spec.size == null ? null : Number(spec.size);
  if (size != null && !(size >= 8 && size <= 400)) throw new Error("icon size must be 8-400 points");
  const ms = spec.cell_ms ?? 0;
  if (!(Number.isFinite(ms) && ms >= 0 && ms <= 2000)) throw new Error("cell_ms must be 0-2000");
  return { at, files, down: spec.down !== false, size, cellMs: ms };
}

// A path Excel can read for file: itself under ~/Movies, ~/Music or ~/Pictures, else a copy in dir.
export function stage(file, dir = STAGE_DIR, readable = READABLE) {
  if (readable.some((d) => inside(file, d))) return file;
  mkdirSync(dir, { recursive: true });
  const h = createHash("sha1").update(file).update(String(statSync(file).mtimeMs)).digest("hex").slice(0, 10);
  const to = join(dir, `${h}${extname(file).toLowerCase()}`);
  if (!existsSync(to)) copyFileSync(file, to);
  return to;
}

const posixText = (p) => `"${p.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

// The AppleScript that tiles one cell (held in r) with a picture: a rounded square centred in the cell.
// With a size, the cell first grows to hold the tile with 3 pt around it.
export function tileLines(path, size) {
  const fit = size == null ? [] : [
    `if (height of r) < ${size + 6} then set row height of (entire row of r) to ${size + 6}`,
    `if (width of r) < ${size + 6} then set column width of (entire column of r) to (column width of r) * ${size + 6} / (width of r)`,
  ];
  return [...fit,
    `set s to ${size == null ? "(my lesser(width of r, height of r)) - 4" : size}`,
    "set obj to make new shape at sh with properties {auto shape type:autoshape rounded rectangle, left position:((left position of r) + ((width of r) - s) / 2), top:((top of r) + ((height of r) - s) / 2), width:s, height:s}",
    `user picture (fill format of obj) picture file ${posixText(path)}`,
    "set visible of line format of obj to false",
  ];
}

const LESSER = "on lesser(a, b)\nif a < b then return a\nreturn b\nend lesser";

export async function iconStep(spec, ctx) {
  const { at, files, down, size, cellMs } = normalizeIcon(spec);
  const cells = [];
  files.forEach((f, i) => { if (f) cells.push({ addr: down ? `${colName(at.col)}${at.row + i}` : `${colName(at.col + i)}${at.row}`, f }); });
  if (!cells.length) throw new Error("icon: files hold no pictures");
  const staged = cells.map((c) => (ctx.stage ?? stage)(c.f));
  const move = cursorFor(ctx);
  const run = (...lines) => ctx.run(`${script(...lines)}\n${LESSER}`, ctx.signal);
  let g = parseGeometry(await run(geoSet(cells[0].addr, "r"), `return ${geoExpr("r")}`));
  for (const [i, c] of cells.entries()) {
    if (ctx.signal?.aborted) throw new Error(`interrupted after placing ${i} of ${cells.length} icons`);
    await move(g, g.left + g.width / 2, g.top + g.height / 2, "icon", `${c.addr} ${basename(c.f)}`);
    await pause(cellMs, ctx.signal);
    const next = cells[i + 1];
    const out = await run(geoSet(c.addr, "r"), ...tileLines(staged[i], size), next && geoSet(next.addr, "r"), next && `return ${geoExpr("r")}`);
    if (next) g = parseGeometry(out);
  }
  return `placed ${cells.length} icons from ${cells[0].addr} to ${cells.at(-1).addr}`;
}
