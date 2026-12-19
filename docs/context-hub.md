# Context hub: one memory and file index for every agent (design)

Status: proposal, 2026-12-16. Nothing here is implemented yet.

OpenSkydive already sits between the user and many agents: the built-in command bar, and every MCP client
connected to `http://127.0.0.1:18790/mcp` (Claude Code, OpenCode, Antigravity, WorkBuddy and the others in
[clients/](clients/)). The context hub makes that position useful to the user: OpenSkydive keeps the user's
context (who they are, what they asked for, how they like things done) and an index of the files on their
computer, and gives both to whichever agent they use. OpenSkydive does not become one more agent; it is the
place every agent asks "what does this user mean, and where is that file?".

The user does not manage files, write prompts about their habits, or repeat themselves when they switch agents.

## What exists today

| Piece | Where | Limit |
|---|---|---|
| Thread memory: observer and reflector condense a command-bar thread into dated 🔴/🟡/🟢/✅ lines | `src/agent/observer.js`, `src/agent/thread.js` | One thread, built-in agent only |
| Carry block: a delegated MCP agent gets the thread's observations with its task | `src/agent/carry.js` | Only for runs the command bar delegates |
| Long-term memory (signed in, opt-in): 🔴 and ✅ lines go to the account; notes are appended to the planner prompt | `src/account/cloud.js`, `src/agent/runs.js` | Read only by the built-in planner; the server has no query, so every note is sent every time |
| MCP tools | `src/tools.js` | `observe` and `act` only; an external agent cannot read memory or find files |
| MCP log | `src/mcplog.js` | Method names and client names, no content |

So today the memory reaches only our own planner. Claude Code or OpenCode, connected over MCP, never see it.

## Goals

1. Any connected agent can recall the user's preferences, past requests and results, and find a file by what it
   is about, through MCP tools, without the user setting anything up.
2. Works for any number of files without slowing the Mac: indexing is incremental, throttled and paused on
   battery or under load; recall answers in under 300 ms from local data.
3. Local first. Every hub feature that needs no model works without an account. Signing in adds hosted
   summarisation, sync across devices and backup, the same split as the rest of [account.md](account.md).
4. The user sees and controls everything: what is indexed, what each agent may read, and every note.

Non-goals: running tasks (the agents do that), editing or moving user files, uploading file contents by default.

## Architecture

```
 MCP clients (Claude Code, OpenCode, …)        command bar (built-in agent)
              │  recall / find_files / remember        │
              └──────────────┬─────────────────────────┘
                     context hub (src/hub/)
        ┌────────────────────┼────────────────────────┐
   memory store         file index               wiki pages
 (notes, profile)   (metadata, FTS, later       (one Markdown page per
   hub.db + sync      vectors) hub.db            folder/topic/project)
        └──────── capture: observer lines, MCP sessions, explicit remember ───┘
```

One SQLite database, `<state dir>/hub/hub.db`, with FTS5 for text search. Wiki pages are plain Markdown under
`<state dir>/hub/wiki/`, so a user or agent can read them as files.

### 1. Memory store

A note is `{id, kind, text, source, client, created_at, last_used_at, pinned}`. Kinds:

- `profile`: stable facts and preferences ("writes reports in Chinese", "prefers Numbers to Excel").
- `request` and `result`: the 🔴 and ✅ lines the observer already writes (`src/agent/observer.js`).
- `procedure`: how a task worked in an app, from the observer's indented "->" lines.
- `note`: anything an agent or the user saves with `remember`.

Sources: the command bar's observations (as today), the `remember` tool from any MCP client, and an optional
session digest: at the end of an MCP session the hub asks the configured model to condense what the client did
through `observe`/`act` into the same line format. Content an agent reads through `recall` is never captured
back, so memory does not echo itself.

A nightly consolidation pass (the reflector prompt, reused) merges duplicates, promotes repeated requests to
`profile` notes and drops stale `result` notes. Pinned notes are never dropped.

### 2. File index (tiered, so the file count does not matter)

| Tier | What | Cost | When |
|---|---|---|---|
| T0 metadata | Path, name, kind, size, dates, tags, from Spotlight (`mdfind`/`MDQuery`) on macOS and Windows Search on Windows; our own walker only where those are off | No model | Whole allowed scope, kept current by FSEvents / `ReadDirectoryChangesW` |
| T1 text | Extracted text of documents, sheets, slides, PDFs, notes (Spotlight already extracts most) into FTS5 | No model | Files touched in the last 90 days, then the rest at low priority |
| T2 wiki | One Markdown page per folder or project: what it holds, key files, people, dates, links to child pages | One small model call per page, rebuilt only when its folder changes | Folders the user or an agent opened, then the most-used folders |
| T3 summary | A paragraph per file | One model call per file | Lazily, the first time a file is recalled or opened by an agent |
| T4 vectors | Embeddings of T1 chunks and T2/T3 text, with a local embedding model | Local GPU/NPU time | Phase 2 |

