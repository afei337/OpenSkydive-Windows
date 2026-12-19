# Usage log

A signed-in device records what OpenSkydive did, so support can find a user's failures by user ID and the team can
see which use keeps people paying. It records **what kind of action ran, on which app, and whether it worked**, the
**run trajectory** (each model turn and tool call of a built-in run, as kinds, apps, codes and times) and the
**install path** (install, updates, launches, permissions, sign-in): never what the user typed or said, what was on
screen, or any file. The full words of every run stay on the machine, in the local run traces
([run-traces.md](run-traces.md)).

Signed out, nothing is sent. Install-path events (`event` records, below) made while signed out wait on the machine
(at most 500, no text in them) and join the queue when the user signs in, so the path from install to first run can be
seen; nothing else is kept while signed out. Signed in, the log is on; Settings > Account > "Share usage log" turns it
off (`POST /account/usage-log {enabled}`), and turning it off deletes the records still waiting on this machine.
Settings > Account also shows the account's **User ID** with a copy button: the ID a user quotes to support.

## What a record holds

Records are built from an allowlist of named fields. No free text leaves the machine: not the instruction, not the
model's answer, not an error message, not an accessibility label, window title, file name or path, not a
screenshot. An error is sent only as a code from the list below, worked out on the device.

Every record:

| Field | Value |
|---|---|
| `id` | UUID made on the device; the server ignores a repeat |
| `kind` | `action` (one observe, act or open_app), `run` (one built-in agent run) or `event` (one install-path event) |
| `at` | start, ISO-8601 UTC |
| `ms` | duration in milliseconds |
| `source` | who asked: `app` (an `event`), `agent` (the built-in planner), `resident`, `channel` (a run handed to an attached agent), or `mcp:<client>` (an MCP client by its self-reported name) |
| `ok` | boolean |
| `error_code` | null when `ok`, else one code below |

An `action` adds:

| Field | Value |
|---|---|
| `tool` | `observe`, `act` or `open_app` |
| `app` | the target app: its bundle id or process name (`com.apple.calculator`, `excel.exe`); a path is cut to its last part without the extension |
| `steps` | number of steps in the act |
| `primitives` | the kind of each step, in order, at most 50: `click`, `type`, `key`, `scroll`, `drag`, `wait`, `shift`, `fill`, `draw`, `jianying`, `sheet`, `other`. `type` says that text was typed, never the text |
| `failed_step` | index of the step that failed, or null |

A `run` adds:

