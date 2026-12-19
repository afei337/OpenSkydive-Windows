---
name: christmas-tree
description: Paint a pixel Christmas tree into Microsoft Excel's cells in about 3 seconds, row by row.
metadata:
  triggers: Christmas tree, 圣诞树, Excel pixel art, 填色格, 像素画
---

# Christmas tree in Excel

A pixel Christmas tree painted into square Excel cells: a gold star, three shaded tiers with a gold
garland, red, blue and white baubles, a trunk between two gifts, snow on the ground and a few
snowflakes around it. The picture is 27 x 25 cells (`pattern.json`).

## Use

One `act` call on Microsoft Excel, with no observe, screenshot or other step before it:

```json
{"app": "Microsoft Excel", "steps": [{"fill": {"pattern": "christmas-tree"}}]}
```

- Excel opens a workbook when none is open. A sheet that already holds anything is kept: the tree
  goes on a new sheet, so the step never paints over the user's data.
- The step makes the cells square (`cell`, 20 points by default), centres the tree in the visible
  window and paints it in two passes: each row's main colour from the star down (`row_ms`, 40 ms
  between rows), then the garland, baubles and gifts all at once. Measured 2026-12-16 on Excel 16 for
  Mac: 2.6 s with Excel visible; about 7-8 s when another window covers Excel completely, because
  macOS slows a hidden app's script calls. From the command bar the whole task took 5.8 s from the
  user's words to the finished tree (open_app, then this one act call).
- Excel stays where it is: the step uses Excel's scripting interface, not the keyboard or the
  pointer, so it works with Excel in the background and never takes focus.
- Then reply in one short sentence. Ask for `screenshot: true` only when the user wants to see it.

## Why not the Name Box and the Format Cells dialog

Measured 2026-12-16 with the native executor: keystrokes posted to Excel in the background do not
reach the grid or the Name Box, so selecting ranges by typing needs Excel in front; each colour then
takes the Format Cells dialog (Fill tab, colour picker, swatch, OK) by element index, and one wrong
selection painted the whole tree red. A run that way took about 4 minutes and 30 tool calls.

## Other pictures

The same step paints any small pixel picture: pass `grid` (one string per row, one character per
cell, `.` for empty) and `palette` (`{"G": "#2E7D32", ...}`) instead of `pattern`. A new named
picture is a folder here with a `pattern.json` holding `description`, `palette` and `grid`; the act
tool lists the names it finds.

## First run on a Mac

macOS asks once whether OpenSkydive may control Microsoft Excel (Privacy & Security > Automation).
Allow it; until then the step fails with Excel's "Not authorized to send Apple events" error.
