# Mars over MCP

Status: verified end to end on 2026-12-16 with a development build of the Mars macOS app and its helper, against a Mars test environment: a Mars conversation read Calculator, ran `12*34+5=` and answered `413`; the switch off, OpenSkydive unreachable and a refused app (Safari, Terminal) each gave the expected answer. On 2026-12-17 a Mars conversation handed a whole task to the built-in agent (`POST /agent/task`), which answered `413`; a second run that came while a task was in progress was refused as busy, and a held `cmd+delete` step ran only after the user's answer.

| Item | Value |
|---|---|
| Client | Mars (MarsDataAI), the website (DMG) build for macOS; its background helper is the MCP client |
| Transport | Native Streamable HTTP, stateless: one `tools/call` per request to `http://127.0.0.1:18790/mcp` |
| Client name | `Mars` (header `X-OpenSkydive-Client: Mars`), shown on the HUD |
| Tools used | `observe`, `act`; whole tasks through `POST /agent/task` ([agent-task.md](../agent-task.md)) |
| Install | Separate: Mars never bundles or installs OpenSkydive |

## How it works

Mars is a cloud assistant. Its macOS app installs a small background helper that keeps one signed-in connection
to the user's Mars account. When the user asks Mars to read or operate an app on this Mac, from the Mac or from
Mars on a phone or the web, the request travels over that connection to the helper, and the helper calls the
local OpenSkydive service on `127.0.0.1`. OpenSkydive itself stays local: Mars never exposes the service to the
network and never calls it from the cloud.

## Setup

1. Install OpenSkydive and open it once, so its service is healthy (`curl -s http://127.0.0.1:18790/health`).
2. In Mars on the Mac, open Settings → Connected Platforms and turn on **Allow Mars to control this computer**. It is off
   by default, per computer, and only the owner can turn it on, on that Mac.
3. Mars has no setting for `OPENSKYDIVE_TOKEN` yet and sends no `Authorization` header: a service started with a
   token answers 401, which Mars reports as not allowed.

## Rules Mars adds

- Mars refuses some apps before any request reaches OpenSkydive: browsers, password managers, terminals,
  System Settings, Mars itself and OpenSkydive itself.
- A step that would send, pay, transfer, delete, post or type a password stops before it runs. Mars asks the
  user in its conversation and continues only after the user confirms that exact step.
- A plan has 1-20 steps (click, type, key, scroll, drag, locate_click, wait); its waits add up to at most
  100 s, so a plan answers within Mars's own deadline.
- Screen content is treated as untrusted. It answers the current request only; Mars does not store it in its
  memory or records, and screenshots are not kept in the conversation history.
- Each answer names the computer it ran on, so a request from a phone says which Mac acted.

## Verify

With Mars signed in, the switch on and OpenSkydive running, ask Mars:

```text
Use Calculator on my Mac to compute 12*34+5 and read me the result.
```

Mars reads Calculator (`observe`), runs one `act` plan (`{type: "12*34+5="}` and a wait for `413`), and answers
`413`. Turn the switch off and ask again: Mars answers that control of this computer is off. Quit OpenSkydive and
ask again: Mars asks you to install or open OpenSkydive.

## Known limits

- macOS only. Mars does not drive OpenSkydive on Windows.
- For a task of many steps Mars hands the whole task over with `POST /agent/task`, never `POST /agent`: the task names
  the apps it may use (the apps Mars refuses are never named), has a turn cap and a 10-minute deadline, holds every
  input step until Mars allows it, and never stops a run the user started. Mars allows ordinary steps at once and
  asks its user before a step that sends, pays, deletes, posts or types a password. Turning the switch off stops the
  task.
- Coordinate clicks (`click: [x, y]`) and drags are not classified for confirmation; element clicks, located
  clicks, typing and keys are.