| Field | Value |
|---|---|
| `outcome` | `done`, `error`, `stopped` (the user stopped it) or `paused` (its turn budget ran out) |
| `turns` | model turns |
| `tool_calls` | tool calls over all turns |
| `apps` | the apps it acted on, in first-use order, at most 20, normalised like `app` |
| `planner` | `hosted:<Mars model name>` (lowercased, spaces as dashes: `hosted:mars-1.8-ember`), `local` (a model on this machine) or `byok` (the user's own API key) |

| `trace` | the run's trajectory: at most 200 entries in order, each a `turn` or a `tool` entry (below); absent from older clients |

A run record's `id` is the run's own id, the name of its local trace file, so support can ask the user for that file.

Trajectory entries:

| Entry | Fields |
|---|---|
| `{"t": "turn"}` | `n` (turn number from 1), `model_ms` (model time, or null), `first_token_ms` (or null), `calls` (tool calls the turn made) |
| `{"t": "tool"}` | `n` (its turn), `tool` (one of `observe`, `click`, `type_text`, `press_key`, `scroll`, `wait_for`, `open_app`, `activate_app`, `draw`, `quit_app`, `open_settings`, `resize_bar`, `change_settings`, `product_docs`, `other`), `app` (normalised like `app`, or null), `ok`, `error_code` (null when `ok`), `ms` |

The tool's arguments, the text it typed, the keys' meaning beyond the tool name, and its result text never leave
the machine.

An `event` adds:

| Field | Value |
|---|---|
| `name` | `install` (first start of the service on this machine), `update` (first start of a new version), `launch` (every start of the service), `permission` (Accessibility, Screen Recording or the helper changed since the last check) or `sign_in` |
| `from_version` | `update`: the version before, else null |
| `ax` | Accessibility granted to the executor (true, false, or null when not checked) |
| `screen` | Screen Recording granted to the executor (true, false or null) |
| `helper` | the executor helper answered (true, false or null) |

An event's `ok` is false, with `error_code` `permission` or `executor`, when a check failed. `ms` is 0.
Checks run 20 s after the service starts and every 6 hours.

`source` and `app` keep only `[a-z0-9._:-]` after lowercasing, at most 64 characters; anything else reads `other`.
An MCP action that is one step of a run is still recorded as its own `action`, so a run's actions and the run itself
can both be counted.

### Error codes

| Code | Meaning |
|---|---|
| `not_found` | the element, window or text to act on was not there |
| `permission` | Accessibility or Screen Recording missing, the app not approved, or the screen locked |
| `app_not_running` | the target app was not running or could not be opened |
| `timeout` | a step or wait ran out of time |
| `aborted` | the user stopped it, steered, or the client cancelled |
| `renumbered` | element indices changed under another agent's read |
| `vision` | the vision model could not locate the target |
| `executor` | the executor helper could not be reached or crashed |
| `invalid_args` | the request itself was malformed |
| `model` | the planner's model call failed |
| `quota` | the hosted plan's credits ran out or no plan is active |
| `other` | anything else |

## Device

Each upload carries the device once, not per record: `app_version`, `platform` (`darwin` or `win32`),
`os_version`, `arch`, `executor` (`native` or `chatgpt`) and `locale` (for example `zh-Hans`). The device itself is
the signed-in device token: no hardware ID is made or sent.

## Upload

`POST /api/openskydive/usage` with the device token (`Authorization: Bearer osd_…`; an API key answers 403
`forbidden`), body `{device, records}`: at most 200 records and 256 KB. The answer is `{accepted, duplicates}`.
A record with a bad field is skipped and counted in neither; the rest are kept.

The service queues records in `<state dir>/usage-queue.jsonl` (the newest 5,000 are kept: past 5,500 the oldest are dropped) and sends a
batch every 60 s (`OPENSKYDIVE_USAGE_FLUSH_MS` overrides it, for tests), or sooner once 50 are waiting. Sending never blocks or slows an action. On a network error or a 5xx it
keeps the batch and waits 30 s, doubling to 30 minutes. A 401 clears the queue (the device was signed out), a 404
`not_found` (a server without this call) or any other 4xx drops that batch. Signing out clears the queue.

## Server

`crm.openskydive_activity`, one row per record, with the account's `user_id` and the `device_id` of the token
that sent it, kept 400 days and deleted with the account. Indexes: `(user_id, occurred_at desc)` for support,
`(occurred_at)` for daily analysis. Columns beside the record fields: `trace` (jsonb), `event`, `from_version`, `ax`,
`screen`, `helper`. Three views:

- `crm.openskydive_activity_daily`: per user and day: actions, failed actions, runs, the apps used and the most
  frequent error code.
- `crm.openskydive_account_activity`: per user: first and last active day, active days, actions, failure rate,
  runs by `source` and `planner`, current plan and its end, paid orders and credits used (joined from
  `crm.openskydive_subscription`, `crm.openskydive_order` and `crm.openskydive_usage`), so paying and non-paying users can be
  compared on how they use the app.
- `crm.openskydive_device_journey`: per device: install, last update and its version, first launch with Accessibility
  and Screen Recording both granted, sign-in, first run, first run that ended `done`, runs, failed runs, and the
  newest permission state, so the install funnel and where people stop can be read device by device.

Support finds a user's recent failures by the User ID (or email) with the database tools of Mars CRM; a log bundle
the user sent (`OSL-…`) belongs to the same `user_id`.
