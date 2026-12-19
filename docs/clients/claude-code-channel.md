# Claude Code as the command bar's decider

The command bar (HUD) sends what the user says or types to `POST /agent`. By default the service hands
it to an attached MCP agent, so that agent's big model makes every decision. The service only
executes the agent's tool calls: locate_click, waits, typing and the other plan steps run locally on
the fast vision model. The built-in planner (`src/agent/loop.js`) is the fallback when no agent is
attached and its model is available. No model has to be installed: when the planner's model is a local
server that does not accept connections (no oMLX or Ollama on this computer), the words go to the
MCP agent instead (`src/agent/reach.js`).

## Start the deciding session

```sh
openskydive claude                      # uses agent.claudeModel from config.json if set
openskydive claude -- --model sonnet    # extra claude flags after -- (sonnet is much faster than opus)
```

This starts an interactive Claude Code session in `~/.local/state/openskydive/claude`. The session
loads only the OpenSkydive channel bridge (`openskydive channel`, a stdio MCP server) and
pre-allows its tools: `observe`, `act`, `open_app`, `open_settings` (OpenSkydive's own Settings window), `resize_bar` (scales the command bar) and `reply`. Claude Code asks you once per start
to confirm the development channel (`--dangerously-load-development-channels server:openskydive`):
choose "I am using this for local development". Keep the session open; the bridge attaches to
`GET /channel/attach` and `/health` then reports `models.agent.kind: "mcp"`.

The session is lean: `--setting-sources ""` (no user or project settings, so no hooks, plugins,
CLAUDE.md, auto memory or advisor), `--disable-slash-commands` (no skills), `--tools ""` (no
built-in tools) and a two-sentence `--system-prompt`; the channel bridge's instructions and its four
tools are all the model reads before a task. Measured 2026-12-16 on Claude Code 2.1.348 with Sonnet:
the first request carries about 3.9K tokens instead of 42K, and no hook runs on a prompt, a tool call
or a stop (a full session here ran about 500 hooks in one afternoon, up to 1 s each). One
`--settings` flag sets `skipDangerousModePermissionPrompt` and `advisorModel: "off"`: without user
settings a launcher's `--dangerously-skip-permissions` stops at the bypass warning, whose default is
"No, exit". Claude Code keeps only the last `--settings` flag, so do not add another one.
`agent.claudeFull: true` in `config.json` (or `OPENSKYDIVE_CLAUDE_FULL=1`) starts a full session,
and a `--system-prompt` after `--` replaces the short one.

The session runs at `--effort low` (`agent.claudeEffort`, or `OPENSKYDIVE_CLAUDE_EFFORT`; `"default"`
passes no flag, and an `--effort` after `--` wins). Measured 2026-12-16 with the lean session on
18790: Opus at its default effort took a median 12.5 s per Calculator task (first action 6.0 s).

On this host, an agent starts the session through `limit-resume`, which picks the Claude account
with quota left; `script-guard` refuses a Claude tab on a hand-picked account. Answer the
development-channel prompt in that tab:

```sh
limit-resume launch --cwd /Volumes/MarsWork/Workspaces/OpenSkydive --title "OSD·决策" \
  --claude-args "$(openskydive claude --args)" --prompt "You are the OpenSkydive command-bar decider. ..."
```

`openskydive claude --args` writes the bridge config and prints the flags only. Orca opens tabs only
in a workspace it manages, so `--cwd` is the repository; the lean flags keep its instructions out.
Leave out `--no-advisor`: the advisor is already off, and its `--settings` would replace the lean one.

Requirements: Claude Code with channels (checked on 2.1.347), signed in with claude.ai or a Console
API key. On Team and Enterprise plans an admin may have to enable channels. Channels do not work
with `claude -p`.

## What happens to a task

1. The service pushes the user's words, with the `[Pointer: ...]` context line, as a
   `notifications/claude/channel` message with a `run_id` attribute.
2. Claude calls `observe`, `act` and `open_app`. The HUD gets the same `status`, `tool` and
   `step` events as with the built-in planner, so the cursor companion follows each step.
3. Claude ends the task with `reply(run_id, text, standby: true)`. The service emits that text as the
   run's `final` event, then keeps the call open for up to 150 s (`OPENSKYDIVE_STANDBY_MS`): the user's
   next command-bar words come back as its result, in the same `<channel ...>` format, instead of a
   channel push. A follow-up then skips what a new prompt costs in Claude Code (prompt hooks, about
   1.6-3.9 s here) and reaches the model about 0.1 s after the user's words are checked. Measured
   2026-12-16 on Claude Code 2.1.348: a tool call may block for at least 160 s.
4. A reply for a run the service no longer knows (it restarted during the task) is still sent to the
   command bar as that run's `final` event; the HUD reconnects within 3 s and shows it.

Steer and stop are handled in the service, because a channel message reaches a busy session only
on its next turn:

- Steer aborts the `act` in flight (within about 200 ms) and returns the user's words as that
  call's result. A call that starts while words are unread is not run. Words that no call picked up
  within 4 s are pushed over the channel; until the agent gets its next tool result, its calls are not
  run (it planned them without those words) and its reply is not final.
- Stop aborts the `act` in flight, ends the run, and refuses that run's later calls.

## Threads and memory

A delegated run works on the same thread as the built-in planner. The `thread` argument of `/agent`
works the same way: `continue` (the default) joins the current thread unless it has been idle for
15 min, `new` starts a fresh thread, and a steer of a finished run continues that run's thread.
`/agent`, `/agent/steer` and the `final` event return `thread_id`.

What the thread log keeps: the instruction with its `[Pointer: …]` line, steers, each tool call
with its result as text, and the answer. AX states are tagged `state` with a short head; images are
never logged. After the run, the built-in planner's provider observes the thread in the background,
as it does for its own runs (`GET /agent/thread`).

What the deciding agent is told with each task (`src/agent/carry.js`):

| Case | Task text |
|---|---|
| The thread has no history | "New command-bar conversation (thread …). Earlier command-bar tasks are not part of this one." |
| This bridge was already given the thread, and the observations have not changed | "Continuing command-bar conversation (thread …)." and the instruction |
| Otherwise: another agent session, other observations, or a switched thread | A `<thread-memory>` block (observations, current task, a compact transcript of the unobserved runs; about 2.5K tokens at most), then "Continuing …" |

The bridge has a fixed id for its whole process. When its stream drops and it reattaches, it is not
sent the block again. A new session is sent the block. So is any session after a service restart,
because the service keeps what it has delivered only in memory.

## Resident follow-ups

A follow-up that only names a new amount ("再往后 5 秒", "向前10秒", "back 2 seconds") runs in the service
with no model turn, once the agent has made that edit with a `{shift}` act step (`src/shift.js`: find the
element by its AX text, switch `toggle` off, drag, read the `readout` timecode, correct, switch `toggle` back).
`src/agent/resident.js` replays the last shift with the new amount when all of these hold: the run is on the
thread the shift was made on and that thread is not idle, no run is in progress, the shift is under 15 min old,
and the words are only a direction and an amount (`src/agent/followup.js`; words the first task used, such as
"BGM", may stay). Anything else goes to the agent. The run is logged on the thread, and the agent's next task
starts with a note of what was done without it (`thread.localNotes`). `agent.resident: false` turns it off.

Measured on 剪映 (draft with a 2:17 背景音乐 clip, 2026-12-16): `shift` landed +10.00, -5.00 and -4.93 s for
10, -5 and -5 (tolerance 0.1 s) in 4.0, 2.3 and 1.4 s of service time; a pixel-estimated drag had landed
9.07 s, and snapping turned an exact 10 s drag into 10.67 s (cmd or alt held during the drag do not stop it).

## Drawing

For "画一个鹈鹕骑自行车" the bridge's instructions tell Claude to open a canvas (in Notes: a new
note, the drawing button, the pen), look at a screenshot of it, design the whole figure as
polylines in that screenshot's pixels and draw it in one `act` with a `{draw: ...}` step. That
step uses the real mouse: Notes comes to the front while it draws, then the pointer and the previous
front app come back. Background drags (`strokes`) do not draw on PencilKit canvases. A delegated
run refuses `draw` when the user's words do not ask for a picture.

