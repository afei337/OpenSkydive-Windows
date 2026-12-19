# Orca over MCP (plugin)

Status: verified end to end on 2026-12-16 with Orca 1.4.312. A Codex agent started by `orca agent launch`
called `observe` on Finder through the plugin; Codex's own config had no `openskydive` entry
(service log: `codex-mcp-client observe Finder ok=true 109ms`).

| Item | Value |
|---|---|
| Client | [Orca](https://orca.dev), for every agent it launches (Claude Code, Codex and others) |
| Plugin | [Mars-CRM-Agent/openskydive-orca](https://github.com/Mars-CRM-Agent/openskydive-orca), key `mars-crm-agent.openskydive` |
| Transport | Streamable HTTP, `http://127.0.0.1:18790/mcp` (`contributes.mcpServers`) |
| Execution | `declarative`: the plugin runs no code of its own |

## Setup

1. Ensure the OpenSkydive service is healthy: `curl -s http://127.0.0.1:18790/health`.
2. In Orca, open Settings → Plugins, find **OpenSkydive** in the community catalog and install it, or run
   `orca plugin install https://github.com/Mars-CRM-Agent/openskydive-orca`.
3. In Settings → MCP servers → From plugins, choose the agents and workspaces `openskydive` is on for.
   `orca mcp list` shows it as `openskydive  http`.

## Notes

- Orca offers plugin MCP servers to every agent it launches unless you turn agents off for it. If an agent
  already has `openskydive` in its own config, turn that agent off for the plugin server to avoid two entries.
- Releasing: bump `version` in `orca-plugin.json`, commit, push a new `vX.Y.Z` tag. A version tag is immutable
  once the catalog lists it.
