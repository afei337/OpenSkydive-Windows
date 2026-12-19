# Reproduce the README demos

A step-by-step guide for an AI agent that is setting up OpenSkydive for a user and wants to show the
three demos at the top of the README: the pelican drawn in Notes, five cursors filling one Excel sheet,
and five cursors editing on a 剪映 (CapCut) timeline. Every step says what to run, what should
happen and how to check it. All three demos run on macOS.

## 1. Install and connect (once)

1. Install the app: download [OpenSkydive.dmg](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/latest/download/OpenSkydive.dmg),
   drag it to Applications and open it. Grant **Accessibility** and **Screen Recording** when the app
   asks. The app runs the service on `http://127.0.0.1:18790/mcp` and draws the named cursors.
2. For the command-line steps below, also clone the repository:
   `git clone https://github.com/Mars-CRM-Agent/OpenSkydive.git && cd OpenSkydive && npm install && npm link`.
3. Check the service: `openskydive doctor`, or `curl -s http://127.0.0.1:18790/health` (look for
   `"ax_trusted": true`).
4. Register the MCP server in the agent, for example
   `claude mcp add --transport http openskydive http://127.0.0.1:18790/mcp`. Other agents: README,
   [Connect an agent](../README.md#connect-an-agent).
5. Keep the Mac unlocked and awake while a demo runs. A locked screen fails every screen step with
   `screen-locked: the Mac's screen is locked`.

## 2. How several cursors come about

Each cursor on screen belongs to one plan, and its label is that plan's name. There are two ways to
get several of them at once:

| Route | Who sends the plans | Cursor label |
|---|---|---|
| **A. Command bar** (Ctrl+Space) | A planner that can plan several things at once: a hosted model (Settings › Model, or the plan of a signed-in account) or Claude Code as the decider (`openskydive claude`, [guide](clients/claude-code-channel.md)). It sends one `act_together` call with one plan per cursor. | the plan's `cursor` field |
| **B. Several MCP clients** | Your own script or several agents, each with its own MCP connection, call `act` at the same time. The MCP server itself offers only `observe` and `act`. | the client's name (`clientInfo.name` on initialize, or the `X-OpenSkydive-Client` header) |

Plans that only write, chart, note or place clips share one app and run side by side. A plan that
types, presses keys or clicks by element index gets the app to itself, so its cursor waits its turn.
`openskydive queue` shows who runs and who waits.

## 3. Pelican riding a bicycle (Notes, one cursor)

The drawing uses the real mouse: Notes comes to the front while the lines are drawn, then the
pointer and the previous app come back. Drawing runs one at a time on the whole Mac, so this demo
has one cursor.

1. **Planner.** A local model cannot draw: the local planner answers that drawing needs Claude
   deciding the command bar or a hosted model. Choose a hosted model in Settings › Model, or start
   `openskydive claude`.
2. **Ask.** In the command bar, type or say:
   `Open Notes and draw a pelican riding a bicycle` (Chinese: `打开备忘录，画一个鹈鹕骑自行车`).
3. **What happens.** The agent opens Notes in the background, makes a new note, picks the drawing
   tool and pen, takes one screenshot of the empty canvas, designs the figure as 20-80 polylines in
   that screenshot's pixels and draws them in one `act` call with a `draw` step. In the recorded
   demos a run took 73-90 s from Enter to the reply, of which the drawing itself took 30-35 s.
4. **Check.** The note shows the pelican on the bicycle; the reply is one or two sentences.

From an agent over MCP, without the command bar, the agent is the designer:

1. `observe {"app": "Notes", "screenshot": true}` after opening a note with its drawing canvas.
2. Design the strokes in the screenshot's pixel space, inside the canvas, one point every 5-15 px.
3. `act {"app": "Notes", "steps": [{"draw": [[[x, y], ...], ...]}], "screenshot": true}`.

Use `draw` only when the user asked for a picture. From a script, `POST /agent` with
`{"instruction": "Open Notes and draw a pelican riding a bicycle"}` starts the same run as the command
bar; `GET /events?run_id=<id>` streams it until the `final` event ([built-in-agent.md](built-in-agent.md)).
A `402 credits_exhausted` in the final text means the hosted plan's monthly credits are spent: pass
another hosted provider in `provider`.

## 4. Five cursors fill one Excel sheet

Needs Microsoft Excel for Mac. The content goes in through Excel's scripting interface, so Excel stays
in the background; to watch it, keep Excel's window at least partly visible (Excel stops redrawing a
window that is covered completely). Never type into cells: use the `write`, `chart`, `note` and
`icon` steps ([excel-steps.md](excel-steps.md)).

