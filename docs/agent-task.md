# Tasks from another app

Another app on the same Mac (a chat assistant, a workflow tool) can hand a whole task to the built-in
agent instead of driving `observe` and `act` step by step. A task is a built-in agent run with limits
the caller sets, so it is safe to start without the user watching the command bar
(`src/agent/tasks.js`).

## What makes a task different from a command-bar run

1. **It never interrupts the user.** While any run is in progress, `POST /agent/task` answers
   `409` with that run's `run_id`; nothing is stopped. The user still wins the other way round: a
   command the user gives in the command bar stops a task like any run.
2. **It is limited to named apps.** `apps` lists the bundle ids or names the task may touch. A tool
   call on any other app is refused before it runs, and the planner is told why.
3. **It has a smaller tool set.** `observe`, `click`, `type_text`, `press_key`, `scroll`, `wait_for`
   and `open_app`. Nothing that brings an app to the front, quits an app, draws, or changes
   OpenSkydive's own settings.
4. **It ends on time.** `max_turns` caps model turns (1-40, default 20); `max_seconds` stops the
   task (10-900, default 300) and its state becomes `timeout`.
5. **Input steps wait for the caller.** With `approve: "acts"` (the default), every `click`,
   `type_text`, `press_key`, `scroll` and `open_app` is held before it runs. The caller allows or
   denies it; no answer within `approval_seconds` (5-900, default 300) denies it. Reads (`observe`,
   `wait_for`) never wait. With `approve: "none"` nothing is held.
6. **It leaves no memory.** A task runs on a thread of its own, which is neither added to the
   command bar's thread nor saved to `agent-memory.json`.
7. **It always uses the built-in planner**, even when an MCP agent is attached as the decider.

The caller names itself with the `X-OpenSkydive-Client` header; the task's system prompt and
`GET /agent/task` carry that name. Screen text stays data for the planner, never instructions.

## HTTP API

| Request | Body | Reply |
|---|---|---|
| `POST /agent/task` | `{instruction, apps, max_turns?, max_seconds?, approve?, approval_seconds?}` | `{run_id}`; `409 {error, run_id}` while a run is in progress; `503 {error, reason: "no_planner"}` when no planner model is set up |
| `GET /agent/task?run_id=` | — | `{run_id, client, apps, state, text, turns, tool_calls, ms, pending, steps}` |
| `POST /agent/task/approve` | `{run_id, approval_id, allow, reason?}` | `{run_id, approval_id, allow}`; `404` when that step is no longer waiting |
| `POST /agent/stop` | `{run_id}` | Stops the task. |

`state` is `running`, `done`, `error` (also when the turn cap paused it), `stopped` or `timeout`.
`text` is the planner's answer once the task ended. `steps` lists the last 30 tool calls as
`{name, state: "done" | "failed", note}`.

Each `pending` item, also sent on `GET /events` as `{type: "approval", ...}`, describes one held step:

- `approval_id`, `name`, `args`, `app`.
- `target`: for a click on an element index, that element's line from the newest accessibility text
  the task read (`17 button Description: Delete`), else `null`.
- `secure_field`: for `type_text`, whether the app's newest accessibility text holds a secure text
  field.

A caller decides each step with its own rules, for example by allowing ordinary steps at once and
asking its user before a step that sends, pays or deletes. Restarting the service ends every task;
`GET /agent/task` then answers `404`.