## Choosing the decider

`agent.decider` in `config.json` sets who decides, and you can switch it live from the command bar's
`Agent · …` capsule menu, from **Settings → Model → Agent**, or via `GET/POST /agent/decider`
(`{decider?, provider?, bridge_id?, claude_model?}`):

| Value | Who decides |
|---|---|
| `auto` (default) | The attached agent; with none attached, the built-in planner, unless its model is a local server that is not running: then the agent (a task with no agent attached says how to connect one) |
| `mcp` | Always the agent; a task fails with a clear message when none is attached |
| `local` | Always the built-in planner (`agent.provider`, or the active vision provider) |

To switch the Claude Code model itself: set `agent.claudeModel` (for example `"sonnet"`) and
`agent.claudeEffort` in `config.json`, from the command bar's `Agent` menu (the Claude Code chip rows),
by typing "切到 sonnet" or "claude 思考强度 high" into the bar, or in **Settings → Model → Agent**, for new
`openskydive claude` / `openskydive claude --args` launches (a running session keeps what it started with), or run `/model sonnet` inside a running Claude Code session. If multiple channel sessions
are attached (for example one on Sonnet and one on Opus), pick between them from the HUD's `Agent`
capsule or `POST /agent/decider` with `bridge_id`.

A request that names `provider` (for example `node test/e2e-agent.js --provider local-qwen4`) always
uses the built-in planner. Benchmarks of the local planner must pass it.

After a service restart, a bridge that was attached within the last 20 s counts as attached, and the
next task waits up to 5 s for it to reattach. Before this grace, such a task would go to the
built-in planner.

## Verified (2026-12-15, Claude Code 2.1.347, Opus 5.5, Team account)

| Check | Result |
|---|---|
| Calculator "12*34+5" through `POST /agent` | First `act` at 5.1 s, final "413" at 12 s |
| Steer 7 s in ("7*7 instead") | Running `act` aborted in 170 ms, final "49" at 15.8 s |
| Stop while `act` runs | `act` aborted at once; Claude reported that nothing more ran |
| Task sent 0.3 s after a service restart | Waited for the bridge to reattach (0.34 s), then delegated |
