# 剪映: rebuild a timeline with several cursors

OpenSkydive can put clips on a 剪映 (Jianying Pro for Mac) timeline at exact times, with up to four
cursors working at once, and then check each clip's start to the frame, all in the background. No
playbook of your own is needed: the act step `{jianying: ...}` finds every control by its
accessibility name and measures the timeline on your screen, and the built-in skill
`skills/jianying-rebuild/SKILL.md` tells any deciding agent how to use it.

| Part | File |
|---|---|
| The act step `{jianying: {...}}` | `src/jianying/step.js` (operations in `ops.js`, `timeline.js`) |
| Accessibility names of 剪映's controls | `src/jianying/names.js` |
| Click offsets, snapping colours, ruler fit, timecodes | `src/jianying/geometry.js` |
| Schedules from JSON or a draft | `src/jianying/schedule.js` |
| The rebuild's calls and report | `src/jianying/rebuild.js` |
| `openskydive jianying ...` | `src/jianying/cli.js` |
| Guide for deciding agents | `skills/jianying-rebuild/SKILL.md` |

## Three ways in

1. **Say it.** In the command bar: "用剪映把这些素材按草稿 X 的时间排一遍，用四个鼠标". Any
   instruction that names 剪映 brings in the built-in skill (unless one of your own playbooks matches,
   which then wins). The decider opens the draft, asks `{jianying: {plan: ...}}` for the calls and sends
   them.
2. **From any MCP agent.** Send the steps yourself; the act tool's description lists them.
3. **From a terminal**, with the draft open in 剪映's editor:

   ```
   openskydive jianying schedule <source>            # what would go where
   openskydive jianying plan <source> [--cursors 4]  # the calls, without running them
   openskydive jianying rebuild <source> [--cursors 4] [--report report.md]
   ```

   `<source>` is a schedule JSON, a `draft_content.json`, a draft folder or a draft's name (looked up
   in `~/Movies/JianyingPro/User Data/Projects/com.lveditor.draft/`). `--only a.wav,b.wav` takes some
   files of it. `rebuild` exits 1 unless every clip is on its target frame.

A schedule JSON:

```json
{"fps": 30, "clips": [{"name": "picture.mp4", "at": 0}, {"name": "voice.wav", "at": 0.333}, {"name": "ding.wav", "at": "00:00:07:21"}]}
```

`name` is the file name the media panel shows; `at` is seconds or `HH:MM:SS:FF`.

## The steps

| Step | How |
|---|---|
| `open: "<draft>"` | Finds `HomePageDraftTitle:<draft>` on the home page and clicks 50 pt above it, in the thumbnail. The list is ordered by last opening, so a remembered point opens whichever draft was used last (it opened the wrong draft on 2026-12-16). The editor's tree does not name its draft, so the step refuses an editor that is already open. |
| `place: [{name, at}]` | Under the app's playhead lock: **seek** (click the ruler at `x0 + at x pps`, read `currentProgress|HH:MM:SS:FF`, correct by the error in fractional points until the playhead stands on frame `round(at x fps)`; a reading that did not change is not used, and a target within 14 pt of the playhead first steps away, since a click there grabs its handle), then the media card and its "+" (46 pt right of and 25 pt below the card's centre; the "+" only shows on hover, and 3 pt off misses it), then wait for `MTLSVideoP:<name>` / `MTLSAudioP:<name>`. The media panel is a virtual list: a card out of view is not in the tree, so the step scrolls the panel's AX scroll bar (background scroll-wheel events are dropped) until it shows. The HUD cursor goes to the time on the ruler and onto the new clip ("drag <name>"); it never visits the media panel. 剪映 reuses a free audio track, so sound effects share tracks. |
| `cut: {clip, at: [times]}` | Under the same lock: seek, then the split button (`cutoff`). The button cuts every clip under the playhead, selected or not, so a clip is cut while it is alone on the timeline. Clicking a clip to select it also moves the playhead to the click. |
| `calibrate` | With one clip on the timeline: finds the ruler (25.6 pt below the snapping switch), takes a rough scale from two clicks, then fits points per second and the x of 0 s from five clicks. Snapping must be off: with it on, a ruler click near a clip's edge lands on the edge (0.333 s read 0 s). Leaves the playhead at 0 s. |
| `verify: [{clip, at, dur} \| {clip, pieces}]` | The start `place` confirmed on the playhead, with the AX-position estimate `(centre - x0) / pps - dur / 2` beside it (it reads about one frame early). Pieces of a cut clip share one label and the timeline is virtual, so piece counts are a lower bound. |
| `align`, `add`, `snapping`, `plan` | Move a placed clip with `shift`; add cards at the current playhead; read or set snapping (teal on, white off, from a frame at the plan's `max_width`); return the rebuild's calls as text. |

## The rebuild

1. **start** (`act`): the longest clip at 0 s, snapping off, calibrate, then its cuts while it is the
   only clip.
2. **build** (`act_together`): up to five cursors place the other clips, split round-robin in time
   order; "seek, then add" runs under a per-app lock, so they take turns clip by clip.
3. **verify** (`act`): the report, then snapping as it was.

Measured 2026-12-16 on 剪映 12.0.0 with the 54-piece film (one picture cut 15 times, voice, music, 36
sound effects): 96 s in all, 61 s of it five cursors placing 38 files; zoomed checks of four cuts and
five sound effects found every one on its target frame.

## Schedules from a draft

From `draft_content.json`, each media file's first use on a video or audio track becomes a clip;
pieces cut from one file that follow each other on the timeline and in the file are joined back into
one clip. A file used twice, a piece that starts inside its file (trimmed) or plays at another speed
is listed under `skipped` with the reason, never placed wrong. Text tracks are ignored. 剪映 encrypts
a draft's content once it has opened the draft: use a copy saved before that, or a schedule JSON.

## Limits

- macOS, 剪映 12.0.0, the native executor. Names and offsets were read on 2026-12-16; a 剪映 update
  that renames controls breaks the steps with an error naming the missing control.
- The media panel must show the cards (it is not scrolled), and the timeline the clips. Each added
  file takes a new track; more tracks than the timeline shows need its scroll bar.
- One clip per file: the same file at two times is not supported.
- `align` without `from` after a service restart assumes the clip starts at 0 s.

## Checked live

On 2026-12-16, after the first version, the live run settled what the simulated editor could not:
the card's `.apply` element is the card; the "+" offset is (46, 25) pt; the ruler is 25.6 pt below the
snapping switch; ruler clicks do snap to clip edges while snapping is on; the split button cuts every
clip under the playhead.
