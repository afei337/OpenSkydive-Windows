# Account, plans and cloud features

Signing in is optional. Every local feature (the executor, local models, MCP) works without an account.
An account adds three things: hosted model tokens from a paid plan, log upload for remote troubleshooting,
and long-term memory kept across machines and reinstalls. A signed-in device also keeps a usage log (which kind of action ran on
which app, and whether it worked; never text, screen contents or files), described in [usage-log.md](usage-log.md).


Accounts are MarsDataAI accounts: the same sign-in (email code, phone, Google, Apple, WeChat) as
<https://marsdata.ai>. The app never sees a password and never holds a MarsDataAI session. It holds only an
OpenSkydive device token that can do the calls below and nothing else, and that the user can revoke.

## Sign-in

1. The app asks the local service for a sign-in URL (`POST /account/login`).
2. The service makes a random `state` and a PKCE verifier, keeps both in memory for 10 minutes, and answers
   `https://marsdata.ai/openskydive/connect?state=<state>&code_challenge=<S256>&redirect_uri=http://127.0.0.1:<port>/account/callback&device=<host name>`.
3. The app opens that URL in the default browser. The page signs the user in with the website's normal
   sign-in if needed, shows "Connect OpenSkydive on <device>?" and, on approval, redirects the browser to
   `redirect_uri?code=<one-time code>&state=<state>`. The code lives 5 minutes and works once. Cancel sends
   `redirect_uri?error=access_denied&state=<state>`, which the callback page reports.
4. The service checks `state`, then exchanges the code (below) and stores the device token in
   `<state dir>/account.json`, mode 0600. The browser tab shows "You can close this tab".

`redirect_uri` must be `http://127.0.0.1:<port>/account/callback` (loopback only, any port).

## Server API

