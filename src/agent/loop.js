// One agent run: plan with a streaming brain, execute each tool call as soon as it is complete,
// feed results back, repeat until the model answers without a tool call. Interrupts:
//   steer(text)  aborts the model stream and the running step, then replans with the new message
//   stop()       aborts and ends the run
// A run works on a thread (thread.js): its messages join the thread's append-only log, and each
// request is a projection of that log (projection.js). Every action goes through Runtime.run,
// so runs and MCP clients share its per-app lanes (lanes.js): the tool calls of one turn on
// different apps run at the same time, those on one app in order, and the turn ends with one
// reset per app it touched.
import { resizeBar, wantsResize } from "./bar.js";
import { changeSettings, wantsAppSettings } from "./appsettings.js";
import { lookupProductDocs } from "./product-docs.js";
import { SYSTEM_PROMPT, laneApp, toPlan, openApp, openSettings, toolsFor, wantsFront, wantsQuit, wantsSettings } from "./tools.js";
import { resolveStep } from "../step.js";
import { DEFAULT_CONTEXT_TOKENS } from "../config.js";
import { searchWinget, installWinget } from "./winget.js";
import { RealtimeBrain } from "./realtime.js";
import { videoFor } from "./video.js";
import { Thread, withContext } from "./thread.js";
import { limitsFor, prune, shrinkOn413 } from "./projection.js";
import { Shots, quotesPixels } from "./shots.js";
import { Verifier } from "./verify.js";
import { record } from "./record.js";
import { Budget, wrapUp } from "./budget.js";
import { observeApp } from "../screentext.js";
import { laneOf } from "../tools.js";
import { platform } from "../platform/index.js";
import { needsFront } from "../keyguard.js";

const KEEP = { reset: false };
// The built-in agent is one owner of the element indices it reads (tools.js Runtime.run).
const OWNER = "openskydive:agent";
const STOPPED = "(Stopped by the user before finishing.)";

export class AgentRun {
  // canDraw: the planner may get the draw tool; drawing: the thread was already about a picture.
  constructor({ id, instruction, brain, rt, emit, maxTurns = 12, system = SYSTEM_PROMPT, thread, limits, context, canDraw = false, drawing = false, agent = "OpenSkydive", only = null, gate = null, verify = true, screen = null, judge = false, effort, failLimit = 0, background = false }) {
    // judge: an answer after changes gets a verdict from one more request (verify.js).
    // screen(): a "[Screen: ...]" line naming the windows on screen at the start (screen.js), or null.
    // only: the tool names this run may see; gate(name, args, signal): why a call may not run, or null (tasks.js).
    Object.assign(this, { id, instruction, brain, rt, maxTurns, system, context, canDraw, drawing, agent, only, gate, screen, judge, background });
    this.effort = effort;
    this.failLimit = Number.isFinite(failLimit) && failLimit > 0 ? failLimit : 0;
    this.failures = 0;
    this.failedCalls = new Set();
    this.thread = thread ?? new Thread();
    this.threadId = this.thread.id;
    this.limits = limits ?? limitsFor(DEFAULT_CONTEXT_TOKENS);
    // A realtime session is stateful and indexes what it was sent: it gets the raw messages of
    // this run (append-only), with the thread's observations in its system prompt.
    this.stateful = brain instanceof RealtimeBrain;
    this.emit = (e) => emit({ ...e, run_id: id, t: Date.now() });
    this.said = [instruction]; // the user's own words in this run (no context lines)
    this.inbox = [];
    this.stopped = false;
    this.ctl = null;
    this.seen = new Map(); // app -> last AX state shown to the model
    this.latest = new Map(); // app -> newest AX state read, for naming element targets
    this.stats = { turns: 0, tool_calls: 0, model_ms: 0, started: Date.now() };
    this.appsUsed = new Set(); // apps it acted on, for the usage log
    this.shots = new Shots({ norm: brain.convention === "norm1000yx" }); // screenshots as the model sees them, and its pixels mapped back (shots.js)
    this.verifier = new Verifier({ enabled: verify, onEvent: (e) => this.emit({ type: "verify", ...e }) }); // no answer before a look at what changed (verify.js)
  }

