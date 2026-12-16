<p align="center"><img src="design/icon/OpenSkydive-1024.png" width="128" height="128" alt="OpenSkydive icon"></p>

<p align="center"><b>English</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a></p>

<p align="center"><img src="docs/images/demo-notes-pelican.gif" width="720" alt="The command bar takes &quot;Open Notes and draw a pelican riding a bicycle&quot;; OpenSkydive opens a note and draws the picture stroke by stroke"><br><sub>Typed into the command bar: “Open Notes and draw a pelican riding a bicycle”. A real recording, sped up.</sub></p>

# OpenSkydive

**Fast computer use for any AI agent.** Agents get one MCP call for each intent, waits run on the
local machine, and every action happens in the background. Vision runs on any model you choose: a
local model, an open-weight model, or a streaming one.

Most computer-use agents spend one model turn per action: screenshot, think, click, screenshot again.
OpenSkydive keeps that loop on your machine. The agent sends a whole plan, such as "click these three
buttons, then wait until the display says 56". OpenSkydive runs the plan and checks each step
locally: it reads accessibility text, compares frame hashes, or asks a small local vision model. It
returns once, with timings and the final state.

> OpenSkydive is an independent open-source project. It is not affiliated with, endorsed by or
> connected to OpenAI. See [NOTICE.md](NOTICE.md).

## Features

- **One call per intent.** Two MCP tools, `observe` and `act`. One `act` call carries a whole plan:
  clicks, keys, typing, scrolling, dragging, drawing and waits.
- **Local waits.** OpenSkydive checks each step on your machine. It reads accessibility text, compares
  frame hashes or asks a small local vision model, with no model round trip per click.
- **Vision on the model you choose.** Any OpenAI-compatible endpoint with image input: local Qwen4,
  Ollama, LM Studio, vLLM, llama.cpp or a hosted gateway. With streaming, a click target is used as
  soon as its coordinates arrive.
- **Its own macOS executor.** It needs only Accessibility and Screen Recording. No ChatGPT or Codex
  app, account or sign-in.
- **A macOS app (preview).** Menu bar and Dock, permission onboarding, settings and a command bar
  (Ctrl+Space opens and closes it by default). Type or speak an instruction, in English or Chinese:
  tap Left Control anywhere to start talking, or hold it while you talk. Ctrl+Option+Esc stops a run. All three
  keys can be changed in Settings.
- **A built-in agent.** The command bar runs its own planner on a local or open model. It streams its
  progress; you can steer it with a new message or stop it at any moment.
- **Safe defaults.** The service listens only on `127.0.0.1`, and its agent endpoints refuse browser
  requests. Browsers, password managers and terminals are never approved for control.
  `OPENSKYDIVE_TOKEN` adds a bearer token.

## Highlights

### Background mode (default)

The agent works in an app behind your windows while you keep typing in yours. OpenSkydive captures
one app window, not your whole screen. It clicks and types through the accessibility tree and posts
pointer events to that app only, so your pointer and your front app never move. Every MCP call
(`observe`, `act`) and every built-in agent run starts in this mode.

### Active mode (foreground, on request)

Ask for an app in front ("bring Calculator to the front", "把计算器切到前台") and the agent brings it
forward, launching it if needed, so you can watch every step. The agent never chooses this on its
own: an unrequested switch is refused and the work stays in the background. A new message replans;
the stop key ends the run. In both modes a cursor companion glides to each step's target with a
caption, while your real pointer stays where it is.

### Multi-agent access

