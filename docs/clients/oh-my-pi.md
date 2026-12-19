# Oh My Pi (omp) over MCP

Status: verified end to end on 2026-12-16 over Streamable HTTP (`http://127.0.0.1:18790/mcp`), with local Qwen4
driving Calculator.

| Item | Value |
|---|---|
| Client | Oh My Pi `@oh-my-pi/pi-coding-agent` 19.6.1 (Bun >= 1.4.4; verified on Bun 1.4.5), [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi) |
| MCP client | Built-in MCP host (reports `clientInfo` `omp-coding-agent/1.0.0`) |
| Transport | Streamable HTTP (`type: "http"`) |
| Config file | `~/.omp/agent/mcp.json` (user) or `.omp/mcp.json` (project) |
| Tools seen | 2, as `mcp__openskydive_observe` and `mcp__openskydive_act` |
| Modes checked | Non-interactive print mode (`omp -p --no-session --only-mcp=openskydive`, two full runs) |

## Setup

1. Ensure the OpenSkydive service is healthy: `curl -s http://127.0.0.1:18790/health`.
2. Install Oh My Pi with Bun (`>= 1.4.4`):
   `bun install -g @oh-my-pi/pi-coding-agent` (or `curl -fsSL https://omp.sh/install | sh`).
3. Add `openskydive` under `mcpServers` in `~/.omp/agent/mcp.json`. If the file already exists, merge this entry into
   `mcpServers` and keep the existing servers:

   ```json
   {
     "mcpServers": {
       "openskydive": {
         "type": "http",
         "url": "http://127.0.0.1:18790/mcp",
         "timeout": 120000
       }
     }
   }
   ```

   `timeout` raises `omp`'s 30 s default, because an `act` plan with waits can run longer. When `OPENSKYDIVE_TOKEN`
   is set, add `"headers": { "Authorization": "Bearer <token>" }` inside the `openskydive` object.
4. Start `omp` (interactive `omp`, or headless `omp -p --only-mcp=openskydive "<task>"`). `omp` connects over
   Streamable HTTP and registers the tools before the first turn.

### Model

`omp` uses provider API keys from environment variables or `omp login`, and supports custom OpenAI-compatible
providers in `~/.omp/agent/models.yml`. The test host had no cloud provider key exported in the shell, so it used
the local oMLX Qwen4 server already running on this Mac:

```yaml
providers:
  local-qwen4:
    baseUrl: http://127.0.0.1:8130/v1
    api: openai-completions
    auth: none
    models:
      - id: qwen4
        name: Qwen4 Local
```

## Verify

Run live checks inside the host queue (`openskydive queue`):

```sh
openskydive queue -- sh -c '
  set -e
  trap "openskydive trust revoke com.apple.calculator >/dev/null 2>&1 || true" EXIT
  openskydive trust allow com.apple.calculator
  open -g -a Calculator
  omp -p --no-session --model local-qwen4/qwen4 --only-mcp=openskydive --thinking=low \
    "Use the openskydive MCP tools (mcp__openskydive_observe and mcp__openskydive_act) on the app Calculator: clear it, compute 47 * 19 + 3, wait until the display shows the result, then tell me the number on the display. Do not use shell commands."
'
```

Verified results (each followed by an independent `observe` readback inside the same queued slot):

| Model | Task | Tool calls | Wall time | Result |
|---|---|---|---|---|
| `local-qwen4/qwen4` | 12 × 34 + 5 | `observe`, keyboard `act` (`Escape`, `type "12*34+5"`, `Return`), `observe` | 62 s | `413`; independent readback showed `Last Expression: 12 × 34 + 5` and `StandardInputView;value:413` |
| `local-qwen4/qwen4` | 47 × 19 + 3 (from prior `42`) | `observe`, `act` (`Escape`, `type "47*19+3="`, `until: {ax_contains: "896"}`), `observe` | 170 s | `896`; wait held after 1 poll; independent readback showed `Last Expression: 47 × 19 + 3` and `StandardInputView;value:896` |

Service log (`~/.local/state/openskydive/openskydive.log`), second run:

```text
2026-12-15T17:32:04.940Z 2814 mcp initialize from 127.0.0.1 ua=Bun/1.4.5 client=omp-coding-agent/1.0.0
2026-12-15T17:32:04.942Z 2814 mcp notifications/initialized from 127.0.0.1 ua=Bun/1.4.5
2026-12-15T17:32:04.944Z 2814 mcp GET from 127.0.0.1 ua=Bun/1.4.5
2026-12-15T17:32:04.947Z 2814 mcp tools/call:observe from 127.0.0.1 ua=Bun/1.4.5
2026-12-15T17:32:04.950Z 2814 mcp tools/list from 127.0.0.1 ua=Bun/1.4.5
2026-12-15T17:32:05.000Z 2814 omp-coding-agent observe Calculator ok=true 51ms
2026-12-15T17:34:34.883Z 2814 mcp tools/call:act from 127.0.0.1 ua=Bun/1.4.5
2026-12-15T17:34:35.060Z 2814 mcp-step omp-coding-agent key
2026-12-15T17:34:35.233Z 2814 mcp-step omp-coding-agent type
2026-12-15T17:34:35.721Z 2814 omp-coding-agent act Calculator ok=true 834ms
2026-12-15T17:34:38.159Z 2814 mcp tools/call:observe from 127.0.0.1 ua=Bun/1.4.5
2026-12-15T17:34:38.202Z 2814 omp-coding-agent observe Calculator ok=true 42ms
2026-12-15T17:34:45.876Z 2814 mcp DELETE from 127.0.0.1 ua=Bun/1.4.5
```

## Known limits

- **Bun runtime.** `@oh-my-pi/pi-coding-agent` 19.6.1 refuses to start on Bun `< 1.4.4`; upgrade with `bun upgrade`.
- **Tool naming.** `omp` exposes server tools as `mcp__<server>_<tool>` (single underscore before the tool name:
  `mcp__openskydive_observe`, `mcp__openskydive_act`).
- **Per-app trust.** Allow the target app (`openskydive trust allow <bundle-id>`) before running the task.
- **Prompting.** Name the `openskydive` tools and say "Do not use shell commands". `omp` has built-in `bash` and
  `eval` tools and may reach for AppleScript otherwise.
- **Element-index clicks across calls.** With the native macOS executor, `reset()` clears the AX snapshot after each
  MCP request, so element indices returned by `observe` fail in a subsequent `act` (`element index N not in last ax
  snapshot`). Keyboard steps (`key`, `type`) and `until` conditions work normally.
