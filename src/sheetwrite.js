// The Excel content steps {write}, {chart}, {note} and {icon} (src/sheeticon.js): real cell values and formulas, native
// charts and text boxes, made through Excel's AppleScript dictionary in the background (no focus,
// no real pointer, no keystrokes), with the plan's own cursor on each cell or shape as it lands.
// In act_together each agent's cursor shows where its own content is being written, and the
// content is the real document.
// Pacing: every Excel call is one osascript (~0.3 s), about the cursor's glide time. The call that
// writes a cell also returns the next cell's geometry, so a column another agent widens meanwhile
// still lands the cursor on the right cell.
import { execFile } from "node:child_process";
import { colName } from "./sheet.js";
import { AREA_JXA } from "./sheetarea.js";
import { iconStep } from "./sheeticon.js";

const TELL = 'tell application id "com.microsoft.Excel"';
export const SHEET_STEPS = ["write", "chart", "note", "icon"];
export const isSheetStep = (s) => SHEET_STEPS.some((k) => k in s);

// Where cell A1 sits in the workbook area at 100% zoom (Excel 16 for Mac, measured 2026-12-16 at 100,
// 150, 180 and 200%, within 1.5 pt): 34 pt right of its left edge (row headings up to two digits; each
// further digit about 7 pt more) and 33.5 pt below its top; both grow with the zoom. Headings hidden:
// 0 and an estimated 12 pt band.
const HEAD = { x: 34, y: 33.5, digit: 7, band: 12 };
export const CHARTS = { column: "column clustered", bar: "bar clustered", line: "line markers", pie: "pie chart", doughnut: "doughnut", area: "area chart" };
const CELL = /^([A-Z]{1,3})([1-9]\d{0,6})$/;
const RANGE = /^[A-Z]{1,3}[1-9]\d*(:[A-Z]{1,3}[1-9]\d*)?(,[A-Z]{1,3}[1-9]\d*(:[A-Z]{1,3}[1-9]\d*)?)*$/;
const HEX = /^#?([0-9a-f]{6})$/i;
const MAX_CELLS = 400;

export function parseCell(ref) {
  const m = CELL.exec(String(ref ?? "").trim().toUpperCase());
  if (!m) throw new Error(`not a cell address: ${JSON.stringify(ref)} (use A1, B2, AA10)`);
  const col = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return { col, row: Number(m[2]), addr: `${m[1]}${m[2]}` };
}

// An AppleScript string literal; line breaks join as linefeed.
export const asText = (s) => String(s).split(/\r?\n/).map((l) => `"${l.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" & linefeed & ");
export function rgb(hex, fallback) {
  const h = HEX.exec(String(hex ?? fallback))?.[1];
  if (!h) throw new Error(`colour ${JSON.stringify(hex)} must be #RRGGBB`);
  return `{${[0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(", ")}}`;
}

// One cell's AppleScript: a string that starts with "=" is a formula; numbers stay numbers.
export function setCell(addr, v) {
  if (typeof v === "string" && v.startsWith("=")) return `set formula of range "${addr}" of sh to ${asText(v)}`;
  const lit = (typeof v === "number" && Number.isFinite(v)) || typeof v === "boolean" ? String(v) : asText(v);
  return `set value of range "${addr}" of sh to ${lit}`;
}

// Geometry of range `ref` held in variable r: lines that set it, and an expression that reads
// "left|top|width|height|visLeft|visTop|zoom|headings|lastVisibleRow".
export const geoSet = (ref, r) => `set ${r} to range "${ref}" of sh\nset v to visible range of active window`;
export const geoExpr = (r) => `((left position of ${r}) as text) & "|" & (top of ${r}) & "|" & (width of ${r}) & "|" & (height of ${r}) & "|" & (left position of v) & "|" & (top of v) & "|" & (zoom of active window) & "|" & (display headings of active window) & "|" & ((first row index of v) + (count of rows of v) - 1)`;
export const geometry = (ref) => `${geoSet(ref, "r")}\nreturn ${geoExpr("r")}`;

