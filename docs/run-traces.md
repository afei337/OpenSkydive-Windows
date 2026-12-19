# Run traces

Every run of OpenSkydive leaves a local JSON trace on the machine, in the spirit of Claude Code's session
transcripts: the user, support or another agent can open it at any time to replay what happened, step by step.
Traces never leave the machine by themselves. What a signed-in device sends is the text-free trajectory of the
usage log ([usage-log.md](usage-log.md)).

## Where

```
<state dir>/traces/                 macOS: ~/.local/state/openskydive/traces
  index.jsonl                       one line per finished run, newest last
  2026-12-17/
    142603-<run id>.jsonl           one run: every event, one JSON object per line
    mcp.jsonl                       actions MCP clients sent that day (other agents)
    lifecycle.jsonl                 install, update, launch and permission checks that day
```

`openskydive traces` lists the newest runs from the index; `openskydive traces show <run id or prefix>` prints
one run; `openskydive traces path` prints the folder. `OPENSKYDIVE_TRACES_DIR` moves the folder, and
`"traces": false` in `config.json` turns traces off. Day folders older than 30 days are deleted at service
start, and the oldest days go first while the folder is over 200 MB.

## Index line

`{run_id, at, ms, kind, provider, instruction, outcome, turns, tool_calls, apps, file}`: `instruction` is the
first 200 characters of what the user asked, `file` the trace path relative to the folder, `kind` is `agent`
(the built-in planner) or `delegated` (a run handed to an attached agent).

## Trace lines

Each line has `type`, `at` (ISO time) and, after the first, the run's events in the order the service saw them:

| `type` | Fields |
|---|---|
| `run_start` | `run_id`, `thread_id`, `instruction` (the user's words, whole), `provider`, `model`, `app_version`, `executor` |
| `status` | `state` (`planning`, `acting`, `done`, `stopped`, `error`), `message` |
| `text` | `turn`, `text`: the model's text of one turn, joined from its stream |
| `turn` | `n`, `ms`, `first_token_ms`, `tool_calls` (names), `interrupted` |
| `tool` | `name`, `state` (`started`, `done`, `failed`), `args` (when started), `ms` and `note` (the first 300 characters of the result) when ended |
| `step` | the HUD's step event: `app`, `action`, `label`, `point` |
| `approval` | a task's input step waiting for its caller |
| `final` | `ok`, `text`, `turns`, `tool_calls`, `ms` |

Screenshots are not kept. `mcp.jsonl` lines are `{type: "action", at, client, tool, app, steps, ok, failed, error,
ms}` with the steps as sent; `lifecycle.jsonl` lines are the usage log's `event` records.

## Reading traces from another agent

The files are plain JSONL. Find a run by time or words in `index.jsonl`, then read its file. A failed step is a
`tool` line with `state: "failed"`; the `text` line before it holds what the model meant to do, and the `turn`
lines give model time per turn. The usage log record of the same run carries the same `run_id` as its `id`.

## Reading a signed-in user's runs on the server

The text-free side lives in `crm.openskydive_activity` (Mars CRM, [usage-log.md](usage-log.md)). With the user's
User ID, an agent with the Mars CRM database tools can replay the same runs without their words:

```sql
-- A user's runs, newest first, with each turn and tool call
select occurred_at, outcome, planner, turns, tool_calls, apps, trace
from crm.openskydive_activity where user_id = '<user id>' and kind = 'run' order by occurred_at desc limit 20;

-- Where each device got to, from install to a first finished run
select * from crm.openskydive_device_journey where user_id = '<user id>';

-- Install path events of one device
select occurred_at, event, from_version, ax, screen, helper
from crm.openskydive_activity where device_id = '<device id>' and kind = 'event' order by occurred_at;
```

A run row's `id` is the run id: the user's own `openskydive traces show <id>` prints the same run with its words.
