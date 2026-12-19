// HTTP routes of the built-in agent, for the HUD:
//   POST /agent        {instruction, provider?, max_turns?, context?, thread?} -> {run_id, thread_id}
//                      thread "continue" (default) joins the current thread unless it has been idle
//                      for 15 min; "new" starts one. A run in progress is stopped first.
//   POST /agent/steer  {run_id?, text, context?}            -> {run_id, thread_id}  (a finished run
//                      continues: the text starts a new run on the same thread)
//   POST /agent/stop   {run_id?}                            -> {run_id, stopped}
//   POST /agent/intent {text, rewrite?, vocabulary?}        -> {instruction, reason, by, text?}  (is a
//                      voice take meant for the agent? with rewrite, also the take cleaned up; never starts a run)
//   POST /agent/memory/reset {}                             -> {reset: true}  (clears agent-memory.json,
//                      the thread and its observations)
//   GET  /agent/thread  -> {thread_id, observations, current_task, raw_messages (count), observed_until, ...}
//   context: what the HUD saw when the user started speaking or typing, every field optional:
//     {pointer: {x, y}, app, app_name, window_title, element: {role, label, value}} (screen points,
//     top-left origin on the main display); rendered as one line before the user's words.
//   POST /agent/task   {instruction, apps, max_turns?, max_seconds?, approve?, approval_seconds?} -> {run_id}
//                      a task from another app (tasks.js, docs/agent-task.md): 409 while any run is in progress
//   GET  /agent/task?run_id=  -> {run_id, state, text, turns, pending: [approval], steps}
//   POST /agent/task/approve {run_id, approval_id, allow, reason?} -> {run_id, approval_id, allow}
//   GET  /events       SSE; each `data:` line is one JSON event with `type` and `run_id`.
//                      Replays kept events after Last-Event-ID (or ?after=); without one, replays the
//                      events of ?run_id= or of the run in progress, so a HUD that subscribes just
//                      after POST /agent misses nothing. Then streams live, with a ping every 15 s.
// These endpoints drive the desktop, so browsers are refused: any request with an Origin header,
// and POSTs that are not application/json (no CORS-simple form posts).

const json = (res, code, v) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString("utf8");
  return s ? JSON.parse(s) : {};
}

export async function agentRoute(req, res, url, runs) {
  if (req.headers.origin) return json(res, 403, { error: "browser requests are not accepted" });
  if (req.method === "GET" && url.pathname === "/events") return events(req, res, url, runs);
  if (req.method === "GET" && url.pathname === "/agent/thread") return json(res, 200, runs.threadInfo());
  if (req.method === "GET" && url.pathname === "/agent/decider") return json(res, 200, runs.deciderInfo());
  if (req.method === "GET" && url.pathname === "/agent/task") {
    const task = runs.tasks.read(url.searchParams.get("run_id"));
    return task ? json(res, 200, task) : json(res, 404, { error: "no such task" });
  }
  if (req.method !== "POST") return json(res, 405, { error: "method not allowed" });
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return json(res, 415, { error: "content-type must be application/json" });
  let body;
  try { body = await readJson(req); } catch { return json(res, 400, { error: "body is not JSON" }); }
  try {
    if (url.pathname === "/agent") {
      if (body.thread !== undefined && body.thread !== "continue" && body.thread !== "new") throw new Error('thread must be "continue" or "new"');
      const run = runs.start(body.instruction, { provider: body.provider, maxTurns: body.max_turns, context: body.context, thread: body.thread, effort: body.effort, background: body.background === true || body.mode === "background" });
      return json(res, 200, { run_id: run.id, thread_id: run.threadId });
    }
    if (url.pathname === "/agent/task") {
      const client = String(req.headers["x-openskydive-client"] ?? "").trim().slice(0, 60) || "another app";
      const run = runs.tasks.start(body, client);
      return json(res, 200, { run_id: run.id });
    }
    if (url.pathname === "/agent/task/approve") {
      const done = runs.tasks.approve(body);
      return done ? json(res, 200, done) : json(res, 404, { error: "no such approval" });
    }
    if (url.pathname === "/agent/steer") {
      const run = runs.steer(body.run_id, body.text, body.context);
      return run ? json(res, 200, { run_id: run.id, thread_id: run.threadId }) : json(res, 404, { error: "no such run" });
    }
    if (url.pathname === "/agent/stop") {
      const run = runs.stop(body.run_id);
      return run ? json(res, 200, { run_id: run.id, stopped: true }) : json(res, 404, { error: "no such run" });
    }
    if (url.pathname === "/agent/intent") {
      if (typeof body.text !== "string") throw new Error("text is required");
      const vocabulary = Array.isArray(body.vocabulary) ? body.vocabulary.filter((w) => typeof w === "string") : [];
      return json(res, 200, await runs.intent(body.text, { rewrite: body.rewrite === true, vocabulary }));
    }
    if (url.pathname === "/agent/decider") {
      return json(res, 200, runs.setDecider(body));
    }
    if (url.pathname === "/agent/memory/reset") {
      runs.resetMemory();
      return json(res, 200, { reset: true });
    }
    if (url.pathname === "/agent/runs") {
      return json(res, 200, { runs: [...runs.runs.values()].map((r) => ({ run_id: r.id, instruction: r.instruction, result: r.result ?? null })) });
    }
  } catch (e) {
    return json(res, e.status ?? 400, { error: e.message, ...e.extra });
  }
  return json(res, 404, { error: "not found" });
}

function events(req, res, url, runs) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" });
  res.write(": openskydive events\n\n");
  const raw = req.headers["last-event-id"] ?? url.searchParams.get("after");
  const only = url.searchParams.get("run_id");
  let after = raw != null && raw !== "" ? Number(raw) : NaN;
  if (Number.isFinite(after) && after > runs.seq) after = NaN;
  if (!Number.isFinite(after)) {
    const id = only ?? runs.active?.id ?? null;
    const first = id ? runs.events.find((e) => e.run_id === id) : null;
    after = first ? first.seq - 1 : runs.seq;
  }
  const send = (ev) => {
    if (only && ev.run_id !== only) return;
    const { seq, ...rest } = ev;
    res.write(`id: ${seq}\ndata: ${JSON.stringify(rest)}\n\n`);
  };
  const off = runs.subscribe(send, after);
  const beat = setInterval(() => res.write(": ping\n\n"), 15000);
  req.on("close", () => { clearInterval(beat); off(); });
}