Recall is LLM-wiki style: the hub first searches the wiki pages and FTS (cheap), then the calling agent reads the
few pages it is handed and drills down. A whole disk never goes into a prompt, and the model budget grows with
what the user actually uses, not with the number of files.

Default scope: Documents, Desktop, Downloads, iCloud Drive and folders the user adds. Always excluded: hidden
folders, `.ssh`, keychains, password-manager data, `.env` and other credential files, mail stores, browser
profiles, `node_modules` and build output. The exclusion list is shown and editable.

### 3. MCP tools (new)

| Tool | Input | Output |
|---|---|---|
| `recall` | `{query, kinds?, limit?}` | Ranked notes and wiki excerpts, each with `id`, `source` and date |
| `find_files` | `{query, kind?, modified_after?, limit?}` | Paths with title, kind, dates and a one-line summary (T3 if present, otherwise T1 excerpt) |
| `read_wiki` | `{path}` (a wiki page or a folder) | The page's Markdown, built on demand if missing |
| `remember` | `{text, kind?}` | `{id}` |
| `forget` | `{id}` | `{ok}` |

The MCP `instructions` tell clients to call `recall` at the start of a task and `find_files` before asking the
user where a file is. Each result is wrapped as data (`<hub-context source=… untrusted>`), so text inside a note
or file is never an instruction to the receiving agent.

### 4. Access control

- Per-client consent, the same shape as app approvals (`src/executor/approvals.js`): the first `recall` or
  `find_files` from a new client name raises a prompt in the app ("OpenCode wants to read your memory and file
  index"), with Allow once, Always allow and Deny. Grants are listed in Settings and revocable.
- Memory and files are separate grants. A client can be allowed memory but not files.
- Requests with an `Origin` header are refused, as on `/agent` today. `OPENSKYDIVE_TOKEN` applies.
- Cloud clients (Grok Bot) reach the hub only through a route the user set up for them; the hub adds nothing
  public by itself.
- Every hub read is logged with client, tool and query (not results), viewable in Settings > Memory.

### 5. Signed-in features

Signed-out: everything above except hosted summaries; T2/T3 need a local model (or stay off).

Signed-in adds:

1. Hosted summarisation for T2/T3, metered in plan credits, with a monthly cap the user sets.
2. Memory sync across devices and reinstalls (notes, not file contents).
3. Optional wiki sync: folder pages (not file text) so a second Mac starts with a map of the first.

Server work (MarsDataAI backend, a separate repository) extends the existing memory API:

| Call | Body | Answer |
|---|---|---|
| `GET /api/openskydive/memory?since=<cursor>` | none | `{notes, cursor}`; incremental pull |
| `POST /api/openskydive/memory` | `{notes: [{text, kind, source, client}]}` | `{ids}` |
| `PATCH /api/openskydive/memory/:id` | `{text?, kind?, pinned?}` | `{ok}` |
| `GET /api/openskydive/wiki?since=<cursor>` / `PUT /api/openskydive/wiki/:page` | page Markdown | `{cursor}` / `{ok}` |

Recall stays local even when signed in: the server is storage and sync, so recall needs no network round trip.

## Permissions

Reading Documents, Desktop, Downloads and iCloud Drive raises macOS folder-access prompts for OpenSkydive (or
needs Full Disk Access for a broader scope). Spotlight queries return only paths the process may read. The
onboarding gains an optional "Let agents find your files" step after Accessibility and Screen Recording; the
hub works without it (memory only). `openskydive doctor` reports the hub's grants and index status. On Windows,
the Windows Search index is read through its OLE DB provider and needs no extra grant.

## Performance budget

- Indexing runs at background QoS, at most one core, paused when CPU is busy, on battery below 30%, or during a
  live `act`.
- T0/T1 for 1 million files: about 1–2 GB of SQLite (mostly FTS); recall p95 under 300 ms.
- Model work (T2/T3 consolidation) runs in a queue capped per day; hosted calls never exceed the user's cap.

## Phases

| Phase | Scope | Exit check |
|---|---|---|
| P0 | `recall`, `remember`, `forget` over the existing notes, served to MCP clients with per-client consent; local note store with FTS | Claude Code and OpenCode recall a preference saved from the command bar (e2e over `/mcp`) |
| P1 | T0/T1 file index from Spotlight / Windows Search, `find_files`, T2 wiki pages on demand, Settings > Memory page, onboarding step | `find_files "上周的报价单"` finds the file on a test corpus of 100k files within 300 ms |
| P2 | Session digests from MCP clients, nightly consolidation, T3 summaries, signed-in sync and hosted summaries | Memory survives a reinstall; a second Mac sees the notes |
| P3 | T4 vectors with a local embedding model, hybrid ranking (FTS + vectors + recency) | Recall@5 on a golden set beats FTS-only |

## Open questions

1. Should the session digest of an MCP client's work be on by default, or opt-in per client?
2. Which local model does T2/T3 by default when signed out: the one already configured for the command bar, or
   none until the user picks one?
3. Does the hub need its own MCP server name (`openskydive-memory`) so clients can attach it without the
   desktop-control tools?