  // Start once `after` (the previous run on this thread) has settled: the log is touched by one
  // run at a time.
  start(after) {
    this.done = (async () => { if (after) await after.catch(() => {}); return this.loop(); })()
      .catch((e) => this.finish(false, `Error: ${e.message}`, "error", e.message));
    return this.done;
  }

  steer(text, context) {
    this.said.push(text);
    this.inbox.push(withContext(text, context));
    this.emit({ type: "status", state: "planning", message: "steered" });
    this.ctl?.abort(new Error("steered"));
  }

  stop() {
    this.stopped = true;
    this.ctl?.abort(new Error("stopped"));
  }

  status(state, message) { this.emit({ type: "status", state, ...(message && { message }) }); }

  finish(ok, text, state = ok ? "done" : "error", message) {
    if (this.result) return this.result;
    if (this.video) { this.stats.video_frames = this.video.sent; this.video.stop().catch(() => {}); }
    this.brain.close?.(); // a realtime brain holds a session per run
    const t = this.thread;
    if (this.runStart !== undefined) t.push({ role: "assistant", content: state === "stopped" ? STOPPED : text }, { kind: "answer", run: this.id });
    t.busy = false;
    t.lastActive = Date.now();
    const ms = Date.now() - this.stats.started;
    this.result = { ok, text, state, ...this.stats, ms };
    this.endMessage = message; // classified into an error code by the usage log, never sent
    this.emit({ type: "final", ok, text, turns: this.stats.turns, tool_calls: this.stats.tool_calls, ms, thread_id: t.id, ...(this.video && { video_frames: this.video.sent, video_streamed: this.video.streamed }) });
    this.status(state, message);
    return this.result;
  }

  // Drop what a finished run no longer needs; its messages live on in the thread.
  release() {
    this.seen.clear();
    this.latest.clear();
    this.inbox = [];
    this.thread = null;
  }

  // The request for this turn.
  view() {
    const t = this.thread;
    if (this.stateful) return [{ role: "system", content: this.system + t.memoryBlock() }, ...t.log.slice(this.runStart)];
    t.prune(this.system, this.limits);
    // With live frames every request already carries the newest screen: old states and screenshots
    // are dead weight, so prune them each turn instead of waiting for the context high-water mark.
    if (this.video) prune(t, { high: 0, low: 0 });
    return t.project(this.system);
  }

