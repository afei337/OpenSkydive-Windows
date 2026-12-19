// Plan engine: one request runs a whole intent (clicks, typing, vision clicks, waits) on the
// local machine, so an agent spends one model turn per intent instead of one per action.
// Waits poll locally (AX text, frame hash, or the vision model), never through the agent.
// Optional hooks: `signal` (AbortSignal) stops a plan between steps, between chunks of long
// actions (typing, multi-page scrolls, strokes, draw), inside waits and in-flight vision calls;
// `onStep({app, action, point, size, label})` fires just before each action runs, with the
// target in frame pixels when the step has one (the HUD's cursor companion moves there).
import { shiftStep } from "./shift.js";
import { stateFor } from "./state.js";
import { keyboardRefusal, needsFront } from "./keyguard.js";
import { canFront, frontPlan } from "./frontplan.js";
import { fillStep } from "./sheet.js";
import { isSheetStep, sheetStep } from "./sheetwrite.js";
import { isQuitStep, quitStep } from "./quit.js";
import { isJianyingStep, jianyingStep } from "./jianying/step.js";
import { elementTargets, modifiersOf, penLines } from "./stepargs.js";

export { penLines };

const q = (v) => JSON.stringify(v);
// Warm executor kernel overhead is ~3-13 ms/call; 12 code points per chunk keeps overhead
// small while letting a voice or typed correction cut in within ~150-300 ms.
export const DEFAULT_TYPE_CHUNK_SIZE = 12;

function abortError(signal) {
  return signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason ?? "aborted"));
}

function sleep(ms, signal) {
  return new Promise((ok, fail) => {
    if (signal?.aborted) return fail(abortError(signal));
    const t = setTimeout(() => { signal?.removeEventListener("abort", stop); ok(); }, ms);
    const stop = () => { clearTimeout(t); fail(abortError(signal)); };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

function checkAbort(signal) {
  if (signal?.aborted) throw abortError(signal);
}

// Only for model calls (vision). Never race an executor call: it runs inside the Runtime queue,
// and returning early would let the next request or reset() start while the kernel still acts.
function raceAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(abortError(signal));
  }
  return new Promise((ok, fail) => {
    const onAbort = () => { promise.catch(() => {}); fail(abortError(signal)); };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => { signal.removeEventListener("abort", onAbort); ok(v); },
      (e) => { signal.removeEventListener("abort", onAbort); fail(e); },
    );
  });
}

function preview(text) {
  const chars = Array.from(text);
  return q(chars.length <= 40 ? text : `${chars.slice(0, 18).join("")}…${chars.slice(-18).join("")}`);
}

// A step for a result: draw and strokes steps carry hundreds of points, so they are counted instead.
const brief = (step) => ("draw" in step || "strokes" in step ? { ["draw" in step ? "draw" : "strokes"]: `${(step.draw ?? step.strokes)?.length ?? 0} stroke(s)` } : step);

export class Engine {
  constructor(executor, vision, { pollMs = 250, typeChunkSize = DEFAULT_TYPE_CHUNK_SIZE } = {}) {
    this.x = executor;
    this.vision = vision;
    this.pollMs = pollMs;
    this.typeChunkSize = Math.max(1, typeChunkSize);
    // app -> the AX text its last ax wait read. Per app: plans on different apps run at once.
    this.lastDumps = new Map();
  }

  async typeText(app, text, signal) {
    const chars = Array.from(text);
    if (chars.length === 0) return "typed";
    let typed = 0;
    let landed = "";
    for (let i = 0; i < chars.length; i += this.typeChunkSize) {
      if (signal?.aborted) {
        if (typed === 0) checkAbort(signal);
        throw new Error(`interrupted after typing ${typed} of ${chars.length} characters (${preview(landed)})`);
      }
      const chunk = chars.slice(i, i + this.typeChunkSize).join("");
      await this.x.type(app, chunk);
      typed += Math.min(this.typeChunkSize, chars.length - i);
      landed += chunk;
    }
    return "typed";
  }

  async scrollPages(app, target, direction, pages, signal) {
    if (!(pages > 1)) {
      await this.x.scroll(app, target, direction, pages);
      return "scrolled";
    }
    let done = 0;
    while (done < pages) {
      if (signal?.aborted) {
        if (done === 0) checkAbort(signal);
        throw new Error(`interrupted after scrolling ${done} of ${pages} pages ${direction}`);
      }
      const step = Math.min(1, +(pages - done).toFixed(6));
      await this.x.scroll(app, target, direction, step);
      done = +(done + step).toFixed(6);
    }
    return "scrolled";
  }

  async drawStrokes(app, lines, signal) {
    const total = lines.reduce((n, l) => n + l.length - 1, 0);
    let done = 0;
    for (const line of lines) {
      if (signal?.aborted) {
        if (done === 0) checkAbort(signal);
        throw new Error(`interrupted after drawing ${done} of ${total} segment(s)`);
      }
      done += Number(await this.x.strokes(app, [line]));
    }
    return `drew ${done} segment(s)`;
  }