**Route B, a script (fastest to reproduce).** From the repository:

```sh
node examples/excel-five-cursors.mjs
```

It opens a new workbook, connects five MCP clients named `Products`, `Figures`, `Growth`, `Chart`
and `Totals`, and sends their five `act` plans at the same time: product names, units, growth, a
column chart and a totals row with a text box. Expected output (measured 2026-12-18, Excel 16):

```
ok     Products {"ok": true, ...}
...
5 cursors in 11.1 s
```

Check: A1 reads `December sales by product (demo data)`, C9 holds `=SUM(C3:C8)` = 4,250, and the sheet
has one chart and one text box. Developers working in this repository wrap live runs in the queue:
`openskydive queue --app com.microsoft.Excel -- node examples/excel-five-cursors.mjs`.

**Route A, the command bar.** With a hosted model or the Claude decider, ask for several cursors in
words, for example:

`Use five mouse cursors in Excel to build a December sales summary at the same time: one for products, one for figures, one for growth, one for a chart and one for totals`

(Chinese: `用五个鼠标在 Excel 里同时做一张 12 月销售汇总表：产品、数据、增长、图表、合计各一个鼠标`).
The planner answers with one `act_together`, one plan per cursor, each with its own cells. Measured
2026-12-16 with four cursors: 39 s from Enter to the reply, 7.6 s of it planning.

To add logos as in the recorded demo, give the `icon` step PNG files from `~/Pictures`, `~/Movies` or
`~/Music` (Excel's sandbox reads only those; other files are copied to `~/Pictures/OpenSkydive/icons`).

## 5. Five cursors edit on a 剪映 timeline

Needs 剪映专业版 (Jianying Pro for Mac, tested on 12.0.0) and your own material: the demo's footage is
not in the repository. The `jianying` step finds every control by its accessibility name and checks
each clip against 剪映's own frame counter, so no step uses screenshot coordinates
([jianying.md](jianying.md), [skill](../skills/jianying-rebuild/SKILL.md)).

1. In 剪映, open a draft and import the clips into its media panel. Leave the timeline empty.
2. Write a schedule: where each file goes, in seconds.

   ```json
   {"clips": [{"name": "voice.mp3", "at": 0, "dur": 30}, {"name": "music.mp3", "at": 0.5, "dur": 28},
              {"name": "picture.mp4", "at": 2, "dur": 12}, {"name": "whoosh.wav", "at": 4.2, "dur": 1},
              {"name": "ding.wav", "at": 7.6, "dur": 1.7}]}
   ```

   Instead of a file, the source can be another draft's name: its cut is copied (only a draft 剪映
   has not opened since it was saved; an opened one is encrypted).
3. Look at the plan without touching 剪映: `openskydive jianying plan schedule.json --cursors 4`.
   It prints three calls: **start** (the longest clip at 0 s, snapping off, calibrate, its cuts while
   it is alone), **build** (one `act_together`, each cursor places its share of the clips) and
   **verify** (one line per clip, snapping restored).
4. Run it: `openskydive jianying rebuild schedule.json --cursors 4`. Each cursor is its own MCP
   client named after its first clip. The command prints a frame report and exits 1 when a clip is
   off its frame. Four cursors rebuilt a seven-clip cut in about 34 s (2026-12-16).
5. From the command bar instead, with the Claude decider: `Use five mouse cursors to edit yesterday's
   video in CapCut` (Chinese: `用五个鼠标把我昨天剪的素材重新剪一遍`). The decider follows the
   `jianying-rebuild` skill and sends the same three calls.

Up to five cursors work in 剪映 at once: moving the playhead and adding a clip run under one lock, so
the cursors never move the playhead under each other.

## 6. When it does not work

| Symptom | Cause and fix |
|---|---|
| `screen-locked` | Unlock the Mac; keep it awake while the demo runs. |
| The command bar answers that drawing needs Claude or a hosted model | The planner is local; pick a hosted model or start `openskydive claude`. |
| `402 credits_exhausted` | The hosted plan's monthly credits are spent; choose another provider. |
| Only one cursor moves at a time | The plans type, press keys or click by element index, which take the app alone; use `write`/`chart`/`note` in Excel and `jianying` steps in 剪映. |
| Excel content lands but the window does not change | Excel's window is completely covered; leave part of it visible. |
| An icon fails with "Parameter error" | The picture is outside the folders Excel may read; put it in `~/Pictures`. |
| A 剪映 clip is a few frames off | Run the verify call again; if it repeats, send the failed plan's remaining entries again, as its error says. |