  async loop() {
    const t = this.thread;
    t.busy = true;
    t.lastActive = Date.now();
    t.activate();
    this.runStart = t.log.length;
    this.video = videoFor(this.brain, this.rt); // live frames of the app being worked on (video.js)
    const seen = this.screen ? await this.screen().catch(() => "") : "";
    t.push({ role: "user", content: (seen ? `${seen}\n` : "") + withContext(this.instruction, this.context) }, { kind: "instruction", run: this.id });
    this.status("planning");
    const budget = new Budget(this.maxTurns);
    for (let turn = 1; ; turn++) {
      if (this.stopped) return this.finish(false, "Stopped.", "stopped");
      if (this.inbox.length) budget.reset();
      while (this.inbox.length) t.push({ role: "user", content: this.inbox.shift() }, { kind: "steer", run: this.id });
      if (budget.stalled() || !budget.take()) {
        const end = await this.pause(budget);
        if (end) return end;
        continue; // steered while wrapping up: the steer starts a fresh budget
      }
      this.ctl = new AbortController();
      const signal = this.ctl.signal;
      if (turn > 1) this.status("planning", `turn ${turn}`);
      const execs = [];
      // Calls on one app run in order (a steer cancels the ones still waiting); calls on different
      // apps overlap. A call outside the app lanes (open_app) waits for all before it, and all after wait for it.
      let barrier = Promise.resolve();
      const onApp = new Map(); // app -> its last call this turn
      let r = null;
      let err = null;
      let thinking = false;
      try {
        await this.video?.flush();
        r = await this.brain.turn({
          messages: this.view(), tools: this.tools(), signal,
          reasoningEffort: this.effort,
          onThought: (delta) => { if (!thinking) { thinking = true; this.status("thinking"); } this.emit({ type: "thought", delta }); },
          onText: (delta) => this.emit({ type: "text", delta }),
          onRetry: (r) => this.status("planning", `${r.error ? `model unreachable (${r.error})` : `model busy (HTTP ${r.status})`}, retrying in ${Math.round(r.wait_ms / 1000)} s`),
          onToolCall: (call) => {
            const app = laneApp(call)?.toLowerCase();
            const after = app ? Promise.all([barrier, onApp.get(app)]) : Promise.all(execs);
            const slot = execs.length; // the turn's second call on gets its own cursor
            const p = after.then(() => this.exec(call, signal, slot));
            execs.push(p);
            if (app) onApp.set(app, p);
            else barrier = p;
          },
        });
      } catch (e) { err = e; }
      const results = await Promise.all(execs);
      // One reset per app the turn touched, each in its lane (a runtime without lanes resets once).
      if (results.length) await (this.rt.endTurn ? this.rt.endTurn(results.map((x) => x.app)) : this.rt.run(async () => {}));
      this.stats.turns++;
      this.stats.tool_calls += results.length;
      if (r) this.stats.model_ms += r.ms;
      this.emit({ type: "turn", n: turn, ms: r?.ms ?? null, first_token_ms: r?.firstTokenMs ?? null, tool_calls: results.map((x) => x.call.function.name), interrupted: signal.aborted });
      if (results.length) {
        record(t, r?.text ?? "", results, this.seen, this.id);
        // Show the next request the screen after the action, not the frame taken before it.
        await this.video?.refresh();
      }
      if (err && !signal.aborted) { if (shrinkOn413(err, t, this.rt.log)) continue; throw err; }
      if (signal.aborted) continue;
      budget.settle(results);
      this.verifier.note(results);
      for (const x of results) this.failures = /^(error|failed|cancelled)/.test(x.text) ? this.failures + 1 : 0;
      if (this.failLimit > 0 && results.length && this.failures >= this.failLimit) {
        return this.finish(false, `Stopped: ${this.failures} tool failures in a row (limit ${this.failLimit}).`, "error", `fail-limit ${this.failLimit}`);
      }
      const failedResults = results.filter((x) => /^(error|failed|cancelled)/.test(x.text));
      if (failedResults.length && (this.failLimit <= 0 || this.failures < this.failLimit)) {
        const why = String(failedResults[failedResults.length - 1].text || "").slice(0, 300);
        t.push({ role: "user", content: `The last tool call failed: ${why}. Do not repeat the same call or the same tool on the same app. Think of alternatives: if an app is missing, try an installed equivalent (Excel → WPS表格 or LibreOffice Calc; Word → WPS文字 or LibreOffice Writer); if there is no equivalent, call search_apps and ask the user whether to install a suitable package — only call install_app after the user confirms, then continue the task; otherwise pick a different tool or explain the failure in plain language and propose options.` }, { kind: "nudge", run: this.id });
      }
      if (!results.length && !r.text && !this.nudged) {
        // An empty reply is neither an action nor an answer: ask once more.
        this.nudged = true;
        t.push({ role: "user", content: "You replied with nothing. Call the next tool, or answer if the task is done." }, { kind: "nudge", run: this.id });
        continue;
      }
      const back = !results.length && r.text ? await this.verifier.review(this.tools(), this.judge && !this.stateful ? { brain: this.brain, view: () => this.view(), signal } : null, r.text) : null;
      if (back?.push) { t.push({ role: "user", content: back.push }, { kind: "verify", run: this.id }); this.status("planning", "verifying"); continue; }
      if (back?.end) return this.finish(false, back.end, "error", "not verified");
      if (!results.length) {
        if (this.background && r.text && /后台|background/i.test(r.text) && /前台|foreground|needs-focus|切换/i.test(r.text)) {
          this.emit({ type: "needs-front", reason: r.text.slice(0, 200) });
        }
        return this.finish(!!r.text, r.text || "The model gave no answer.");
      }
    }
  }

