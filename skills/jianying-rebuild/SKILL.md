---
name: jianying-rebuild
description: Put clips on a 剪映 (Jianying Pro for Mac) timeline at exact times with several cursors, then check every start to the frame.
metadata:
  triggers: 剪映, Jianying, JianyingPro, 剪映专业版
  playbook: true
---

# 剪映 timeline work with several cursors

Use this when the user wants material placed on a 剪映 timeline at given times (rebuild a cut, line up
sound effects, "剪一遍", several mice at once). For anything else in 剪映 (titles, effects, export),
observe and act as usual.

Never work by screenshot coordinates or guessed scales here. The `jianying` act step finds every
control by its accessibility name, measures the timeline itself, and reads 剪映's own frame counter:

| Step | Does |
|---|---|
| `{"jianying": {"open": "<draft name>"}}` | opens the draft from 剪映's home page by its title (the list order changes with every opening, so never click a remembered point) |
| `{"jianying": {"place": [{"name": "ding.wav", "at": 7.6961}]}}` | moves the playhead to the time (closed loop on 剪映's frame counter), then clicks the file's media card and its "+": the clip appears there and the plan's cursor moves onto it |
| `{"jianying": {"cut": {"clip": "picture.mp4", "at": [2.583, 9.633]}}}` | moves the playhead to each time and splits there; the split button cuts every clip under the playhead, so cut a clip while it is alone on the timeline |
| `{"jianying": {"calibrate": true}}` | measures the timeline's points per second from ruler clicks (needs one clip on the timeline) |
| `{"jianying": {"verify": [{"clip": "ding.wav", "at": 7.6961, "dur": 1.697}, {"clip": "picture.mp4", "pieces": 16}]}}` | each start as placed (the playhead frame), with an estimate from the clip's position |
| `{"jianying": {"snapping": "off"}}` | snapping off (also `on`, `read`, `restore`); keep it off while placing, ruler clicks near a clip edge snap to it |
| `{"jianying": {"plan": {"draft": "<draft name>"}}}` | the whole rebuild as ready calls (no clicks); also `{"file": "<schedule.json>"}` or `{"clips": [{"name", "at", "dur"}]}` |

Add `"fps": 25` (or the draft's rate) to a step when the draft is not 30 fps. `app` is `剪映`.
"Move the playhead, then add or cut" runs under one lock, so up to five cursors in one
`act_together` place clips without moving the playhead under each other.

## Rebuild a timeline

1. `{"jianying": {"open": "<draft>"}}` for the draft that holds the material. Never open a draft
   the user called finished or final unless they asked to change it.
2. Get the calls: one act with `{"jianying": {"plan": {...}}}` naming where the times come from: the
   user's own list (`clips`), a schedule JSON (`file`), or another draft whose cut to copy (`draft`,
   a draft 剪映 has not opened since it was saved; an opened one is encrypted and the step says so).
3. Send the calls it returns, in order, each exactly as written:
   1. **start**, `act`: the longest clip at 0 s, snapping off, calibrate, and its cuts.
   2. **build**, `act_together`: up to five cursors place the other files at their times; each clip
      appears where its cursor stands.
   3. **verify**, `act`: one line per clip, then snapping back as it was.
4. Reply in one sentence with how many clips are on their frame.

If a call fails, its error says what to do: send the failed plan's remaining entries again.

## Why these steps

Measured in 剪映 12.0.0 for Mac on 2026-12-16: dragging a card from the media panel to the timeline
does nothing in the background, while the card's "+" corner works; snapping pulls a clip dragged
10 s onto a neighbour's edge (10.667 s); a scale read off a screenshot was 1.5% off and put clips 2-3
frames late at 70 s, while the ruler-and-playhead measurement put every clip on its frame. With these
steps four cursors rebuilt a seven-clip cut in about 34 s.
