# Grok Bot support

Grok Bot (desktop app `com.anysphere.sand`, verified with 1.11.3 on 2026-12-15) is an agent that runs on a cloud
computer. It is not the Grok CLI, whose rollout is gated separately in `AGENTS.md`. This file has two parts: one
for the person setting it up, and one for Grok Bot to read and act on.

## For the person

1. In Grok Bot: Settings → Computer → Execution on this computer stays at "Ask every time".
2. Start a chat with: `Read /Volumes/MarsWork/Workspaces/OpenSkydive/docs/clients/grok-bot.md on my local
   computer and follow its "For Grok Bot" part. Then: <task>`.
3. Approve each command card ("Allow once") after reading the command.

## For Grok Bot

OpenSkydive is a computer-use service on the user's Mac. It drives native Mac apps in the background (the user's
focus and pointer never move) through two MCP tools:

- `observe {app, screenshot?}` returns the app's accessibility tree, with element indices, and optionally a
  screenshot.
- `act {app, steps, until?, timeout_ms?, screenshot?}` runs a whole plan in one call. Each step is one of
  `{click: index | [x, y]}`, `{type: text}`, `{key: xdotool key}`, `{scroll: {...}}`,
  `{locate_click: description}` or `{wait: condition}`. `until` is one of `{ax_contains}`, `{ax_absent}`,
  `{screen_changed: true}` or `{vision: question}`.

`app` is a bundle id, an app name or a `.app` path. The service listens on `http://127.0.0.1:18790/mcp` on the
Mac only. It speaks MCP Streamable HTTP, statelessly: no session id, no initialize needed before `tools/call`.

### Which route to take

You cannot add `127.0.0.1:18790` as a connector, because connectors run from Grok's servers or on your cloud
computer. Choose like this:

| Situation | Route |
|---|---|
| A one-off or short task | **A. Direct call**: one `curl` per JSON-RPC call through execution on the local computer |
| Many calls, or the same task again | **B. Build a helper**: write a small shell helper on the Mac once (below), then call it |
| You need OpenSkydive as a real connector (for example for every Bot, or without local execution) | **C. Connector**: stop and ask the user. It needs a public HTTPS URL with a bearer token, which exposes control of their computer. Never open a tunnel yourself. |

### A. Direct call

```sh
curl -s -X POST http://127.0.0.1:18790/mcp -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' --max-time 60 \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"act","arguments":{"app":"com.apple.calculator","steps":[{"key":"Escape"},{"type":"7*8="}],"until":{"ax_contains":"56"},"timeout_ms":8000}}}'
```

Use `"method":"tools/list"` (no params) to read the current tool schemas.

### B. Build a helper

Ask the user before writing a file. Then create `~/.local/bin/osd` with this content and `chmod +x` it:

```sh
#!/bin/sh
# osd <tool> '<json arguments>': call one OpenSkydive tool on this Mac.
exec curl -s -X POST http://127.0.0.1:18790/mcp -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' --max-time "${OSD_TIMEOUT:-120}" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"$1\",\"arguments\":$2}}"
```

Then each step is a short command, for example `osd observe '{"app":"com.apple.calculator"}'`.

### Rules

- Use `curl` and `sh` only. Never use Python on this Mac; the host blocks it.
- Never bring an app to the front (`open -a`, `osascript ... activate`). If an app must be launched, use
  `open -g -a <App>`.
- Prefer one `act` call with a final `until` to many small calls. Verify every `locate_click` with a `wait` or
  `until`.
- A response with `"isError":true` or `"ok":false` failed: read its `failed` field and the AX tree it returns,
  then retry or report. Do not claim success without an `until` that held or an `observe` that shows the
  result.
- Report what the app shows, quoted from `observe`.
- An error saying Computer Use needs approval for an app means the app is not trusted yet. Do not run the
  approval command it names; ask the user to run `openskydive trust allow <bundle id>`, then retry.

## Verified

Doc-driven run, 2026-12-15: told only to read this file and choose a route, the bot read it with `cat`,
chose route A ("a one-off task, so the osd helper wasn't worth writing a file for, and a public connector
would expose control of your Mac"), and answered "The display shows 54, with 9 × 6 on the line above it"
(act `until ax_contains 54` held). When Calculator was not trusted it stopped and asked instead of running
the approval command.

First run, 2026-12-15, task "in Calculator compute 7 × 8 and report the display". Route A: the bot called `tools/list`,
`act` and `observe` and answered "The display shows 56, with 7 × 8 on the line above it". The service log
(`~/.local/state/openskydive/openskydive.log`) records each request with its peer and user agent:

```text
2026-12-15T13:10:01.905Z 91463 mcp tools/list from 127.0.0.1 ua=curl/8.7.1
2026-12-15T13:10:35.193Z 91463 mcp tools/call:act from 127.0.0.1 ua=curl/8.7.1
2026-12-15T13:11:14.635Z 91463 mcp tools/call:observe from 127.0.0.1 ua=curl/8.7.1
```

## Known limits

- No native connector without a public URL. Route C would put an HTTPS endpoint in front of `127.0.0.1:18790`
  with `OPENSKYDIVE_TOKEN` set, and the connector would send `Authorization: Bearer …`. That needs the
  founder's approval and is not set up. Tailscale is Enterprise-only.
- Every command needs an approval click under "Ask every time". "Always allow" removes the clicks but lets
  every Bot run any command on the Mac.
- A stateless `tools/call` carries no client name, so the tool line logs `unknown`. The `mcp … ua=` line
  identifies the caller.