  // The budget ran out: one more request, without acting, for a progress report the user can
  // continue from. Returns the result, or null when a steer arrived meanwhile.
  async pause(budget) {
    const why = budget.reason();
    this.status("planning", "wrapping up");
    this.ctl = new AbortController();
    const signal = this.ctl.signal;
    let text = "";
    try {
      const r = await this.brain.turn({
        messages: [...this.view(), wrapUp(why)], tools: this.tools(), toolChoice: "none", signal,
        onText: (delta) => this.emit({ type: "text", delta }), onToolCall: () => {},
      });
      this.stats.turns++;
      this.stats.model_ms += r.ms ?? 0;
      text = (r.text ?? "").trim();
    } catch (e) {
      if (!signal.aborted) this.rt.log?.(`agent: wrap-up failed: ${e.message}`);
    }
    if (this.stopped) return this.finish(false, "Stopped.", "stopped");
    if (this.inbox.length) return null;
    return this.finish(false, text || `Paused: ${why}. Reply "continue" to resume.`, "error", `paused: ${why}`);
  }

  saidMessages() { return this.said.map((content) => ({ role: "user", content })); }

  tools() {
    const all = toolsFor(this.saidMessages(), { canDraw: this.canDraw, drawing: this.drawing, canQuit: !!this.rt.engine?.x?.canQuit, install: this.installConfirmed(), background: this.background });
    return this.shots.tools(this.only ? all.filter((t) => this.only.has(t.function.name)) : all);
  }