Base URL `https://marsdata.ai` (override with `OPENSKYDIVE_ACCOUNT_API` or the config's `account.api`).
Every call after the exchange sends `Authorization: Bearer <device token>`. Errors are
`{ "error": "<code>", "message": "<text>" }` with a 4xx or 5xx status. Codes: `invalid_grant` (a bad, expired or
used code, or a PKCE mismatch), `invalid_redirect_uri`, `unauthorized` (missing or revoked token), `invalid_body`,
`payload_too_large`, `unknown_plan`, `not_found`; the model proxy answers 402 `plan_required` or `credits_exhausted`.

| Call | Body | Answer |
|---|---|---|
| `POST /api/openskydive/device/token` | `{code, code_verifier, redirect_uri}` | `{token, account}` |
| `DELETE /api/openskydive/device/token` | none | `{ok: true}`; revokes this device token |
| `GET /api/openskydive/me` | none | `{account}` |
| `GET /api/openskydive/plans` | none (no token needed) | `{plans: [plan]}` |
| `POST /api/openskydive/checkout` | `{plan, currency}` (`usd` or `cny`, either case) | `{url, order_no}`; Stripe Checkout, with Alipay for `cny` |
| `GET /api/openskydive/orders/:order_no` | none | `{order: {order_no, plan, currency, amount, status, created_at, paid_at, expires_at, checkout_url}, account}`; settles a pending order Stripe reports paid first; 404 for another account's order |
| `POST /api/openskydive/logs` | `{reason, client, files: [{name, text}]}` (at most 4 MB) | `{id}`; a ticket support can read |
| `POST /api/openskydive/usage` | `{device, records}` (at most 200 records, 256 KB) | `{accepted, duplicates}`; see [usage-log.md](usage-log.md) |
| `GET /api/openskydive/memory` | none | `{notes: [{id, text, created_at}]}` |
| `POST /api/openskydive/memory` | `{notes: [{text}]}` (at most 50 per call) | `{ids}` |
| `DELETE /api/openskydive/memory/:id` | none | `{ok: true}` |
| `GET /api/openskydive/skills` | none | `{skills: [skill]}`; enabled skills only, newest updated first |
| `GET /api/openskydive/support/identity` | none | `{app_id, user_id, token}`; signed Intercom identity |
| `POST /api/openskydive/v1/chat/completions` | OpenAI Chat Completions, streaming | OpenAI-compatible; metered against the plan |
| `GET /api/openskydive/v1/transcriptions/stream` | WebSocket, query `locale`, `phrases` | Mars Voice, below; metered against the plan |

`account` is `{user_id, email, plan, plan_ends_at, plan_cancelled_at, credits: {used, limit}, gateway, voice}`; `voice` is
`{path, model}` while a plan runs and the server has Mars Voice (below), `null` otherwise. `plan` is `trial` during the
free trial (below), a plan id while a paid plan runs, and `null` otherwise. `gateway` is `null` until a plan is active, then
`{base_url, model, convention, context_tokens, models}`. `models` lists every hosted model as
`{id, convention, reasoning_style, default_reasoning, context_tokens}`, default first: `Mars-1.8 Ember`,
`Mars-2.0 Flare` and `Mars-2.0 Blaze`, each with `reasoning_style` `openai` (`reasoning_effort` low, medium or
high) and `default_reasoning` `low`. `model` and `convention` repeat the default model, for clients that read
only those. The service adds each model as a provider with the device token as its API key: the default as
`openskydive-cloud`, the others as `openskydive-cloud-<last word of the id, lowercased>` (`-flare`, `-blaze`).
A planner with no thinking level picked sends `default_reasoning`. `convention` is how the model writes
coordinates ([models.md](models.md)).

A plan is `{id, name, usd, cny, period, credits, features: [text]}`.

The website needs two more things from the server: `GET <base>/openskydive/checkout?plan=<id>&currency=usd|cny`, a page
that signs the buyer in and redirects to Stripe Checkout (the pricing page links there), and CORS on
`GET /api/openskydive/plans` for `https://openskydive.bot`.

## Web console

A signed-in page on the website where the account holder manages what the app's Settings > Account shows, plus
API keys. It is served at `https://openskydive.bot/console/<page>` by the MarsDataAI web app (the same build as
the connect and checkout pages); the site nav links to it ("Console"), and the old
`https://marsdata.ai/openskydive/console/<page>` redirects there permanently (301). An anonymous
visit goes through the website's normal sign-in and comes back. The layout is the MarsDataAI settings shell
(a grouped sidebar on the left, the page on the right), grouped like the MarsDataAI settings: Information, then
Settings. Profile, My orders and Appearance are the MarsDataAI settings pages themselves, with the same layout:

| Page | Path | Shows |
|---|---|---|
| Profile | `profile` | avatar and name, bind phone, bind email (shown masked, e.g. `b****@example.com`), set or change password, the user ID with a copy button, contact us (the support chat; when it cannot load, mail to `support@openskydive.bot`), sign out. Each step opens under `profile/` (`phone`, `email`, `…/verify`, `…/merge`, `password`) |
| Usage | `usage` | credits used of the plan's limit, daily credits and tokens for a date range, split by model and by key |
| API keys | `keys` | API keys (create, name, revoke; the secret is shown once) and the signed-in devices (sign one out) |
| Billing | `billing` | a Free card, then the plans: buy or extend one (checkout); the current plan and its end date, with Cancel subscription while a paid plan runs, or the scheduled move to Free and Resume once cancelled (see Cancelling below); the order history |
| My orders | `orders` | every order by day (paid, pending, expired), searchable by order number; `orders/<order_no>` opens one: a paid order's receipt, a pending order's pay sheet (time left, continue to Stripe Checkout, the page switches by itself once paid), an expired order's notice leading back to Billing |
| Memory | `memory` | long-term memory notes: add, edit, delete |
| Skills | `skills` | account skills (list, create, edit, enable/disable, delete) and built-in skills (read-only) |
| Appearance | `appearance` | light or dark, or follow the system; applies to the whole console and is kept in the browser |
| Logs | `logs` | log bundles the app uploaded for support to troubleshoot: list, open a file's text, delete. The name Files and the `files` path are reserved for the multi-device file index and self-evolving skills |

### User ID

Profile shows the account's user ID, the MarsDataAI account id (a UUID) by its first group, for example `7be031e2`;
the copy button copies the whole id. It is the same id every OpenSkydive record is filed under (devices and keys,
orders, usage, memory, skills, log uploads), so a user reads it to support and support finds the account, its usage
and its uploaded logs by it. The id only locates an account; it grants nothing, and every console call reads the
caller from the session.

### API keys

An API key is an `osd_…` token like a device token, created in the console instead of by signing in from the app.
It is stored hashed; the console shows the whole secret once, then only its first 8 characters. A key reaches
`POST /api/openskydive/v1/chat/completions` and `GET /api/openskydive/me` only (anything else answers 403
`forbidden`), is metered against the account's plan like the app, and works until revoked. Usage rows record the
device or key that made the call, so Usage can split by key.

### Console API

Calls carry the MarsDataAI web session (same origin), not a device token. Errors use the shape above; an `:id` that
is not the account's own answers 404 `not_found`. Dates are `YYYY-MM-DD` in the time zone `tz` (an IANA name,
default `UTC`); `to` defaults to today and `from` to 29 days before `to`; a range is at most 92 days (400
`invalid_range`, also when `from` is after `to`; a bad date or zone is 400 `invalid_query`).

