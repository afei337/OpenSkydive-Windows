# WorkBuddy over MCP

Status: verified end to end on 2026-12-15 over native Streamable HTTP (`http://127.0.0.1:18790/mcp`).

| Item | Value |
|---|---|
| Client | WorkBuddy AI for macOS 5.11.4 (`com.workbuddy.workbuddy-ai`, official `workbuddy.ai` arm64 DMG) |
| Transport | Native Streamable HTTP (`type: "http"`, stateless) |
| Config file | `~/.workbuddy-ai/mcp.json` |
| Tools seen | 2 (`observe`, `act`) |

## Setup

1. Ensure OpenSkydive.app is running and its service is healthy (`curl -s http://127.0.0.1:18790/health`).
2. Add `openskydive` to `~/.workbuddy-ai/mcp.json` (back up the file first if it already exists):

   ```json
   {
     "mcpServers": {
       "openskydive": {
         "type": "http",
         "url": "http://127.0.0.1:18790/mcp"
       }
     }
   }
   ```

3. Restart WorkBuddy AI if it was already running so the user MCP provider picks up `~/.workbuddy-ai/mcp.json`.
4. In WorkBuddy AI, open **Experts · Skills · Connectors → Connectors → Custom connectors**, locate `openskydive`, and click **Trust**. WorkBuddy immediately probes the server (`state=ready`) and indexes `observe` and `act` in `~/.workbuddy-ai/mcp-tool-list.json`.

## Verify

Allow Calculator and open it in the background:

```sh
openskydive trust allow com.apple.calculator
open -g -a Calculator
```

In a WorkBuddy AI chat, ask:

```text
Use the openskydive MCP tools (observe and act) to operate the macOS Calculator app (do not use bash, python, or AppleScript): compute 12 * 34 + 5 in Calculator and report the final display.
```

Verified result: WorkBuddy discovered `mcp__openskydive__observe` and `mcp__openskydive__act` via `ToolSearch`, called `observe` and `act` on Calculator, and reported `413` (`12×34+5`). An independent AX read of Calculator confirmed `12 × 34 + 5` and `413`.

Service log (`~/.local/state/openskydive/openskydive.log`):

```text
2026-12-15T13:18:25.780Z 9518 mcp initialize from 127.0.0.1 ua=WorkBuddy/5.11.4 client=openskydive/1.0.0
2026-12-15T13:18:25.985Z 9518 mcp tools/list from 127.0.0.1 ua=WorkBuddy/5.11.4
2026-12-15T13:18:32.933Z 9518 mcp tools/call:observe from 127.0.0.1 ua=WorkBuddy/5.11.4
2026-12-15T13:18:35.738Z 9518 unknown observe Calculator ok=true 2803ms
2026-12-15T13:18:39.017Z 9518 mcp tools/call:act from 127.0.0.1 ua=WorkBuddy/5.11.4
```

## Known limits

- **Config path**: WorkBuddy AI 5.11.4 on macOS reads `~/.workbuddy-ai/mcp.json` (not `~/.workbuddy/mcp.json`).
- **Trust gate**: Servers added directly to `~/.workbuddy-ai/mcp.json` are loaded by the user provider (`items=1`) but remain inactive until **Trust** is clicked in **Connectors → Custom connectors**.
- **Deferred tool loading**: WorkBuddy exposes custom MCP tools lazily through `ToolSearch` and `DeferExecuteTool`, so naming `openskydive` (or `observe`/`act`) in the prompt helps avoid falling back to Bash/AppleScript.
- **Per-app trust**: Target macOS apps still require `openskydive trust allow <bundle-id>` before `observe`/`act` can control them.
- **Stateless logging**: Because OpenSkydive's HTTP transport is stateless, `tools/call` execution lines log `unknown` as the client while the preceding `mcp … ua=WorkBuddy/5.11.4` line identifies the caller.