  async act(app, step, located, hooks = {}) {
    const sig = hooks.signal;
    const on = (action, point, size, label) => hooks.onStep?.({ app, action, point, size, label });
    if (isQuitStep(step, this.x)) { checkAbort(sig); return quitStep(this.x, app, on); }
    if ("click" in step) {
      const t = await (hooks.target ?? elementTargets(this.x, app))(step.click);
      await on("click", Array.isArray(t) ? t : null, Array.isArray(t) ? this.x.lastSize?.(app) : null, Array.isArray(t) ? undefined : `element ${t}`);
      checkAbort(sig);
      if (step.hold_ms != null && !(Number.isFinite(step.hold_ms) && step.hold_ms >= 0 && step.hold_ms <= 5000)) throw new Error("hold_ms must be 0-5000");
      const opts = { ...(step.hold_ms != null && { holdMs: step.hold_ms }), ...(modifiersOf(step) && { modifiers: modifiersOf(step) }) };
      const r = await this.x.click(app, t, Object.keys(opts).length ? opts : undefined);
      return typeof r === "string" && r.startsWith("clicked; ") ? r : "clicked";
    }
    if ("type" in step) { await on("type", null, null, step.type); checkAbort(sig); return this.typeText(app, step.type, sig); }
    if ("key" in step) { await on("key", null, null, step.key); checkAbort(sig); await this.x.key(app, step.key); return "pressed"; }
    if ("scroll" in step) {
      const { direction, pages } = step.scroll;
      const target = await (hooks.target ?? elementTargets(this.x, app))(step.scroll.target);
      await on("scroll", Array.isArray(target) ? target : null, null, direction);
      checkAbort(sig);
      return this.scrollPages(app, target, direction, pages, sig);
    }
    if ("drag" in step) {
      const { from, to } = step.drag;
      await on("drag", from, this.x.lastSize?.(app), "drag");
      checkAbort(sig);
      await (modifiersOf(step) ? this.x.drag(app, from, to, { modifiers: modifiersOf(step) }) : this.x.drag(app, from, to));
      return "dragged";
    }
    if ("strokes" in step) {
      const lines = step.strokes.filter((l) => Array.isArray(l) && l.length > 1);
      await on("drag", lines[0]?.[0] ?? null, this.x.lastSize?.(app), `${lines.length} stroke(s)`);
      checkAbort(sig);
      return this.drawStrokes(app, lines, sig);
    }
    if ("draw" in step) {
      const lines = penLines(step.draw);
      await on("draw", lines[0][0], this.x.lastSize?.(app), `${lines.length} stroke(s)`);
      checkAbort(sig);
      if (!this.x.drawFront) throw new Error("drawing is not available in this OpenSkydive service; nothing was drawn");
      const r = await this.x.drawFront(app, lines, sig);
      const n = typeof r === "number" ? r : r.segments;
      return `drew ${n} segment(s) with the real mouse${r.where ? ` (${r.where})` : ""}; ${app} was in front while drawing`;
    }
    if ("shift" in step) { checkAbort(sig); return shiftStep(this.x, app, { ...step.shift, ...(step.modifiers && { modifiers: modifiersOf(step) }) }, { signal: sig, onStep: hooks.onStep, maxWidth: hooks.maxWidth }); }
    if ("locate_click" in step) {
      let r = located;
      if (!r) {
        const frame = await this.x.frame(app);
        checkAbort(sig);
        r = await raceAbort(this.vision.locate(frame, step.locate_click, { signal: sig }), sig).catch((err) => {
          // A network error here is the vision model being unreachable, not the target being absent.
          if (/fetch failed|ECONNREFUSED|ENOTFOUND/.test(err.message)) throw new Error(`locate_click needs the local vision model, which is unreachable (${err.message}): click an AX index or [x, y] pixels of your screenshot instead`);
          throw err;
        });
      }
      if (!r.point) throw new Error(`vision could not place "${step.locate_click}" (${r.raw})`);
      checkAbort(sig);
      await on("click", r.point, r.size, step.locate_click);
      checkAbort(sig);
      await this.x.click(app, r.point);
      return `clicked ${q(r.point)} from vision in ${r.ms} ms${r.aborted ? " (stream stopped early)" : ""}`;
    }
    if ("fill" in step) { checkAbort(sig); return fillStep(app, step.fill, { signal: sig, onStep: on }); }
    if (isJianyingStep(step)) { checkAbort(sig); return jianyingStep(this.x, app, step, { signal: sig, onStep: hooks.onStep, maxWidth: hooks.maxWidth }); }
    if (isSheetStep(step)) { checkAbort(sig); return sheetStep(app, step, { signal: sig, onStep: on, frame: () => this.x.windowFrame?.(app) }); }
    throw new Error(`unknown step ${q(step)}`);
  }

