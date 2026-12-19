# Excel content steps: write, chart, note, icon

Three act steps make real content in Microsoft Excel for Mac (`src/sheetwrite.js`):

| Step | Makes |
|---|---|
| `{write: {at: "B2", rows: [[...], ...], header?, format?, cell_ms?}}` | values and formulas (a string starting with `=`), cell by cell; `header: true` styles the first row, `format` is a number format for the rows below it |
| `{chart: {data: "A1:B8", type, at: "E2", to: "K16", title?}}` | a native chart (`column`, `bar`, `line`, `pie`, `doughnut`, `area`) drawn out from cell `at` to cell `to` |
| `{note: {text, at, to, fill?, size?}}` | a text box drawn out over `at`..`to`, then its text written in a few characters at a time |
| `{icon: {at: "A2", files: [...], size?, down?, cell_ms?}}` | one picture (PNG, JPEG, GIF) per cell from `at`, down the column (or along the row with `down: false`), each a rounded tile centred in its cell; `size` in points grows rows and columns that are too small (`src/sheeticon.js`) |

They go through Excel's AppleScript dictionary, so Excel stays in the background: no focus, no
keystrokes, no real pointer. Each change moves the plan's own HUD cursor onto the cell or onto the
corner of the growing chart or box first, so in `act_together` every cursor shows where its own
content lands. The lanes (`laneOf` in `src/tools.js`) treat these steps like pointer-only steps:
several plans that only write, chart and note share Excel and run at the same time.

## Where a cell is on screen

Excel reports a cell's position in sheet points (from A1's top-left corner), the visible range and
the zoom. The workbook area (the `AXLayoutArea` of the main window, `src/sheetarea.js`) gives the
grid's frame on screen. The headings sit between the two: on Excel 16 for Mac, A1 starts 34 pt right
of and 33.5 pt below the workbook area's corner at 100% zoom, and both grow with the zoom (measured at
100, 150, 180 and 200%, within 1.5 pt). Rows past 99 widen the row headings by about 7 pt per digit.

The call that writes a cell also reads the next cell's geometry, so a column another plan widens
meanwhile does not move the cursor off its cell.

## Pictures in a sandboxed Excel

Excel for Mac is sandboxed: besides its own container it may read only `~/Movies`, `~/Music` and
`~/Pictures` (its `com.apple.security.assets.*` entitlements), and its `make new picture` command fails
("Can't make class picture") from AppleScript. The icon step uses a file in those folders as it is and
copies any other to `~/Pictures/OpenSkydive/icons`, then fills a rounded-rectangle shape with it (`user
picture`), outline hidden. A path Excel may not read fails with "Parameter error"; the app-hosted service
may not write into Excel's container (EPERM). Measured: 3 icons at 28 pt in 1.4 s.

## Limits

- macOS and Microsoft Excel only; on Windows the steps are refused.
- Excel stops redrawing a window that other windows cover completely. The content still lands, but
  to watch it, Excel's window must be at least partly visible. An `AXRaise` of the window brings it
  above other apps without activating Excel.
- Each Excel call is one `osascript` (about 0.25 s alone, 0.4 s with the next cell's geometry). With
  four plans writing at once into a visible sheet at 200% zoom, a cell took 0.7-1.3 s, since Excel
  recalculates formulas and redraws charts over the data after each value.

## Measured (2026-12-16, command bar, Claude Opus decider)

Task: "用 4 个鼠标在 Excel 里同时做一张「2026 年 12 月各城市销售汇总」…". The decider answered with
one `act_together` of four plans (数据表 `write` A1:D7, 公式 `write` A8:D9, 柱状图 `chart` F1:M16,
结论 `note` A12:E18). The four cursors started within 0.4 s of each other; the chart finished after
6 s, the formulas after 7 s, the note after 12 s and the 28-cell table after 27 s. From Enter to the
final reply: 39 s, of which 7.6 s planning.