| Call | Body | Answer |
|---|---|---|
| `GET /api/me/openskydive/account` | none | `{account}`, as `GET /api/openskydive/me` |
| `GET /api/me/openskydive/usage?from&to&tz` | none | `{from, to, tz, days: [{date, model, key_id, input_tokens, output_tokens, credits}], totals: {input_tokens, output_tokens, credits}, keys: [key]}`; `keys` holds every `key_id` in `days`, revoked ones too; `key_id` is null once its device row is gone |
| `GET /api/me/openskydive/keys` | none | `{keys: [key]}`, unrevoked only, newest first |
| `POST /api/me/openskydive/keys` | `{name}` (1–64 characters) | `{key, token}`; `token` is the only time the secret is sent; at most 50 unrevoked keys (409 `too_many_keys`) |
| `DELETE /api/me/openskydive/keys/:id` | none | `{ok: true}`; revokes an API key or signs a device out |
| `GET /api/me/openskydive/orders` | none | `{orders: [{order_no, plan, currency, amount, status, created_at, paid_at}]}`, newest first; `status` is `paid`, `pending` or `expired` (unpaid after its 60-minute Checkout) |
| `POST /api/me/openskydive/checkout` | `{plan, currency}` | `{url, order_no}` |
| `POST /api/me/openskydive/plan/cancel` | none | `{account}`; cancels the running paid plan (see Cancelling); 409 `no_paid_plan` without one (no plan, the trial, or one that ended); cancelling again keeps the first time |
| `DELETE /api/me/openskydive/plan/cancel` | none | `{account}`; takes the cancellation back; 409 `no_paid_plan` as above |
| `GET /api/me/openskydive/orders/:order_no` | none | `{order, account}`, as the device call; the checkout return page polls it |
| `GET /api/me/openskydive/memory` | none | `{notes: [{id, text, created_at}]}` |
| `POST /api/me/openskydive/memory` | `{notes: [{text}]}` | `{ids}` |
| `PATCH /api/me/openskydive/memory/:id` | `{text}` (1–4000 characters) | `{note}` |
| `DELETE /api/me/openskydive/memory/:id` | none | `{ok: true}` |
| `GET /api/me/openskydive/skills` | none | `{skills: [skill]}`, newest updated first |
| `POST /api/me/openskydive/skills` | `{name, triggers, body, enabled?}` (`enabled` defaults to `true`) | `{skill}`; at most 100 skills (409 `too_many_skills`), unique name per account (409 `duplicate_name`) |
| `PATCH /api/me/openskydive/skills/:id` | `{name?, triggers?, body?, enabled?}` | `{skill}`; unique name per account (409 `duplicate_name`) |
| `DELETE /api/me/openskydive/skills/:id` | none | `{ok: true}` |
| `GET /api/me/openskydive/logs` | none | `{uploads: [{id, reason, client, files: [{name, bytes}], bytes, created_at}]}` |
| `GET /api/me/openskydive/logs/:id` | none | `{upload}` with `files: [{name, text}]` |
| `DELETE /api/me/openskydive/logs/:id` | none | `{ok: true}`; support can no longer read it |