export function parseGeometry(out) {
  const p = String(out).trim().split("|");
  const n = (i) => Number(String(p[i]).replace(",", "."));
  if (p.length < 9 || [0, 1, 2, 3, 4, 5, 6].some((i) => !Number.isFinite(n(i)))) throw new Error(`Excel returned no cell geometry (${String(out).slice(0, 120)})`);
  return { left: n(0), top: n(1), width: n(2), height: n(3), visLeft: n(4), visTop: n(5), zoom: n(6) || 100, headings: p[7] === "true", lastRow: n(8) };
}

// A sheet point (points from A1's top-left corner) in global screen points, given the workbook area.
export function sheetToScreen(g, area, x, y) {
  const z = g.zoom / 100;
  const digits = String(Math.max(1, Math.round(g.lastRow) || 1)).length;
  const hx = g.headings ? (HEAD.x + HEAD.digit * Math.max(0, digits - 2)) * z : 0;
  const hy = (g.headings ? HEAD.y : HEAD.band) * z;
  return [Math.round((area.x + hx + (x - g.visLeft) * z) * 10) / 10, Math.round((area.y + hy + (y - g.visTop) * z) * 10) / 10];
}

// The workbook area (the grid with its headings) of Excel's main window in screen points, or null.
export function workbookArea() {
  return new Promise((ok) => execFile("osascript", ["-l", "JavaScript", "-e", AREA_JXA], { timeout: 5000 }, (err, out) => {
    if (err) return ok(null);
    try { ok(JSON.parse(String(out).trim())); } catch { ok(null); }
  }));
}

const osa = (src, signal) => new Promise((ok, fail) => {
  execFile("osascript", ["-e", src], { timeout: 15000, signal }, (err, out, stderr) => {
    if (signal?.aborted) return fail(new Error("interrupted while writing to Excel"));
    if (err) return fail(new Error(`Excel: ${(stderr || err.message).trim().replace(/^\d+:\d+: execution error: /, "")}`));
    ok(String(out).trim());
  });
});
export const pause = (ms, signal) => new Promise((ok) => {
  if (!ms || signal?.aborted) return ok();
  const t = setTimeout(ok, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true });
});
// One Excel call on the active sheet; a new workbook first when none is open.
export const script = (...lines) => [TELL, "if (count of workbooks) is 0 then make new workbook", "set sh to active sheet", ...lines.filter(Boolean), "end tell"].join("\n");

function pace(v, d, name, max = 2000) {
  const n = v ?? d;
  if (!(Number.isFinite(n) && n >= 0 && n <= max)) throw new Error(`${name} must be 0-${max}`);
  return n;
}

// {write: {at, rows, header?, format?, header_fill?, cell_ms?}} checked.
export function normalizeWrite(spec = {}) {
  const at = parseCell(spec.at ?? "A1");
  const rows = spec.rows;
  if (!Array.isArray(rows) || !rows.length || rows.some((r) => !Array.isArray(r))) throw new Error("write needs rows: [[value, ...], ...] (strings, numbers, or formulas starting with =)");
  if (rows.length > 200 || rows.some((r) => r.length > 40)) throw new Error("write takes at most 200 rows of 40 cells");
  if (spec.format != null && typeof spec.format !== "string") throw new Error("write format must be an Excel number format such as \"#,##0\"");
  return { at, rows, header: spec.header === true, format: spec.format ?? null, headerFill: spec.header_fill, cellMs: pace(spec.cell_ms, 0, "cell_ms") };
}

// {chart|note: {at, to?, frames?}} checked: the box's corners and the drag-out's number of resizes.
export function normalizeBox(spec = {}, kind) {
  const at = parseCell(spec.at ?? "A1");
  const to = spec.to ? parseCell(spec.to) : parseCell(`${colName(at.col + (kind === "chart" ? 6 : 4))}${at.row + (kind === "chart" ? 14 : 4)}`);
  if (to.col < at.col || to.row < at.row) throw new Error(`${kind}: to (${to.addr}) must be right of and below at (${at.addr})`);
  return { at, to, frames: Math.round(pace(spec.frames, 8, "frames", 30)) || 1 };
}

