# Recorded comparison: OpenSkydive, Skydive, Freefall

Ten everyday Mac tasks, each given to three computer-use agents as the same typed English
instruction, recorded and put side by side. The scenarios (fixture, instruction, independent
readback, reset) live in [`scenarios/`](scenarios/); this directory records and composes them.

## Run

```sh
# one take: one scenario, one tool (osd | skydive | freefall)
node bench/compare-video/take.js dark-mode osd --out <dir>
node bench/compare-video/take.js dark-mode osd --out <dir> --rehearse   # no recording, no Return

# Skydive takes in one queue hold (usage-pause Continue pressed at most once per batch, never above 80 %)
node bench/compare-video/skydive-batch.js dark-mode game-2048 --out <dir>

# the side-by-side clip of one scenario, then the reel with the scoreboard
node bench/compare-video/compose.js dark-mode --out <dir>
node bench/compare-video/compose.js --reel --out <dir>
```

`<dir>` defaults to `$COMPARE_VIDEO_OUT`, else `~/Movies/OpenSkydive/compare-video`. A take writes
`takes/<scenario>/<tool>.mov`, a contact sheet `takes/<scenario>/<tool>-sheet.png` and a row in
`results.json`; compose writes `composed/<scenario>.mp4` and `composed/reel.mp4`.

## What a take does

1. Queues itself on the host-wide live queue (`openskydive queue --app <scenario apps>`), with
   `FOCUS_STEAL_OK=1`: Skydive works in the foreground and Freefall brings its box to the front.
2. Silences the other two tools so only one can hear the prompt: OpenSkydive's bar and Skydive's
   launcher are closed, Freefall's box is closed, and Freefall is quit during Skydive takes (both
   bind ⌃Space; the harness never presses ⌃Space).
3. Clean frame ([`lib/clean.js`](lib/clean.js)): every app that is not the scenario's or a tool's is
   hidden (and shown again after), the appearance is Dark unless the scenario owns it, the keyboard
   input source is ABC (an input method would rewrite the typed prompt), and the pointer waits
   outside the recorded region. Only an 800x1340-point region at the top centre of the main display
   is recorded; the scenario's windows are parked inside it. Personal text the scenario apps show
   (the user's name, email addresses, the Family row) is found by accessibility and blacked out
   while recording. Any other window that enters the region is logged in the row's `dirty` list.
4. Scenario setup; the readback must fail before the instruction is given.
5. Records the region with ffmpeg (AVFoundation screen input, VideoToolbox HEVC, constant 30 fps).
6. Gives the instruction:
   - **OpenSkydive**: sends the instruction to the built-in planner (`POST /agent` with the
     planner's `provider`, so it is never handed to an attached MCP agent). The command bar stays
     closed (an HTTP run does not show in it); OpenSkydive's labelled cursor shows the run.
   - **Skydive**: by voice, its main input. For the take the default microphone is the BlackHole 2ch
     virtual device and Skydive's launcher is in its voice form (`skydive.launcherInput = voice`); the
     instruction is spoken into it with `say -v 'Zoe (Premium)' -r 170 -a "BlackHole 2ch"`, never to the
     speakers. t0 is the end of playback and `speech_ms` is logged; the microphone, the preference
     and the input device are put back after the take (also after a crash). `SKYDIVE_INPUT=typed` keeps
     the typed route, which on 2026-12-17 never reached Skydive's launcher (keys went to the front
     app; the take stops and clears ChatGPT's composer if they land there).
   - **Freefall**: ⇧⌘Space opens its command box; the focused field is verified by accessibility,
     the prompt typed and read back, Return. "Let the model see Freefall" is turned on for the take
     so its pointer and pills appear in the recording, and put back after.
7. t0 is that Return (or the request). The readback runs every 250 ms until it passes, 180 s pass,
   or 10 s after the tool says it is done. `ms` runs from t0 to the start of the readback that
   passed; pass never rests on a tool's own answer.
8. Stops the tool, records 2.5 s more, resets the scenario and puts everything back. What the clean
   frame changed is kept in `<dir>/.take-state.json` until it is undone, so a take that crashed is
   undone by the next one.

## Compose

A scenario clip is 3840x2160: the instruction on top, OpenSkydive | Skydive | Freefall below, each
pane labelled with the tool, its model and version. The panes are synced at t0 with one second
before it. The band under each pane counts from t0 and stops at that tool's result, which then
shows as a PASS or FAIL badge, with the pane outlined in the same colour; a pane whose tool ended
early holds its last frame. The reel joins the clips in scenario order and ends on a scoreboard.
Labels are drawn with AppKit ([`lib/cards.js`](lib/cards.js)); decoding, scaling and encoding run on
VideoToolbox only.
