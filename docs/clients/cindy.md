# Cindy over MCP

Status: verified end to end on 2026-12-16 (Singapore time) over Streamable HTTP (`http://127.0.0.1:18790/mcp`),
with Cindy 0.1.184 for macOS driving Calculator through its Codex engine.

| Item | Value |
|---|---|
| Client | Cindy 0.1.184 for macOS (`com.xd.cindy`, Electron), [makecindy/cindy](https://github.com/makecindy/cindy), Apache-2.0; global edition DMG `cindy-0.1.184-darwin-arm64-global.dmg` from GitHub Releases |
| MCP client | Cindy's own MCP host in the desktop app (reports `clientInfo` `Cindy/1.0.0`, `ua=node`); it serves the server to all three engines (Claude Code, Codex, Pi) |
| Transport | Streamable HTTP (`HTTP` in the form; `SSE` is the other choice). Cindy cannot start stdio servers |
| Where it is stored | Cindy's local database (`~/Library/Application Support/CindyGlobal/cindy-local-v1.db`, table `custom_mcp_servers`, row id `custom_openskydive`). There is no `mcp.json` and no CLI; Cindy does not support editing the database by hand |
| Tools seen | 2 (`observe`, `act`); the Codex engine names the server `custom_openskydive` |
| Account | Not needed: **Skip Sign-In** on the first screen works. Cindy uses the engines' existing logins on the Mac |

## Setup

1. Ensure the OpenSkydive service is healthy: `curl -s http://127.0.0.1:18790/health`.
2. Install Cindy from [cindy.app/download](https://cindy.app/download) or the
   [GitHub Releases](https://github.com/makecindy/cindy/releases) (`darwin-arm64-global` on Apple silicon), open it,
   and either sign in or click **Skip Sign-In**.
3. Add the server, by either route:
   - **Settings**: Settings → Tools → External tools → **Add MCP server**.
   - **Ask Cindy** in any chat. Cindy then opens the same form, already filled in, inside the chat (its
     `request_mcp_setup` tool):

     ```text
     Use request_mcp_setup to open the MCP form for me: name openskydive, URL http://127.0.0.1:18790/mcp, transport Streamable HTTP. It needs no credentials.
     ```

   Fill in or check: name `openskydive`, transport **HTTP**, endpoint URL `http://127.0.0.1:18790/mcp`. Leave the
   bearer token and headers empty, unless `OPENSKYDIVE_TOKEN` is set: then put the token in **Bearer token**. Click
   **Save**.
4. The tools reach the engine on its next turn. Cindy says a buddy gets them in the same chat, so a new task is not
   needed.

## Verify

Allow Calculator and open it in the background:

```sh
openskydive trust allow com.apple.calculator
open -g -a Calculator
```

In a Cindy chat, send:

```text
Use the openskydive MCP tools (observe and act) on the app Calculator: clear it, compute 12 * 34 + 5, wait until the display shows the result, then tell me the number on the display. Do not use shell commands or AppleScript.
```

Then run `openskydive trust revoke com.apple.calculator`.

Verified result (host test queue; display read back independently through Calculator's accessibility tree before
the approval was revoked):

| Engine | Task | Tool calls | Cindy's time | Answer | Display readback |
|---|---|---|---|---|---|
| Codex, GPT-6.3-Astra, High | 12 × 34 + 5 | `observe`, `act` (index clicks, failed), `act` (keys, failed on `asterisk`), `act` (clicks) | 35 s | `计算器显示 413。` | `12 × 34 + 5`, `413` |

Service log (`~/.local/state/openskydive/openskydive.log`). Cindy connects when it starts, not when the first turn
runs:

```text
2026-12-15T18:36:07.465Z 63514 mcp initialize from 127.0.0.1 ua=node client=Cindy/1.0.0
2026-12-15T18:36:38.689Z 63514 Cindy observe Calculator ok=true 84ms
2026-12-15T18:36:45.048Z 63514 Cindy act Calculator ok=false 268ms
2026-12-15T18:36:52.025Z 63514 Cindy act Calculator ok=false 679ms
2026-12-15T18:37:00.389Z 63514 Cindy act Calculator ok=true 1060ms
```

The command bar labels these calls **Cindy**.

## Known limits

- **Element indices across calls.** The first `act` clicked an index from the preceding `observe` and failed with
  `native click: not-found: element index 7 not in last ax snapshot`. The native executor drops its element
  bindings at the end of each request. This is the same OpenSkydive service issue seen with OpenClaw; it affects
  every client on the native backend.
- **`asterisk` key name.** The second `act` sent the xdotool key `asterisk` and failed with
  `native key: invalid-args: unknown key: asterisk`: the native helper accepted the literal `*` but not that name.
  The model recovered with clicks. Fixed in the native helper on 2026-12-16 (`KeysymAlias`: xdotool symbol
  names such as `asterisk` and `parenleft`, plus `KP_Multiply` and the other keypad names). The copy nested in
  OpenSkydive.app gets it with the next `app/build.sh`.
- **Two MCP routes in the Claude Code engine.** Cindy's Claude Code engine also loads the Mac's own Claude Code
  configuration. If `openskydive` is already registered there (`claude mcp add`), that engine sees it twice: once
  from that config and once from Cindy. The Codex engine uses Cindy's own Codex home
  (`CindyGlobal/codex-home`), so it sees only Cindy's entry. That is why the check above used Codex.
- **Driving Cindy from another agent.** Cindy is an Electron app. Background clicks from agent-desktop or
  OpenSkydive did not reach its web buttons (Send, Save, the account menu). OpenSkydive's background `type` did
  fill the message box. Setting it up by hand is not affected.
- **Per-app trust.** Allow the target app (`openskydive trust allow <bundle id>`) before the task.
- **Version.** Checked on 0.1.184 (released 2026-12-15). The form fields and `request_mcp_setup` are from that
  version; MCP support is described in the repository's `docs/mcp-apps.md`.