Any MCP client connects over HTTP (`http://127.0.0.1:18790/mcp`) or stdio (`openskydive mcp`).
Nine clients have been connected and checked end to end; see [Supported platforms](#supported-platforms).
Several agents can work at the same time:

- One shared request queue runs one UI action at a time, so agents never fight over a window.
- Each agent gets its own on-screen cursor with its name.
- Settings → Connected agents lists every client with its calls, failures and last call.
- The command bar can hand its decisions to an attached agent, such as a Claude Code session
  ([guide](docs/clients/claude-code-channel.md)). The built-in planner is the fallback.

## Speed against traditional computer use

Traditional computer use spends one model turn on every action: take a screenshot, think, click,
take another screenshot. OpenSkydive takes the whole intent in one call and checks each step on the
Mac. On the same task, Claude needed fewer than half the turns and less than half the cost:

<p align="center"><img src="docs/charts/agent-loop.en.svg" width="900" alt="Model turns 3 vs 7, task time 19.6 s vs 22.9 s, cost $0.17 vs $0.43"></p>

### Compared with other computer-use tools

Each step is fast as well. The same seven background tasks ran through three tools in one session,
3 times each, and an independent readback checked every result
([harness](bench/compare/), [raw results](bench/compare/results/tools/)):

- **OpenSkydive**, with its own kernel.
- **The computer-use runtime inside the ChatGPT desktop app**, which LCU and the cc-computer skill
  also drive.
- **[agent-desktop](https://github.com/vercel-labs/agent-desktop)**, an open-source accessibility
  CLI for agents, in its headless mode.

<p align="center"><img src="docs/charts/tools-speed.en.svg" width="900" alt="Per-task time for OpenSkydive, the ChatGPT app runtime and agent-desktop"></p>

| | OpenSkydive | ChatGPT app runtime | agent-desktop |
|---|---|---|---|
| Runs passed | 21/21 | 20/21 | 21/21 |
| Fastest of the three (7 tasks) | 6 | 0 | 1 (Finder scroll) |
| Pointer moved or front app changed | never | never | never |
| Extra system event taps while working | 0 | 1 to 6 | 0 |
| Click on a pixel point | in the background | in the background | headless window-relative click; drag, hover and wheel need `--headed`, which moves the pointer |
| Find a target described in words | built in (`locate_click`, any vision model) | no, the agent's model reads the screenshot | no, the agent reads the tree |
| Needs | its own helper app | the ChatGPT desktop app | the CLI |

## Our own kernel: real background control

OpenSkydive does not drive another product's runtime: its macOS kernel is written in this
repository (`native/`, Swift). It runs as a small helper app, `OpenSkydiveNative.app`, with its own
Accessibility and Screen Recording grants, and it talks to the service over a local socket.

- **Sees one window.** It reads the target app's accessibility tree and captures that one window
  with ScreenCaptureKit. No capture stream stays open, and the window can be covered by others.
- **Clicks without the pointer.** It presses elements through accessibility actions. For a pixel
  target it posts the mouse event straight to the app's process, tagged with the window and the
  point inside it. The event reaches a covered window, or one on another Space, and your pointer
  does not move.
- **Types into the app, not the keyboard.** Keys and Unicode text go to the target process, so
  Chinese and emoji arrive intact while you keep typing elsewhere.
- **Leaves no trace.** Every operation must leave the front app, the key window and the pointer as
  they were. An operation that would need focus fails instead of taking it. In the comparison runs
  the count of system event taps stayed the same during every task; the ChatGPT runtime added up to
  six while it worked.

Two exceptions are documented in [native-executor.md](docs/native-executor.md): an inactive Electron
code editor takes focus for under a second and gets it back, and drawing on a canvas uses the real
mouse only when you ask for a picture.

## Product interface

Background mode. The command bar (Ctrl+Space) gets "Use Calculator to work out 12 × 34 + 5, then
365 × 24". OpenSkydive works Calculator behind the TextEdit window, and typing in TextEdit goes on
the whole time. A real recording; the part before the run is sped up.

<p align="center">
  <img src="docs/images/demo-background-calculator.gif" width="880" alt="Calculator works through both sums and ends at 8,760 while text keeps appearing in the TextEdit window in front">
</p>

Close-up of the drawing at the top: each stroke of the pelican, 2.5 times real speed.

<p align="center">
  <img src="docs/images/demo-pointer-closeup.gif" width="480" alt="The pointer draws the bicycle wheels, the frame and the pelican one stroke at a time">
</p>

Settings: shortcuts, the model provider and the agents connected to the service.

<p align="center">
  <img src="docs/images/settings-general.png" width="32%" alt="Settings, General tab">
  <img src="docs/images/settings-model.png" width="32%" alt="Settings, Model tab">
  <img src="docs/images/settings-agents.png" width="32%" alt="Settings, Agents tab">
</p>

## Supported platforms

| Operating system | Status |
|---|---|
| macOS | Available: service, MCP endpoint, native executor; menu-bar app and command bar in preview |
| Windows | Available: service, MCP endpoint, native executor with background control and foreground drawing; tray, HUD, global-hotkey, voice-dictation and three-page settings shell |
| Linux | Planned, behind the same executor interface (`src/executor/`) |

| Agent | Kind | Status |
|---|---|---|
| Claude Code | Terminal agent | Verified 2026-12-15, benchmarked |
| DeepSeek Harness (`dsh`) | Terminal agent | Verified 2026-12-15 |
| WorkBuddy | Desktop app | Verified 2026-12-15 |
| 豆包工作 / Doubao | Desktop app | Verified 2026-12-15 |
| Grok Bot | Desktop app, cloud agent | Verified 2026-12-15 |
| OpenCode | Open-source terminal agent | Verified 2026-12-16 |
| Oh My Pi (`omp`) | Open-source terminal agent | Verified 2026-12-16 |
| OpenClaw | Open-source agent | Verified 2026-12-16 |
| Hermes Agent | Open-source agent | Verified 2026-12-16 |
| Cindy | Open-source desktop app | Verified 2026-12-16 |
| Codex CLI, Grok CLI, Antigravity | Terminal agent, agent IDE | Standard MCP config |
| Any other MCP client | HTTP or stdio | Open protocol |

Configuration lines for each client are in [Connect an agent](#connect-an-agent).

## Measured (macOS, M5 Ultra, 2026-12-15)

| What | Result |
|---|---|
| Headless Claude, same pixel-only task (4 runs each) | median 3 turns vs 7, $0.17 vs $0.43, 19.6 s vs 22.9 s against step-by-step computer use |
| Local grounding (Qwen4-35B-A3B on oMLX, 20 buttons) | 20/20 hits; streaming median 557 ms, non-streaming 692 ms |
| AX plan (key + type + wait) through the app service | about 1 s |
| Built-in agent on Calculator through `POST /agent` (10 runs each, display checked independently) | local Qwen4 9/10, median 5.0 s, 4 turns; Gemma 4 26B on Google's gateway 10/10, median 19.9 s; Gemini Live (realtime, optional) 10/10, median 2.9 s, 2 turns; steer and stop pass on all three |
| Multi-target grounding, 6 buttons on one frame | one call 1143 ms, parallel 1302 ms, sequential 2103 ms; 30/30 agreement |

## Architecture

```
agents (Claude Code, Codex, Grok, Antigravity, DeepSeek Harness, any MCP client)
   │  MCP over HTTP: http://127.0.0.1:18790/mcp   (or stdio: openskydive mcp)
   ▼
HUD (macOS app) ── POST /agent, /agent/steer, /agent/stop · GET /events (SSE)
   ▼
OpenSkydive app service ── request queue (one UI at a time) ── js_reset after every request
   ├─ Agent: planner loop on any tool-calling chat model; streams, interrupts, steers
   ├─ Engine: plans, local waits (ax_contains / ax_absent / screen_changed / vision)
   ├─ Executor: background capture and input (macOS today)
   └─ Vision: any OpenAI-compatible model; streaming with early stop
```

- **Executor.** The default macOS executor is OpenSkydive's own helper, `OpenSkydiveNative.app` (inside
  OpenSkydive.app; `native/`): Accessibility tree, single-window ScreenCaptureKit capture, AX actions, keys and
  Unicode text posted to the target app, and background pointer events, without moving the pointer or the
  front app. It needs no ChatGPT or Codex. The optional `chatgpt` backend (`OPENSKYDIVE_EXECUTOR=chatgpt`)
  drives the computer-use runtime shipped with the ChatGPT desktop app instead; it starts that runtime directly from the installed app (signed by OpenAI; `chatgptApp` in the config
  file or `OPENSKYDIVE_CHATGPT_APP` names another copy; see NOTICE.md). Install the ChatGPT desktop app with
  its defaults; no ChatGPT or Codex sign-in, Codex activation or Codex CLI is needed. Each request is one turn that
  ends natively, so no event tap or capture stream outlives it, and text with Chinese or
  other non-keyboard characters is pasted in plain text runs. An app a task names is approved automatically;
  browsers, password managers and terminals never are. `openskydive trust allow|revoke|list` manages
  approvals by hand. A Linux backend is planned behind the same interface
  (`src/executor/`).
- **Vision.** Any endpoint that speaks Chat Completions with image input works. With
  `stream: true`, a grounding answer is used as soon as its coordinate pair closes, and generation
  stops there.

## Quick start

```sh
git clone https://github.com/Mars-CRM-Agent/OpenSkydive.git && cd OpenSkydive && npm install
npm link                                # puts the `openskydive` command on PATH
node bin/openskydive.js doctor          # executor and vision provider reachable?
node bin/openskydive.js serve           # app service on http://127.0.0.1:18790/mcp
node test/e2e-http.js                   # end-to-end check on Calculator (macOS)
node test/draw-win.js                   # end-to-end draw check in Paint (Windows)
```

## Connect an agent

| Agent | Registration |
|---|---|
| Claude Code | `claude mcp add --transport http openskydive http://127.0.0.1:18790/mcp` |
| Codex CLI | `~/.codex/config.toml`: `[mcp_servers.openskydive]` with `url = "http://127.0.0.1:18790/mcp"` |
| Grok CLI | `~/.grok/config.toml`: `[mcp_servers.openskydive]` with `url = "http://127.0.0.1:18790/mcp"` |
| Antigravity | `~/.gemini/config/mcp_config.json`: `"openskydive": {"url": "http://127.0.0.1:18790/mcp"}` |
| DeepSeek Harness (`dsh`) | `~/.dsh/cordis.patch.yml`: insert a `@deepseek-ai/dsh-mcp-client` entry with `transport: streamable-http` and `url: http://127.0.0.1:18790/mcp` ([guide](docs/clients/deepseek-harness.md)) |
| OpenCode | `~/.config/opencode/opencode.json`: `mcp.servers.openskydive` with `"type": "remote"` and `"url": "http://127.0.0.1:18790/mcp"` ([guide](docs/clients/opencode.md)) |
| Oh My Pi (`omp`) | `~/.omp/agent/mcp.json`: `"openskydive": {"type": "http", "url": "http://127.0.0.1:18790/mcp"}` ([guide](docs/clients/oh-my-pi.md)) |
| OpenClaw | `openclaw mcp add openskydive --url http://127.0.0.1:18790/mcp --transport streamable-http` (saves `mcp.servers.openskydive` in `~/.openclaw/openclaw.json`) ([guide](docs/clients/openclaw.md)) |
| Hermes Agent | `~/.hermes/config.yaml`: `mcp_servers.openskydive` with `url: "http://127.0.0.1:18790/mcp"` and header `X-OpenSkydive-Client: hermes-agent` ([guide](docs/clients/hermes-agent.md)) |
| Cindy (desktop) | Settings → Tools → External tools → Add MCP server: HTTP, `http://127.0.0.1:18790/mcp` (or ask Cindy to open the form) ([guide](docs/clients/cindy.md)) |
| WorkBuddy (desktop) | `~/.workbuddy-ai/mcp.json`: `"openskydive": {"type": "http", "url": "http://127.0.0.1:18790/mcp"}`, then Trust it under Custom connectors ([guide](docs/clients/workbuddy.md)) |
| 豆包工作 / Doubao (desktop) | 插件 · 技能 → 添加 → 新建自定义连接器: HTTP, `http://127.0.0.1:18790/mcp` ([guide](docs/clients/doubao.md)) |
| Grok Bot (desktop) | No local connector (its connectors run on Grok's servers); it calls the endpoint with curl through "Execution on this computer" ([guide](docs/clients/grok-bot.md)) |
| Any stdio-only client | command `node /path/to/OpenSkydive/bin/openskydive.js mcp` |

Set `OPENSKYDIVE_TOKEN` to require `Authorization: Bearer <token>` on the HTTP endpoint.

## Models

Any OpenAI-compatible endpoint with image input works: local Qwen4 on oMLX (measured), Ollama,
OpenRouter and others. Configuration, coordinate conventions and examples: [docs/models.md](docs/models.md).

## Tools

- `observe {app, screenshot?, ocr?}`: full accessibility tree, with element indices for `act`. When the tree
  has no content (WeChat, canvases) it adds the window's text, recognized on the Mac, with click pixels.
- `act {app, steps, until?, timeout_ms?, screenshot?, static_layout?}`: steps run in order. Each step is
  `{click: index | [x, y]}`, `{type}`, `{key}`, `{scroll: {target, direction, pages}}`,
  `{drag}`, `{strokes}`, `{draw}`, `{locate_click: description}` or `{wait: condition}`. A condition is `{ax_contains}`, `{ax_absent}`,
  `{screen_changed: true}` or `{vision: question}`. Always follow a `locate_click` with a wait: vision
  answers are leads, not proof.
- WeChat. Mac WeChat 4.x logs the account out ("For account security, log in again.") when it receives
  synthesized keyboard input, and logging back in needs the phone. `act` therefore refuses a WeChat plan
  that holds a `type` or `key` step before any step runs (`src/keyguard.js`); clicks, scrolls and
  `observe` work. Type and send WeChat messages yourself.
- Drawing. `{strokes: [[[x, y], ...], ...]}` drags in the background, which PencilKit canvases (Notes
  drawings, Markup, Freeform) take as taps. `{draw: [[[x, y], ...], ...]}` draws the same polylines,
  in window screenshot pixels, with the real mouse: the app comes to the front, each line is posted
  as HID events (`src/executor/pen.js`), then the pointer and the previous front app come back. Use
  it only when the user asks for a picture; a delegated run refuses it otherwise.

## Built-in agent

The HUD sends a plain-language instruction and OpenSkydive carries it out itself (`src/agent/`). A
planner loop runs on any OpenAI-compatible chat model with tool calling: local Qwen4 on oMLX by
default, or Ollama, LM Studio, vLLM, llama.cpp or a hosted open-model gateway.

- **Streaming throughout.** Model text streams to the HUD. Each tool call runs the moment its
  arguments are complete, while the model is still writing the next one.
- **Interrupt and steer.** A new message cancels the running model stream and the running step, then
  the agent replans with it. Stop ends the run within milliseconds.
- **Small tools, strict schemas.** `observe`, `click` (element index, description or pixels),
  `type_text`, `press_key`, `scroll`, `wait_for` and `open_app` each map to one engine plan. The
  arguments are validated before anything runs. Every result lists what changed on screen since the
  model last looked.
- **Its own settings on request.** "Open settings" ("打开设置界面") without another app named means
  OpenSkydive's own Settings window: the planner gets `open_settings` once the user mentions settings,
  and an attached Claude Code decider has it too. It opens `openskydive://settings`.
- **Front only on request.** `activate_app` brings an app to the front. The model is offered it only
  after the user asks for that in words ("bring Calculator to the front", "把计算器切到前台"); otherwise
  every app stays in the background and an unrequested call is refused.
- **Drawing needs a planner that can design a figure.** Once the user asks for a picture ("画", "draw",
  "sketch"), a hosted planner gets the `draw` tool and a note on how to draw. A local planner does
  not: it answers that drawing needs Claude deciding the command bar (`openskydive claude`) or a
  hosted model. A provider's `canDraw` overrides this.
- **Success comes only from tool results.** A turn without tool calls is the answer. Text the model
  writes is never treated as an action.

The HTTP API, its events, the agent settings and multi-target grounding are described in
[docs/built-in-agent.md](docs/built-in-agent.md).

## Roadmap

- [ ] macOS app: menu bar, permission onboarding, settings, the service under the app's own signature
- [ ] Control HUD: hotkey-summoned "talk or type" bar, listening state, stop, interrupt and steer, cursor companion
- [x] Built-in agent loop for the HUD on configurable local, open or streaming models
- [x] Multi-target grounding in one request
- [x] Native macOS executor without the ChatGPT app (default; Electron apps still to do)

## License

MIT. See [LICENSE](LICENSE).