`key` is `{id, kind, name, prefix, created_at, last_used_at}`; `kind` is `device` (its `name` is the device name)
or `api_key`; `prefix` is null for a device signed in before API keys existed. In usage `keys` a key also carries
`revoked_at` (null while it works). An upload's `client` is the object the app sent with `POST /api/openskydive/logs`,
kept as sent (today `{app, macos}`; anything that is not an object reads `{}`). Deleting a file bundle or a note is
permanent.

## Plans

A plan lasts 30 days; buying again extends it and carries unspent credits over. Payment activates the plan
through the Stripe webhook or, if that is late, the first order poll that finds the session paid (see Payment below). `credits` count billed
hosted-model usage, 1 credit = US$0.01: Starter 190, Pro 2,690, Max 10,000. The hosted models are
`Mars-1.8 Ember` (default), `Mars-2.0 Flare` and `Mars-2.0 Blaze`, all with thinking level `low` unless the user
picks another. Model ids are these product names: the gateway maps each to the model behind it, and no response
names the vendor or its model id.

### Payment

As in Mars CRM, the order is polled, not guessed. `POST /account/checkout` answers `{url, order_no}` and the service
watches that order (`src/account/orders.js`): `GET /api/openskydive/orders/:order_no` every 3 s for 10 minutes, then
every 15 s, for 65 minutes in all (Checkout lives 60), surviving a restart (`pending_order` in `account.json`). The
server settles an order whose Stripe session already reads paid on that read, so a late webhook costs nothing. A paid
answer carries the account, so the plan, its credits and the hosted models switch on at once, with no Refresh. `GET
/account` reports `pending_order` while it waits and `paid_order` for 10 minutes after; Settings > Account shows both.
Stripe returns the buyer to `<base>/openskydive/checkout/<order_no>?stripe=success|cancel`, which polls the same order and
says when the plan is active.

### Cancelling

Billing works like ChatGPT's cancel flow: the catalog opens with a Free card (the app with the user's own model key,
no hosted models or credits), and while a paid plan runs its button, Switch to Free, and Cancel subscription under
the current plan open one confirmation. A plan is a one-time 30-day purchase, so nothing renews and cancelling
refunds nothing: the plan keeps its credits and hosted models until `plan_ends_at`, then the account has no plan.
`account.plan_cancelled_at` records the choice (null otherwise); Resume clears it, and so does the next paid order.
The trial cannot be cancelled; it ends by itself.

### Free trial

Every account gets one free trial: plan `trial`, 30 days, 2,000 credits, metered like a paid plan. The server grants
it on the first read of the account (the sign-in exchange, `GET /api/openskydive/me` or the web console), so the
sign-in answer already carries `plan: "trial"` and a `gateway`, and the hosted models work at once. It is granted once
per account and never returns after it ends. It is not sold, so `GET /api/openskydive/plans` does not list it; buying a
plan during the trial carries the unspent trial credits over.

Prices are monthly. The server's `GET /api/openskydive/plans` is the source of truth; the website and the
app read it and show these values only while it cannot be reached.

| Plan | USD | CNY | For |
|---|---|---|---|
| `starter` | 1.9 | 12.9 | Trying hosted models on light daily tasks |
| `pro` | 26.9 | 179 | Everyday use across apps |
| `max` | 100 | 669 | Heavy, all-day automation |

## Mars Voice

