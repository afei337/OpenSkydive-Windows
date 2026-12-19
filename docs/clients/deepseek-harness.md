# DeepSeek Harness (dsh) over MCP

Status: verified end to end on 2026-12-15 over Streamable HTTP (`http://127.0.0.1:18790/mcp`), with DeepSeek V4
models driving Calculator.

| Item | Value |
|---|---|
| Client | DeepSeek Harness `@deepseek-ai/dsh` 0.3.0-rc.2 (npm, developer preview), [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) |
| MCP client | `@deepseek-ai/dsh-mcp-client` (reports `clientInfo` `dsh-mcp-client/0.0.1`) |
| Transport | Streamable HTTP (`transport: streamable-http`) |
| Config file | `~/.dsh/cordis.patch.yml` (every profile) or `~/.dsh/profiles/<profile>/cordis.patch.yml` (one profile) |
| Tools seen | 2, as `mcp__openskydive__observe` and `mcp__openskydive__act` |
| Profiles checked | `headless` (two full runs) and `web` (connects and lists tools at startup) |

DeepSeek Harness also ships its own computer-use MCP server (`dsh --profile cua-mcp`). That is a separate product
for other clients. This guide covers the opposite direction: dsh is the client and OpenSkydive is the server.

## Setup

1. Ensure the OpenSkydive service is healthy: `curl -s http://127.0.0.1:18790/health`.
2. Install dsh: `npm install -g @deepseek-ai/dsh` (or run it with `npx @deepseek-ai/dsh`). The package declares
   Node `^24.22.3 || >=26.13.1`.
3. Add one MCP client entry to `~/.dsh/cordis.patch.yml`. This file is a YAML array of patches. If it already
   holds patches, append this `insert` to the array and keep the existing entries:

   ```yaml
   - insert:
       - id: mcp-openskydive
         name: '@deepseek-ai/dsh-mcp-client'
         config:
           serverName: openskydive
           transport: streamable-http
           url: http://127.0.0.1:18790/mcp
           toolCallTimeoutMs: 120000
   ```

   `toolCallTimeoutMs` raises dsh's 60 s default, because an `act` plan with waits can run longer. When
   `OPENSKYDIVE_TOKEN` is set, add this under `config`:

   ```yaml
           headers:
             Authorization: !!js '`Bearer ${process.env.OPENSKYDIVE_TOKEN}`'
   ```
4. Start dsh (`dsh web`, or `dsh --profile headless "<task>"`). The tools are registered before the first turn.

### Model

dsh defaults to `deepseek-official` / `deepseek-flash`, which needs `DEEPSEEK_API_KEY`. Any other OpenAI-compatible
gateway works through dsh's pi-ai provider. The test host had no DeepSeek key, so it used DeepSeek V4 through a
gateway in `~/.dsh/profiles/headless/cordis.patch.yml`:

```yaml
- id: llm-pi-ai
  config:
    providers:
      gateway:
        apiKeyEnv: GATEWAY_API_KEY
        api: openai-completions
        baseURL: https://gateway.example/v1
        compat:
          maxTokensField: max_tokens
          thinkingFormat: deepseek
        models:
          - id: deepseek-v4.1-flash
          - id: deepseek-v4-pro
- id: agent-default-model
  config:
    provider: gateway
    model: deepseek-v4.1-flash
```

## Verify

```sh
openskydive trust allow com.apple.calculator
open -g -a Calculator
dsh --profile headless --json "Use the openskydive MCP tools (mcp__openskydive__observe and mcp__openskydive__act) on the app Calculator: clear it, compute 12 * 34 + 5, wait until the display shows the result, then tell me the number on the display. Do not use shell commands."
openskydive trust revoke com.apple.calculator
```

Verified results:

| Model | Task | Tool calls | Wall time | Result |
|---|---|---|---|---|
| `deepseek-v4.1-flash` | 12 × 34 + 5 | `observe`, then one `act` with 9 clicks and `until: {ax_contains: "413"}` | 33 s | `413`; the wait held on the service side after 1 poll |
| `deepseek-v4-pro` | 99 − 57 | `observe`, then two `act` calls | 97 s | `42`; the `act` result's AX state shows `99 − 57` and `42` |

In the first run, the first click waited 13 s in the service's request queue while another client was using
Calculator. The run's other steps took about 130 ms each.

Service log (`~/.local/state/openskydive/openskydive.log`), first run:

```text
2026-12-15T13:37:48.479Z 99132 mcp initialize from 127.0.0.1 ua=node client=dsh-mcp-client/0.0.1
2026-12-15T13:37:49.083Z 99132 mcp tools/list from 127.0.0.1 ua=node
2026-12-15T13:37:51.912Z 99132 mcp tools/call:observe from 127.0.0.1 ua=node
2026-12-15T13:37:55.263Z 99132 unknown observe Calculator ok=true 3349ms
2026-12-15T13:37:57.921Z 99132 mcp tools/call:act from 127.0.0.1 ua=node
2026-12-15T13:38:14.267Z 99132 unknown act Calculator ok=true 16343ms
```

## Known limits

- **Developer preview.** dsh announces breaking changes between versions. The config shape above is from
  0.3.0-rc.2. The test host ran it on Node 25.9, which is outside its declared engine range; nothing failed.
- **Per-app trust.** When an app is not allowed, `observe` fails. dsh's model then tried to run the approval command named in the error
  through bash, and the dsh sandbox refused it. Allow the app yourself before the task.
- **Stateless logging.** The `tools/call` lines log the client as `unknown`. The `initialize` line
  (`client=dsh-mcp-client/…`) and `ua=node` identify dsh.
- **Prompting.** Name the `openskydive` tools and say "do not use shell commands". dsh is a coding agent with bash,
  and otherwise it may reach for AppleScript.
