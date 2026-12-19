# Antigravity (agy) as the command bar's decider

`openskydive antigravity` makes Antigravity's CLI (`agy`) the agent that decides the command bar's
tasks, the role `openskydive claude` gives Claude Code ([claude-code-channel.md](claude-code-channel.md)).
Both deciders read the same context: the same system prompt, the same server instructions
(`src/channel/instructions.js`, with the platform's words for the computer and the drawing canvas) and the
same task text (`src/agent/carry.js`: new or continuing conversation, `<thread-memory>`, `[Pointer: ...]`).
Both have the OpenSkydive tools and nothing else.

## How it differs from Claude Code

Antigravity has no Claude Code channels, so the launcher holds the channel itself:

1. It attaches to `GET /channel/attach` like the Claude Code bridge, as client `antigravity/<version>`.
2. It keeps one agy session open in stream-json mode (`--input-format stream-json
   --output-format stream-json`): each task or correction becomes one NDJSON line on agy's stdin,
   `{"event": "user", "message": {"role": "user", "content": "<channel ...>...</channel>"}}`, and agy
   runs one turn per line in the same conversation.
3. agy runs as a custom agent, `openskydive-decider`, which the launcher writes to
   `<state dir>/antigravity/.agents/agents/openskydive-decider.md` (agy's working folder). Its system
   prompt is the system prompt and the server instructions that Claude Code gets as `--system-prompt` and
   as the MCP server's instructions. `excludeDefaultComponents: true` drops agy's default prompt sections
   and built-in tools (shell, files, browser), as `--tools ""` does for Claude Code; `inheritMcp: true`
   keeps the MCP servers. Without it, a first run on Windows spent its first minute looking for 剪映 with
   shell commands and started it with `Start-Process`.
4. agy calls `observe`, `act`, `open_app` and `reply` through its MCP server `openskydive-decider`: the
   channel bridge in tools-only mode (`openskydive channel --tools-only`, stdio), which forwards calls to
   `POST /channel/call` and does not attach. agy keeps MCP servers in one global config
   (`~/.gemini/config/mcp_config.json`), so every launcher on the machine shares one `openskydive-decider`
   entry. It names no port: each launcher starts its agy session with `OPENSKYDIVE_PORT` set to its own
   service's port, and agy passes that environment on to the bridge it starts. At start the launcher keeps an
   entry that is shareable (enabled, no port of its own, its checkout's `bin/openskydive.js` still there),
   even when another checkout wrote it, and registers its own with `agy mcp add` only otherwise. So a second
   `openskydive antigravity` (another checkout or port) never takes over the first one's decider. The distinct
   name never replaces a plain `openskydive` entry.
5. `reply(run_id, text, standby: true)` waits for the user's next words as it does in Claude Code; agy
   accepts a tool call that blocks the full 150 s.
6. When agy exits, the launcher starts a new session and attaches with a new bridge id, so the service
   sends the thread's memory again.

## Start

```sh
openskydive antigravity                                # agy's default model, --effort low
openskydive antigravity -- --model gemini-4-neon-high  # extra agy flags after -- (--agent replaces ours)
```

| Setting | Config (`agent.*`) | Environment |
|---|---|---|
| Model | `antigravityModel` | `OPENSKYDIVE_AGY_MODEL` |
| Effort (`default` passes none) | `antigravityEffort` (default `low`) | `OPENSKYDIVE_AGY_EFFORT` |
| agy binary | | `OPENSKYDIVE_AGY_BIN` (default: `%LOCALAPPDATA%\agy\bin\agy.exe` on Windows, else `agy`) |
| Service port | | `OPENSKYDIVE_PORT` |

Requirements: agy 1.5 or later (stream-json input), signed in (`agy` once in a terminal). On Windows, run
the launcher in the signed-in desktop session, like the service: a scheduled task with an interactive logon,
not an SSH session. agy signed in from an SSH session keeps its login in a file store instead of the
Credential Manager; a launcher started with `SSH_CONNECTION` set uses that store.

## Windows

The service and the decider both run on the PC; `docs/windows-executor.md` covers the helper. Drawing on
Windows uses Paint (画图): open it with `open_app` and `front: true` (Paint renders its window only after it has
been in front), take a screenshot of the empty canvas, then one `{draw: ...}` step. The service draws with
`SendInput` in the foreground (`src/executor/pen-win.js`), then puts the cursor and the previous front window
back.

## Measured

Windows 11 (Chinese display language, 2560 x 1440 at 100 %), agy 1.5.32 with `gemini-4-neon-high`, service
and decider in the signed-in session, 2026-12-16:

| Task | Result |
|---|---|
| "不要操作任何应用，直接用一句话回答：1+1 等于几？" | `reply` in 5.1 s; the standby call then waited the full 150 s and agy's turn ended `SUCCESS` |
| "打开剪映，新建一个草稿；然后打开画图，画一个鹈鹕骑自行车。" | 12 tool calls, 295 s: 剪映 found in the Start menu and started in the background, 开始创作 clicked in the background (a new draft "12月16日" opened in the editor), Paint raised with `open_app` `front: true`, one `draw` step of a pelican on a bicycle (31 s with the real mouse), reply "已在剪映中新建了草稿，并在画图里画好了鹈鹕骑自行车。" |

In that run the decider lost about two minutes on Paint's toolbar (background clicks on XAML answer
`needs-focus`) and on `locate_click` with no reachable vision model. Two later runs found two more faults, both
fixed: a name remembered as `JianyingPro.exe` was never looked up again once 剪映 had quit, and a failed act's
full-size screenshot replaced the 1000 px coordinate space a drawing had been designed in (it landed scaled down
in a corner). Screenshots now keep the app's last `max_width` and state their pixel size.

Rerun on the pushed code (same task, same model): 9 act and open_app calls, about 5.5 min; new draft "12月16日 (3)"
in 剪映's editor, a complete pelican on a bicycle centred on Paint's canvas (one 40 s `draw`), reply
"已在剪映中新建了一个草稿，并在画图里画好了一只骑自行车的鹈鹕。". Open: a background click on 剪映's 开始创作 card did not
always open the editor; a short background drag on it did.
