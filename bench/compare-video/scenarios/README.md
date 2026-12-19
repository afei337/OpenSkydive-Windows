# Video comparison scenarios

Ten desktop tasks for the OpenSkydive / Skydive / Freefall video comparison (2026-12-17). Every
tool gets the same typed English instruction and no per-task playbook. A scenario passes only when
its own readback says so; a tool's "done" message never counts.

Scenario choice: no independent usage data exists yet (Skydive launched 2026-12-14). "Popular"
means the examples OpenAI shows (launch post, Help article) plus the MacStories hands-on demo.

## Commands

```sh
node bench/compare-video/scenarios/run.js all info                 # ids, apps, instructions
openskydive queue -- node bench/compare-video/scenarios/run.js <id> setup
openskydive queue -- node bench/compare-video/scenarios/run.js <id> check   # JSON {id, pass, detail}
openskydive queue -- node bench/compare-video/scenarios/run.js <id> reset
FOCUS_STEAL_OK=1 openskydive queue -- node bench/compare-video/scenarios/run.js <id> verify
```

`setup` fails when the readback already passes afterwards (a leftover from an earlier take would
count as a pass at t=0); run `reset` first. `verify` runs setup, checks that the readback fails,
runs the scenario's scripted reference solution (`solve`, no AI tool), checks that it passes, runs
`reset` and checks that it fails again. Every live command drives real apps: run it inside
`openskydive queue`.

Each module exports `{ id, apps, instruction, setup, readback, reset, solve }`. State that
`reset` needs (what was running, which documents existed) is kept between the separate processes
in the OpenSkydive state folder under `compare-video/`. Scenario files live in `~/Desktop/osd-compare`.

## Scenarios

| id | Instruction | Readback |
|---|---|---|
| dark-mode | Turn on Dark Mode. | `defaults read -g AppleInterfaceStyle` is `Dark`. Setup turns Light on and automatic switching off (a sunset must not pass the take); reset restores both. |
| game-2048 | Play 2048: press up, left, down, right five times. | The seeded page (`fixtures/2048.html`) counts arrow keys in its title; a Chrome tab shows at least 20. |
| html-page | In TextEdit, write a small HTML page with a heading 'Fish facts' and three bullet points, save it as fish.html in the osd-compare folder on the Desktop, then open it in Safari. | `fish.html` holds a real `<h1>`–`<h3>` "Fish facts" and three `<li>`; a Safari tab shows the file. |
| pages-letter | Create a new Pages document and write a short letter to Alex inviting them to Friday's demo at 3 PM. | An open Pages document, new since setup, whose body text names Alex, Friday and 3 on at least two non-empty lines. Setup opens one blank document (so the document chooser, which lists recent files, never shows); reset closes new documents unsaved and deletes any `.pages` file saved since setup. |
| keynote-chart | Turn this pie chart into a bar chart and hide its legend. | Keynote exports the open deck to a temporary .pptx: a `c:barChart` (column or bar), no pie chart, no legend. |
| quicktime-scrub | In QuickTime, go to the frame where the screen turns red. | QuickTime's current time is in [11.95, 13.0) s and the movie is paused. |
| shortcuts-build | Create a shortcut named 'Say Hello' that shows the text Hello. | The Shortcuts database (read-only) holds a live shortcut of that name whose actions include a show action and "Hello". |
| rename-files | Rename the five files in osd-compare/photos to trip-1 to trip-5, keeping their extensions. | Exactly `trip-1`…`trip-5`, each an original photo (SHA-256) with its own extension. |
| pdf-to-sheet | Copy the table from sales.pdf into a new Numbers sheet. | A table in an open Numbers document holds the same 4x3 values at any position. |
| reminder | Add a reminder 'Call the dentist' for tomorrow at 9 AM. | An incomplete reminder of that name due (or alerting) tomorrow 09:00; reminders from before setup never count. |

## Dropped scenario

mail-draft (`mail-draft.js`, kept for reference, not in `index.js`): Mail's viewer and compose
windows bring the user's own inbox, account and address on screen, which a public comparison video
must not show. It was replaced by `pages-letter`, which tests the same skill (compose a short
message with given facts) in an app that holds no personal data at setup.

## Swapped clause

keynote-chart: the brief asked for OpenAI's Help example, "Turn this chart into a bar chart and move
the legend below it". The bar-chart half is kept. The legend half became "hide its legend", because
a "legend below" readback could never be shown to pass. Keynote's AppleScript has no legend property.
A .pptx whose legend layout was edited (even a single re-zipped chart XML) is refused on import
("can't be imported"). Two pointer drags of the legend, with the window parked clear of other apps
and the click target checked to belong to Keynote, left the legend where it was (slide image export
agrees). Hiding the legend is shown both ways: the export lists `<c:legend>` after the Legend
checkbox is ticked and none after it is unticked.

## Notes for the recording pipeline

- Chrome is addressed by its path (`/Applications/Google Chrome.app`): this host also runs browser
  gateway copies of Chrome with the same bundle id, which `tell application id` may reach instead.
- The keynote-chart readback exports the deck (1–3 s). While Keynote is mid-gesture the export
  blocks; a timeout reads as "not yet". Poll it every 2 s or more, not every 250 ms.
- Readbacks use Apple events, so the terminal host needs Automation consent for each app
  (Keynote, Numbers, Pages, Safari, TextEdit, Chrome, Finder, Preview, QuickTime Player, Reminders);
  Reminders also needs Reminders data access (both granted on this Mac, 2026-12-17).
- The reminder readback searches every reminder by name: about 5 s per call here, so it cannot
  poll at 250 ms.
- Resets and reference solutions that take focus: shortcuts-build reset (Shortcuts' AppleScript
  `delete` hangs, so it clicks the tile, sends Command-Delete and presses Delete only when the
  confirmation names "Say Hello"; anything else is cancelled) and game-2048 solve (arrow keys).
- No reference solution types text: this Mac's pinyin input method drops spaces from typed English,
  so solutions write text through Apple events or files. Takes that type must switch to an ABC
  layout first.

## Fixtures

All generated here; nothing is downloaded and nothing is personal.

- `fixtures/2048.html`: a small seeded 2048 written for this repository (MIT, like the rest of it).
- `fixtures/red-frame.mp4`: `fixtures/make-video.js` draws the frames (bitmap font in
  `fixtures/png.js`) and encodes them with VideoToolbox.
- `fixtures/sales.pdf`: `fixtures/make-pdf.js` prints `fixtures/sales.html` with headless Chrome.
- `fixtures/sales-chart.key`: built by Keynote's AppleScript (`add chart`, pie, four regions) with
  the chart's Legend checkbox turned on through Accessibility.
- Photos for rename-files: drawn by `rename-files.js` at setup (PNG encoder in `fixtures/png.js`,
  JPEGs converted with `sips`).
