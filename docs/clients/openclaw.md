# OpenClaw over MCP

Status: verified end to end on 2026-12-16 (Singapore time) over Streamable HTTP (`http://127.0.0.1:18790/mcp`),
with OpenClaw 2026.8.1 (`ea80657`) driving Calculator.

| Item | Value |
|---|---|
| Client | OpenClaw 2026.8.1 (`ea80657`), npm `openclaw`, [openclaw/openclaw](https://github.com/openclaw/openclaw) (formerly Clawdbot, Moltbot) |
| MCP client | OpenClaw's bundled MCP runtime (reports `clientInfo` `openclaw-bundle-mcp/0.0.0`, `ua=undici`) |
| Transport | Streamable HTTP (`transport: streamable-http`), stateful session closed with `DELETE` at the end of each turn |
| Config file | `~/.openclaw/openclaw.json`, key `mcp.servers.openskydive` (`openclaw config file` prints the path) |
| Tools seen | 2, as `openskydive__observe` and `openskydive__act` |
| Runner checked | `openclaw agent --local` (embedded agent, no Gateway needed), three full runs |

## Setup

1. Ensure the OpenSkydive service is healthy: `curl -s http://127.0.0.1:18790/health`.
2. Install OpenClaw if needed: `npm install -g openclaw` (the package declares Node `>=24.16.0 <25 || >=26.1.0`).
   The test host used an existing install under `~/.openclaw/tools/node`, run as `~/.openclaw/bin/openclaw`.
3. Add the server. `openclaw mcp add` probes it and merges it into `openclaw.json` without touching other keys:

   ```sh
   openclaw mcp add openskydive --url http://127.0.0.1:18790/mcp --transport streamable-http --timeout 180
   openclaw mcp probe openskydive    # expect: openskydive: 2 tools
   ```

   The resulting entry:

   ```json
   "mcp": {
     "servers": {
       "openskydive": {
         "url": "http://127.0.0.1:18790/mcp",
         "transport": "streamable-http",
         "requestTimeoutMs": 180000
       }
     }
   }
   ```

   `--timeout 180` gives an `act` plan with waits room to finish. When `OPENSKYDIVE_TOKEN` is set, add
   `--header "Authorization=Bearer <token>"`.
4. Run a turn: `openclaw agent --local --agent main -m "<task>"`, or use any chat channel connected to the Gateway.
   The tools are listed to the model at the start of each turn.

### Model

Use the model OpenClaw already has. On the test host the default was `openai/gpt-5.6-sol` through an OpenAI
(ChatGPT) OAuth login, which needs the separate `@openclaw/codex` harness plugin; without it every turn fails with
`Agent harness runtime "codex" is unavailable`. The test instead added the same model through an OpenAI-compatible
gateway (AIsa) as a custom provider and chose it per run with `--model`, leaving the default unchanged:

```sh
openclaw config set models.providers.aisa '{"baseUrl":"https://api.aisa.one/v1","api":"openai-completions","apiKey":"${AISA_API_KEY}","models":[{"id":"gpt-5.6-sol","name":"GPT-5.6 Sol"},{"id":"deepseek-v4.1-flash","name":"DeepSeek V4.1 Flash"}]}' --strict-json
```

Any provider OpenClaw supports works the same way: OpenSkydive does not depend on the client's model.

## Verify

```sh
openskydive trust allow com.apple.calculator
open -g -a Calculator
openclaw agent --local --agent main --session-id "$(uuidgen | tr A-Z a-z)" --model aisa/gpt-5.6-sol --json \
  -m "Use the openskydive MCP tools (observe and act) on the app Calculator: clear it, compute 12 * 34 + 5, wait until the display shows the result, then tell me the number on the display. Do not use shell commands."
openskydive trust revoke com.apple.calculator
```

Verified results (each run in the host test queue, display read back independently through the Calculator
accessibility tree before the approval was revoked):

| Model | Task | Tool calls | Wall time | Answer | Display readback |
|---|---|---|---|---|---|
| `aisa/gpt-5.6-sol` | 12 × 34 + 5 | `observe`, `act` (index clicks, failed), `observe`, `act` (keys) | 31 s | `413` | not read (first run) |
| `aisa/deepseek-v4.1-flash` | 99 − 57 | `act` (index clicks, failed), `act` (keys) | 14 s | `42` | `99 − 57`, `42` |
| `aisa/gpt-5.6-sol`, fresh session | 12 × 34 + 5 | `observe`, `act` (index clicks, failed), `act` (keys) | 28 s | `413` | `12 × 34 + 5`, `413` |

Service log (`~/.local/state/openskydive/openskydive.log`), third run:

```text
2026-12-15T17:34:58.417Z 2814 mcp initialize from 127.0.0.1 ua=undici client=openclaw-bundle-mcp/0.0.0
2026-12-15T17:34:58.453Z 2814 mcp tools/list from 127.0.0.1 ua=undici
2026-12-15T17:35:03.439Z 2814 openclaw-bundle-mcp observe Calculator ok=true 675ms
2026-12-15T17:35:07.575Z 2814 openclaw-bundle-mcp act Calculator ok=false 603ms
2026-12-15T17:35:12.507Z 2814 openclaw-bundle-mcp act Calculator ok=true 909ms
2026-12-15T17:35:15.338Z 2814 mcp DELETE from 127.0.0.1 ua=undici
```

## Known limits

- **Element indices across calls.** In every run the first `act` clicked element indices from the preceding
  `observe` and failed with `native click: not-found: element index 9 not in last ax snapshot`. The native executor
  drops its element bindings at the end of each request, so an index from one `observe` call is gone by the next
  `act` call. The model then retried with `key` and `type` steps, which worked. This is an OpenSkydive service
  issue, not an OpenClaw one, and affects every client on the native backend.
- **Session reuse.** Without `--session-id`, `openclaw agent --local` continues the `agent:main:main` session, so a
  second task sees the first task's tree and may skip `observe`. Pass a fresh session id for independent tasks.
- **Reply tags.** OpenClaw may prefix the final text with a channel tag such as `[[reply_to_current]]`.
- **Missing key warning.** With `"${AISA_API_KEY}"` in the config, every `openclaw` command warns when that
  variable is unset; only turns that use the provider need it.
- **Per-app trust.** Allow the app (`openskydive trust allow <bundle id>`) before the task. OpenClaw's probe notes
  that the tools carry no safety annotations; the embedded runner called them without an approval prompt.
- **Version.** Checked on 2026.8.1; npm had 2026.12.12 on the test date. The `mcp add` flags and the
  `mcp.servers` shape are from 2026.8.1.