A cloud voice input model that comes with every plan, the trial included: Settings > Voice and the command bar's
Voice capsule list it as "Mars Voice". It needs no setup: the first time a signed-in account includes it on a Mac
that still uses Apple dictation, the app switches to it; any later pick of the user's stands. While the account
does not include it (signed out, no plan) a Mac that picked it listens with Apple dictation.

The apps stream to the local service as for a local model (`/voice/stream?model=mars&locale=<BCP 47>&phrases=<the
vocabulary, comma-separated>`, Float32 16 kHz). The service holds the device token and relays the audio
(`src/voice/mars.js`) to `GET <base>/api/openskydive/v1/transcriptions/stream` (`account.voice.path`), a WebSocket with
`Authorization: Bearer <device token>`:

- Client: binary frames of 16 kHz mono 16-bit little-endian PCM (at most 16 KB each), then the text frame
  `{"type":"stop"}`.
- Server: `{"type":"ready"}`, then `{"type":"text","final","interim"}` as words settle (`final` is all settled text so
  far, `interim` follows it), then `{"type":"done","text"}` with the whole dictation, or `{"type":"error","error"}`.
- Refusals before the upgrade use the error shape above: 401 `unauthorized`, 402 `plan_required` or
  `credits_exhausted`, 503 `voice_unavailable`.

The service turns each newly settled part into one final segment of the local contract and the apps show its own
words for a refusal. Audio leaves the computer for the account server and is never stored. A dictation is billed
when it ends, by the recognized audio's length, in credits, as one usage row named `Mars Voice`.

## Log upload

Off until the user sends logs. Each upload is one action the user starts in Settings > Account, after a
sheet that lists what goes out: the service log (`openskydive.log`, last 2 MB), the MCP call log, the
`doctor` report, the app and macOS versions, and an optional note. Screenshots and accessibility trees are
never sent. The answer's `id` is what the user quotes to support.

## Usage log

On while signed in; Settings > Account > "Share usage log" turns it off. Settings > Account also shows the User ID
(with Copy) that a user quotes to support. What it holds, and what it never holds: [usage-log.md](usage-log.md).

## Long-term memory

Off until the user turns it on. When on, the agent's 🔴 (user requests and preferences) and ✅ (finished
tasks) observations ([built-in-agent.md](built-in-agent.md)) are added to the account's memory, and the
newest notes are given to the planner at the start of each run. Settings > Account lists the notes and
deletes any of them.

## Skills

A skill is a user playbook (`src/agent/playbooks.js`) managed in the web console (`/openskydive/console/skills`)
and synced to every signed-in Mac.

`skill` is `{id, name, triggers, body, enabled, created_at, updated_at}`:

- `name`: 1–64 characters (trimmed), unique per account (case-insensitive; 409 `duplicate_name`).
- `triggers`: 1–20 non-empty strings, each 1–64 characters (words that bring the skill into an instruction).
- `body`: 1–8000 characters of Markdown instructions.
- `enabled`: boolean; disabled skills stay in the console but are excluded from `GET /api/openskydive/skills`.

Device sync:

- While signed in, the local service pulls `GET /api/openskydive/skills` on startup, on sign-in, on Refresh,
  and periodically every 5 minutes (override with `OPENSKYDIVE_SKILLS_POLL_MS`).
- Synced skills are written as Markdown files (`---\ntriggers: ...\n---\n<body>`) into `<playbooks dir>/synced/`,
  never touching the user's own files in `<playbooks dir>/*.md`. Disabled or deleted skills are removed from
  `synced/`; signing out clears `synced/`.
- When matching playbooks, a local file in `<playbooks dir>/*.md` takes precedence over a synced skill with the
  same name (case-insensitive). Built-in skills (`skills/<name>/SKILL.md` with `playbook: true`) are read-only in
  the console and apply only when no user playbook (local or synced) matches.
- `GET /account` reports `skills_synced` (the number of synced skills on disk), shown in Settings > Account.