// A cursor sink: moves the plan's cursor to a sheet point (x, y in sheet points) with a label.
export function cursorFor({ onStep, frame, area }) {
  let a;
  return async (g, x, y, action, label) => {
    if (!onStep) return;
    if (a === undefined) a = (await area().catch(() => null)) ?? null;
    const f = a && (await Promise.resolve(frame?.()).catch(() => null));
    const s = a && f ? sheetToScreen(g, a, x, y) : null;
    await onStep(action, s ? [s[0] - f.x, s[1] - f.y] : null, s ? { width: f.width, height: f.height } : null, label);
  };
}

// {write}: the block's cells one by one, the cursor on each before it lands. The header row's style
// and the body's number format are set first, so each value lands already styled.
async function writeStep(spec, ctx) {
  const { at, rows, header, format, headerFill, cellMs } = normalizeWrite(spec);
  const cells = [];
  rows.forEach((r, i) => r.forEach((v, j) => { if (v != null && v !== "") cells.push({ addr: `${colName(at.col + j)}${at.row + i}`, v }); }));
  if (!cells.length) throw new Error("write: rows hold no values");
  if (cells.length > MAX_CELLS) throw new Error(`write: at most ${MAX_CELLS} cells per step`);
  const right = colName(at.col + Math.max(...rows.map((r) => r.length)) - 1);
  const last = `${right}${at.row + rows.length - 1}`;
  const head = `${at.addr}:${right}${at.row}`;
  const first = at.row + (header ? 1 : 0);
  const prep = [
    header && `set bold of font object of range "${head}" of sh to true`,
    header && `set color of interior object of range "${head}" of sh to ${rgb(headerFill, "#DDEBF7")}`,
    header && `set horizontal alignment of range "${head}" of sh to horizontal align center`,
    format && first <= at.row + rows.length - 1 && `set number format of range "${colName(at.col)}${first}:${last}" of sh to ${asText(format)}`,
  ];
  const move = cursorFor(ctx);
  let g = parseGeometry(await ctx.run(script(...prep, geometry(cells[0].addr)), ctx.signal));
  for (const [i, c] of cells.entries()) {
    if (ctx.signal?.aborted) throw new Error(`interrupted after writing ${i} of ${cells.length} cells`);
    await move(g, g.left + g.width / 2, g.top + g.height / 2, "write", `${c.addr} ${String(c.v).slice(0, 24)}`);
    await pause(cellMs, ctx.signal);
    const next = cells[i + 1];
    const out = await ctx.run(script(setCell(c.addr, c.v), next && geometry(next.addr)), ctx.signal);
    if (next) g = parseGeometry(out);
  }
  return `wrote ${cells.length} cells in ${at.addr}:${last}`;
}

// Makes an object small at the box's top-left corner (make: AppleScript lines that set `obj` with
// r1 the top-left cell), then grows it with the cursor on its moving corner until it covers the box.
async function dragOut(ctx, box, kind, make) {
  const made = await ctx.run(script(geoSet(box.at.addr, "r1"), geoSet(box.to.addr, "r2"), ...make,
    `return ${geoExpr("r1")} & "#" & ${geoExpr("r2")} & "#" & (name of obj)`), ctx.signal);
  const [a, b, objName] = made.split("#");
  const g = parseGeometry(a), g2 = parseGeometry(b);
  const name = `${kind === "chart" ? "chart object" : "shape"} ${asText(objName)}`;
  const x0 = g.left, y0 = g.top, w = Math.max(40, g2.left + g2.width - x0), h = Math.max(30, g2.top + g2.height - y0);
  const move = cursorFor(ctx);
  for (let k = 1; k <= box.frames; k++) {
    if (ctx.signal?.aborted) throw new Error(`interrupted while drawing the ${kind}`);
    const cw = Math.round((w * k) / box.frames), ch = Math.round((h * k) / box.frames);
    await move(g, x0 + cw, y0 + ch, kind, `${box.at.addr}:${box.to.addr}`);
    await ctx.run(script(`set width of ${name} of sh to ${Math.max(24, cw)}`, `set height of ${name} of sh to ${Math.max(16, ch)}`), ctx.signal);
  }
  return { g, x0, y0, w, h, name, move };
}

