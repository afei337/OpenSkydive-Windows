# Hermes Agent over MCP

Status: verified end to end on 2026-12-16 over Streamable HTTP (`http://127.0.0.1:18790/mcp`), with Hermes Agent
v0.21.0 (2026.8.31, upstream `21b2095d`) driving Calculator through a DeepSeek V4 model.

| Item | Value |
|---|---|
| Client | Hermes Agent v0.21.0 (Nous Research), [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent), git install under `~/.hermes/hermes-agent` |
| MCP client | MCP Python SDK; it reports `clientInfo` `mcp/0.1.0` (the SDK default) and `User-Agent: python-httpx2/…` |
| Transport | Streamable HTTP (an `mcp_servers` entry with `url:`) |
| Config file | `~/.hermes/config.yaml` (`mcp_servers:`) |
| Tools seen | 2, as `mcp__openskydive__observe` and `mcp__openskydive__act` |
| Modes checked | `hermes chat -Q -q "<task>"` (one-shot, two full runs) and `hermes mcp test openskydive` |

## Setup

1. Ensure the OpenSkydive service is healthy: `curl -s http://127.0.0.1:18790/health`.
2. Install Hermes Agent (upstream installer: `curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash`),
   or use an existing install. The `hermes` command is `~/.hermes/hermes-agent/venv/bin/hermes`.
3. Add one entry under `mcp_servers:` in `~/.hermes/config.yaml`. If the key already exists, add `openskydive` to it
   and keep the other servers:

   ```yaml
   mcp_servers:
     openskydive:
       url: "http://127.0.0.1:18790/mcp"
       timeout: 180
       headers:
         X-OpenSkydive-Client: "hermes-agent"
   ```

   `timeout` (seconds per tool call; Hermes defaults to 300) only needs to exceed the longest `act` plan.
   The `X-OpenSkydive-Client` header names the client in the service log and the HUD: Hermes sends the MCP SDK's
   generic `clientInfo` (`mcp`) and a generic User-Agent, so without the header its calls log as `mcp` or `unknown`.
   When `OPENSKYDIVE_TOKEN` is set, add `Authorization: "Bearer ${OPENSKYDIVE_TOKEN}"` under `headers`
   (Hermes substitutes `${VAR}` from the environment and `~/.hermes/.env`).
4. Check the connection: `hermes mcp test openskydive` prints `Connected` and `Tools discovered: 2`.
5. Start Hermes (`hermes`, or `hermes chat -Q -q "<task>"`). The tools are registered at startup.

### Model

Hermes uses whatever `model:` / `provider:` its `config.yaml` names. On the test host the configured
`anthropic` relay returned HTTP 403 (key disabled), so the runs used DeepSeek V4 through an OpenAI-compatible gateway,
added as a named provider without changing the default model:

```yaml
providers:
  gateway:
    api: https://gateway.example/v1
    key_env: GATEWAY_API_KEY        # or key_cmd: "<command that prints the key>"
    transport: chat_completions
    default_model: deepseek-v4.1-flash
```

and selected per run with `hermes chat --provider custom:gateway -m deepseek-v4.1-flash`.

## Verify

```sh
openskydive trust allow com.apple.calculator
open -g -a Calculator
hermes chat --provider custom:gateway -m deepseek-v4.1-flash -Q -q "Use the openskydive MCP tools (observe and act) on the app Calculator: clear it, compute 12 * 34 + 5, wait until the display shows the result, then tell me the number on the display. Do not use shell commands or AppleScript."
openskydive trust revoke com.apple.calculator
```

Verified results (the second run was also read back independently from Calculator's accessibility tree through System Events; the first run's result comes from the `act` result's AX state):

| Model | Task | Tool calls | Wall time | Result |
|---|---|---|---|---|
| `deepseek-v4.1-flash` | 12 × 34 + 5 | `observe`, then 7 `act` calls (3 failed index clicks, see below), the last with 8 `locate_click` steps and `until: {ax_contains: "413"}` | 71 s | `413`; the `act` result's AX state shows `12 × 34 + 5` and `413`; the wait held after 1 poll |
| `deepseek-v4.1-flash` | 99 − 57 | `observe`, 5 `act` calls (2 failed index clicks), a final `observe` | 44 s | `42`; independent readback: `AXStaticText` `99 − 57` and `42` |

Service log (`~/.local/state/openskydive/openskydive.log`), first run (excerpt):

```text
2026-12-15T17:25:35.726Z 14227 hermes-agent observe Calculator ok=true 600ms
2026-12-15T17:25:39.367Z 14227 hermes-agent act Calculator ok=false 512ms
2026-12-15T17:26:03.814Z 14227 hermes-agent act Calculator ok=true 995ms
2026-12-15T17:26:20.268Z 14227 mcp-step hermes-agent click
2026-12-15T17:26:21.227Z 14227 hermes-agent act Calculator ok=true 3688ms
```

## Known limits

- **Element indices do not survive between requests on the native executor.** Each request ends with the executor's
  `reset()`, and the native helper clears its AX element cache on reset (`native/Sources/OSDNative/Router.swift`,
  `case "reset"`). An index from one `observe` call is therefore gone when the next `act` call clicks it, and the act
  fails with `element index N not in last ax snapshot`. Hermes's model recovered by switching to `locate_click` with
  plain descriptions. This is a service behavior, not specific to Hermes.
- **Generic client name.** Without the `X-OpenSkydive-Client` header Hermes is indistinguishable from other MCP
  Python SDK clients (`clientInfo` `mcp/0.1.0`).
- **Per-app trust.** Allow the app yourself before the task; Hermes is told not to use shell commands.
- **Prompting.** Name the `openskydive` tools and say "do not use shell commands or AppleScript". Hermes has a
  terminal tool and may otherwise reach for `osascript`.
- **Broken venv after a Python upgrade.** On the test host the install's venv pointed at a uv-managed CPython 3.11
  that had since been removed (`ModuleNotFoundError: No module named 'encodings'`). Recreating it fixed this:
  `cd ~/.hermes/hermes-agent && uv venv venv --python 3.12 && UV_PROJECT_ENVIRONMENT=$PWD/venv uv sync --extra all --locked`.