  // install_app is offered only when the user asked to install (or agreed to our install question).
  installConfirmed() {
    if (platform.name !== "win32") return false;
    const latest = String(this.said[this.said.length - 1] ?? "").trim();
    if (/安装|装一下|装吧|装上|下载|install/i.test(latest)) return true;
    const log = this.thread?.log ?? [];
    for (let i = log.length - 1; i >= 0; i--) {
      const m = log[i];
      if (m.role === "assistant" && typeof m.content === "string" && m.content.trim()) {
        const asked = /安装|install/i.test(m.content);
        return asked && /^(好|好的|可以|行|嗯|是的|对|确认|同意|没问题|ok|yes|sure)/i.test(latest);
      }
    }
    return false;
  }
  // Run one tool call; never throws (errors go back to the model as the tool result).
  async exec(call, signal, slot = 0) {
    const name = call.function.name;
    if (signal.aborted) return { call, text: "cancelled: the user interrupted before this ran" };
    let args;
    try { args = this.shots.toFrame(name, JSON.parse(call.function.arguments || "{}")); } catch { return { call, text: "error: arguments are not valid JSON" }; }
    const callSig = name + "|" + String(call.function.arguments || "").replace(/\s+/g, " ").trim();
    if (this.failedCalls.has(callSig)) {
      const msg = "error: this exact call already failed earlier and was blocked instead of running again; do not repeat it — choose a different approach or tell the user what failed";
      this.emit({ type: "tool", name, args, state: "started" });
      this.emit({ type: "tool", name, state: "failed", ms: 0, note: msg });
      return { call, text: msg };
    }
    if (this.background && (name === "draw" || name === "activate_app" || name === "open_settings")) {
      const msg = "error: background mode is ON: this action would move the mouse/keyboard or change the foreground window, so it is disabled. Ask the user to switch the HUD to 前台运行 if this action is needed.";
      this.emit({ type: "needs-front", reason: "background blocked tool: " + name, name });
      this.emit({ type: "tool", name, args, state: "started" });
      this.emit({ type: "tool", name, state: "failed", ms: 0, note: msg });
      return { call, text: msg };
    }
    const p = name === "activate_app" && !wantsFront(this.saidMessages())
      ? { error: "the user did not ask to bring an app to the front; operate it in the background" }
      : name === "open_settings" && !wantsSettings(this.saidMessages())
        ? { error: "the user did not ask for settings" }
        : name === "quit_app" && !wantsQuit(this.saidMessages())
          ? { error: "the user did not ask to close or quit an app" }
          : name === "resize_bar" && !wantsResize(this.saidMessages())
            ? { error: "the user did not ask to resize the command bar" }
            : name === "change_settings" && !wantsAppSettings(this.saidMessages())
              ? { error: "the user did not ask to change OpenSkydive's settings" }
              : toPlan(name, args);
    // With live frames the model sees a drag's effect in the next frame; a game board's AX tree
    // would only add a full state dump to the history on every drag (and tell it little).
    if (name === "drag" && this.video && p.plan) p.plan.state = "none";
    if (this.background && p.plan && needsFront(p.plan.app, p.plan.steps ?? [])) {
      const msg = "error: background mode is ON: this action would bring WeChat to the front and move the mouse or keyboard, so it is disabled. Ask the user to switch the HUD to 前台运行 if this action is needed.";
      this.emit({ type: "needs-front", reason: "background blocked WeChat input: " + name, name });
      this.emit({ type: "tool", name, args, state: "started" });
      this.emit({ type: "tool", name, state: "failed", ms: 0, note: msg });
      return { call, text: msg };
    }
    const denied = p.error || !this.gate ? null : await this.gate(name, args, signal);
    if (signal.aborted) return { call, text: "cancelled: the user interrupted before this ran" };
    this.emit({ type: "tool", name, args, state: "started" });
    this.status("acting", name);
    const t0 = Date.now();
    let out;
    try {
      if (p.error) out = { text: `error: ${p.error}` };
      else if (denied) out = { text: `error: ${denied}` };
      else if (p.searchApps) {
        const res = await searchWinget(p.searchApps);
        out = { text: `ok: winget search results for "${p.searchApps}" follow\n${res}` };
      }
      else if (p.installApp) {
        if (!this.installConfirmed()) out = { text: "error: the user has not confirmed installing software yet; ask the user first and wait for their confirmation" };
        else {
          const res = await installWinget(p.installApp);
          out = { text: res.ok ? `ok: installed ${p.installApp} with winget. ${res.detail}` : `failed: winget install ${p.installApp}: ${res.detail}` };
        }
      }
      else if (p.readWechat) {
        const w = this.rt.wechat;
        if (!w) out = { text: "error: WeChat local reader is not available in this service" };
        else if (!w.enabled) out = { text: "error: WeChat local reader is disabled" };
        else {
          const poll = await w.poll();
          if (!poll.ok) out = { text: `error: WeChat local reader failed: ${poll.error}` };
          else {
            const res = p.readWechat.mode === "recent" ? w.reader.readRecent(p.readWechat) : w.reader.drainNew(p.readWechat);
            const head = `ok: ${res.messages.length} WeChat message(s)${res.note ? ` (${res.note})` : ""}${res.remaining ? `, ${res.remaining} more pending` : ""} follow`;
            const lines = res.messages.map(formatWechatMessage);
            out = { text: lines.length ? `${head}\n${lines.join("\n")}` : `${head}\n(no messages)` };
          }
        }
      }
      else if (p.readWechatImage) {
        const w = this.rt.wechat;
        if (!w) out = { text: "error: WeChat local reader is not available in this service" };
        else if (!w.enabled) out = { text: "error: WeChat local reader is disabled" };
        else {
          const r = await w.fetchImage(p.readWechatImage);
          out = r.ok
            ? { text: `ok: saved WeChat image to ${r.path} (${r.width || "?"}x${r.height || "?"} ${r.format}, ${r.kind}, from ${r.message?.conversation} / ${r.message?.author} at ${r.message?.date})` }
            : { text: `error: ${r.code || "WECHAT_IMAGE_FAILED"}: ${r.error || "image fetch failed"}${r.hint ? " — " + r.hint : ""}${r.probe && r.probe.hint ? " — " + r.probe.hint : ""}` };
        }
      }
      else if (p.open) {
        // The front is one for the whole host: bringing an app up waits for any drawing and runs alone.
        const opened = await this.rt.run(() => openApp(p.open, { front: p.front }), { ...KEEP, ...(p.front ? { exclusive: true } : { app: p.open }), label: `OpenSkydive ${name} ${p.open}` });
        // Opened by name after its bundle id was unknown (darwin.js openApp): say which name to use.
        const as = typeof opened === "string" && opened !== p.open ? `${opened} (no installed app has the id ${p.open}; call it "${opened}" from now on)` : p.open;
        const appName = typeof opened === "string" ? opened : p.open;
        const state = await this.rt.engine?.x?.ax?.(appName).catch(() => null);
        out = { ...(state && { app: appName, state }), text: p.front ? `ok: ${as} is now the front app` : `ok: ${as} is running in the background` };
      }
      else if (p.settings) {
        await this.rt.run(() => openSettings(), { ...KEEP, exclusive: true, label: "OpenSkydive open_settings" });
        out = { text: "ok: OpenSkydive Settings is open in front of the user" };
      }
      else if (p.bar) out = { text: await resizeBar(p.bar) };
      else if (p.appSettings) out = { text: await changeSettings(p.appSettings) };
      else if (p.productDocs) out = { text: lookupProductDocs(p.productDocs) };
      else if (p.observe) out = await this.rt.run(() => this.observe(p.observe), { ...KEEP, app: p.observe.app, owner: OWNER, label: `OpenSkydive observe ${p.observe.app}` });
      else out = await this.rt.run(() => this.plan(p.plan, signal, slot), { ...KEEP, ...laneOf("act", p.plan), owner: OWNER, label: `OpenSkydive ${name} ${p.plan.app}` });
    } catch (e) {
      out = { text: `error: ${e.message}` };
    }
    if (this.background && out.text && /needs-focus|background (?:key|mouse|input)|XAML|Chromium/i.test(out.text)) {
      this.emit({ type: "needs-front", reason: out.text.slice(0, 200), name });
    }
    if (out.state) this.latest.set(out.app, out.state);
    const ok = !out.text.startsWith("error") && !out.text.startsWith("failed");
    if (!ok) this.failedCalls.add(callSig);
    if (ok && out.app) this.video?.watch(out.app);
    const tool = p.observe ? "observe" : p.open ? "open_app" : p.plan ? "act" : null;
    if (tool) {
      const app = p.observe?.app ?? p.plan?.app ?? p.open;
      this.appsUsed.add(app);
      this.rt.usage?.action({ tool, app, steps: p.plan?.steps, ok, failed: out.failed, error: ok ? null : out.text, at: t0, ms: Date.now() - t0, client: "agent" });
    }
    this.emit({ type: "tool", name, state: ok ? "done" : "failed", ms: Date.now() - t0, note: out.text.slice(0, 300) });
    return { call, ...out };
  }