async function chartStep(spec, ctx) {
  const box = normalizeBox(spec, "chart");
  const kind = String(spec.type ?? "column").toLowerCase();
  if (!CHARTS[kind]) throw new Error(`chart type must be one of ${Object.keys(CHARTS).join(", ")}`);
  const data = String(spec.data ?? "").toUpperCase().replace(/\s/g, "");
  if (!RANGE.test(data)) throw new Error(`chart needs data: a range such as "A1:B8"; got ${JSON.stringify(spec.data)}`);
  await dragOut(ctx, box, "chart", [
    "set obj to make new chart object at sh with properties {left position:(left position of r1), top:(top of r1), width:24, height:16}",
    `set source data (chart of obj) source (range "${data}" of sh)`,
    `set chart type of chart of obj to ${CHARTS[kind]}`,
    `set has title of chart of obj to ${spec.title ? "true" : "false"}`,
    spec.title && `set caption of chart title of chart of obj to ${asText(spec.title)}`,
  ]);
  return `made a ${kind} chart of ${data} over ${box.at.addr}:${box.to.addr}`;
}

// {note}: a text box drawn out like a chart, then its text appears a few characters at a time.
async function noteStep(spec, ctx) {
  const box = normalizeBox(spec, "note");
  const chars = Array.from(String(spec.text ?? ""));
  if (!chars.join("").trim()) throw new Error("note needs text");
  if (chars.length > 2000) throw new Error("note text is at most 2000 characters");
  const size = pace(spec.size, 14, "size", 72) || 14;
  const { g, x0, y0, w, h, name, move } = await dragOut(ctx, box, "note", [
    "set obj to make new shape at sh with properties {auto shape type:autoshape rectangle, left position:(left position of r1), top:(top of r1), width:24, height:16}",
    `set fore color of fill format of obj to ${rgb(spec.fill, "#FFF4CE")}`,
    `set fore color of line format of obj to ${rgb(spec.border, "#E0B040")}`,
  ]);
  const font = `font of text range of shape text frame of ${name} of sh`;
  const step = Math.max(1, Math.ceil(chars.length / box.frames));
  for (let i = step; ; i += step) {
    if (ctx.signal?.aborted) throw new Error("interrupted while writing the text box");
    const n = Math.min(i, chars.length);
    await move(g, x0 + Math.min(w - 8, 12 + (w - 24) * (n / chars.length)), y0 + h / 2, "note", chars.slice(0, n).join("").slice(-24));
    await ctx.run(script(`set content of text range of shape text frame of ${name} of sh to ${asText(chars.slice(0, n).join(""))}`,
      `set fore color of fill format of ${font} to ${rgb(spec.color, "#202020")}`, `set font size of ${font} to ${size}`), ctx.signal);
    if (n >= chars.length) break;
  }
  return `made a text box over ${box.at.addr}:${box.to.addr} with ${chars.length} characters`;
}

// Runs one content step on app (Microsoft Excel on macOS). ctx: {signal, onStep(action, point, size,
// label) with point in the window's points, frame() -> the window in screen points, run, area}.
export async function sheetStep(app, step, { signal, onStep, frame, run = osa, area = workbookArea, platform = process.platform } = {}) {
  if (!/excel/i.test(String(app))) throw new Error(`write, chart, note and icon work in Microsoft Excel; app was ${JSON.stringify(app)}`);
  if (platform !== "darwin") throw new Error("write, chart, note and icon need Microsoft Excel on macOS");
  const ctx = { signal, onStep, frame, run, area };
  if ("write" in step) return writeStep(step.write, ctx);
  if ("chart" in step) return chartStep(step.chart, ctx);
  if ("icon" in step) return iconStep(step.icon, ctx);
  return noteStep(step.note, ctx);
}