  async until(app, cond, baseline, timeoutMs, signal) {
    const end = Date.now() + timeoutMs;
    let polls = 0;
    let last = "";
    for (;;) {
      checkAbort(signal);
      polls++;
      if ("ax_contains" in cond || "ax_absent" in cond) {
        const s = await this.x.ax(app);
        this.lastDumps.set(app, s);
        if ("ax_contains" in cond ? s.includes(cond.ax_contains) : !s.includes(cond.ax_absent)) return `held after ${polls} poll(s)`;
      } else if (cond.screen_changed) {
        if ((await this.x.hash(app)) !== baseline) return `screen changed after ${polls} poll(s)`;
      } else if ("vision" in cond) {
        const frame = await this.x.frame(app);
        checkAbort(signal);
        const r = await raceAbort(this.vision.check(frame, cond.vision, { signal }), signal);
        last = r.raw;
        if (r.yes) return `vision yes after ${polls} poll(s)`;
      } else {
        throw new Error(`unknown condition ${q(cond)}`);
      }
      if (Date.now() >= end) throw new Error(`condition ${q(cond)} not met in ${timeoutMs} ms (${polls} polls)${last ? `; vision said: ${last}` : ""}`);
      await sleep(this.pollMs, signal);
    }
  }

  // With static_layout, consecutive locate_click steps are grounded on one frame: in one model
  // call when the vision provider supports it, otherwise in parallel.
  async prelocate(app, steps, i, signal) {
    let j = i;
    while (j < steps.length && "locate_click" in steps[j]) j++;
    if (j - i < 2) return [];
    const frame = await this.x.frame(app);
    checkAbort(signal);
    return raceAbort(this.vision.locateMany(frame, steps.slice(i, j).map((s) => s.locate_click)), signal);
  }

  // state: "full" (default, the AX tree after the plan), "none", or "a|b" (only the tree lines that
  // contain one of the substrings). max_width caps the screenshot's width. timing splits total_ms.
  async plan(args, hooks = {}) {
    const { app, steps = [], until, timeout_ms = 8000, screenshot = false, static_layout = false, state: stateMode, max_width } = args;
    const t0 = Date.now();
    this.lastDumps.delete(app);
    const all = [...steps, ...(until ? [{ wait: until }] : [])];
    const needHash = all.some((s) => s.wait?.screen_changed);
    const events = [];
    let baseline = null;
    let failed = null;
    let pre = [];
    const target = elementTargets(this.x, app); // string click and scroll targets, read once per plan
    // WeChat takes input only in the foreground (frontplan.js); other steps refuse the plan before any runs.
    const refused = keyboardRefusal(app, all, { front: this.front || canFront(this.x), window: args.window });
    if (!refused && !this.front && canFront(this.x) && needsFront(app, all)) return frontPlan(this, args, hooks);
    if (refused) {
      failed = { ...refused, step: brief(all[refused.i]), aborted: false };
      events.push({ i: refused.i, step: q(all[refused.i]).slice(0, 120), ms: 0, note: `REFUSED: ${refused.error}` });
    }
    for (const [i, step] of (refused ? [] : all.entries())) {
      const s0 = Date.now();
      try {
        checkAbort(hooks.signal);
        let note;
        if (step.wait) {
          note = await this.until(app, step.wait, baseline, step.timeout_ms ?? timeout_ms, hooks.signal);
        } else {
          if (needHash) baseline = await this.x.hash(app);
          if (static_layout && "locate_click" in step && pre.length === 0) pre = await this.prelocate(app, all, i, hooks.signal);
          note = await this.act(app, step, "locate_click" in step ? pre.shift() : undefined, { ...hooks, maxWidth: max_width, target });
        }
        events.push({ i, step: q(step).slice(0, 120), ms: Date.now() - s0, note });
      } catch (e) {
        // The error comes first and a drawing step is summarised: its points would bury the reason.
        failed = { i, error: e.message, step: brief(step), aborted: !!hooks.signal?.aborted };
        events.push({ i, step: q(step).slice(0, 120), ms: Date.now() - s0, note: `FAILED: ${e.message}` });
        break;
      }
    }
    const aborted = !!hooks.signal?.aborted;
    const t1 = Date.now();
    // An AX wait that just held already read the tree: its dump is the state after the plan.
    const last = all.at(-1);
    const fresh = !failed && last?.wait && ("ax_contains" in last.wait || "ax_absent" in last.wait) ? (this.lastDumps.get(app) ?? null) : null;
    // A quit app has no state to read, and reading it would start it again.
    const gone = !failed && all.some((s) => isQuitStep(s, this.x)) && this.x.quits?.since(app) != null;
    this.lastDumps.delete(app);
    const state = aborted ? "" : gone ? `${app} is no longer running` : await stateFor(this.x, app, stateMode, fresh);
    const t2 = Date.now();
    const image = !aborted && !gone && (screenshot || failed) ? await this.x.frame(app, max_width ? { maxWidth: max_width } : undefined).catch(() => null) : null;
    const timing = { steps_ms: t1 - t0, state_ms: t2 - t1, image_ms: Date.now() - t2 };
    return { ok: !failed, failed, total_ms: Date.now() - t0, timing, events, state, image };
  }
}