  async observe({ app, screenshot }) {
    const { text: state, png } = await observeApp(this.rt.engine.x, { app, screenshot });
    return { app, text: `ok: state of ${app} follows`, state, image: await this.shots.fit(app, png, { keepSize: quotesPixels(state) }) };
  }

  async plan(plan, signal, slot = 0) {
    const res = await this.rt.engine.plan(plan, { signal, onStep: (s) => this.onStep(s, slot) });
    const notes = res.events.map((e) => e.note).join("; ");
    const text = res.ok ? `ok: ${notes} (${res.total_ms} ms)` : `failed: ${res.failed.error}`;
    return { app: plan.app, text, state: res.state, image: await this.shots.fit(plan.app, res.image), failed: res.failed };
  }

  // Step event for the HUD, with the target in global screen points and the planner's agent name.
  // Calls after the first in a turn may run at the same time, so each shows its own cursor.
  async onStep(step, slot = 0) {
    const ev = await resolveStep(this.rt.engine.x, this.latest.get(step.app), step);
    this.emit({ ...ev, agent: slot ? `${this.agent} ${slot + 1}` : this.agent, agent_id: `planner:${this.agent}${slot ? `#${slot + 1}` : ""}` });
  }
}


function formatWechatMessage(m) {
  const who = m.conversationType === "group" ? `${m.conversation} / ${m.author}` : m.author;
  const quote = m.quote ? ` (引用 ${m.quotedAuthor || ""}: ${String(m.quote).replace(/\s+/g, " ").slice(0, 200)})` : "";
  return `[${m.date}] ${who}: ${String(m.text).replace(/\s+/g, " ").slice(0, 1000)}${quote}`;
}
