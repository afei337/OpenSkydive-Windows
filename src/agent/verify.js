// The check before "done": a planner may not end a run on an answer while an app it changed has
// not been looked at again since. The tool result of an action carries the app state, but a model
// that expects success reads it as success (a click above the Dark thumbnail answered "Dark Mode
// has been turned on" while the result said nothing changed). So when the model answers while an
// app it acted on is unobserved, the run asks it once more to observe that app with a screenshot
// and compare it with every part of the request, and to answer only from what it sees.
// observe and wait_for on an app count as looking at it; the gate asks at most MAX_ASKS times a run.
// Looking is not enough with a model that expects success: after the look, Mars-1.8 Ember still
// wrote "I have written the email" over an empty inbox. So once every changed app has been seen,
// an answer gets a verdict (judge): one more request, without tools, that compares the request
// with the newest app states and screenshots and replies DONE or NOT DONE: <what is missing>.
// NOT DONE sends the run back to work (at most MAX_VERDICTS times); still NOT DONE, the run ends
// as not done with that reason instead of the model's claim.

const CHANGES = new Set(["click", "type_text", "press_key", "scroll", "draw"]);
const CHECKS = new Set(["observe", "wait_for"]);
export const MAX_ASKS = 2;
export const MAX_VERDICTS = 2;
export const JUDGE = "Review the result as a strict checker. Compare the user's request with the newest app states and screenshots above, " +
  "not with what the assistant said or meant to do. Reply with one line only: DONE if they show every part of the request, " +
  "or NOT DONE: <the part that is missing or wrong>.";

// An answer that says the task is blocked. A planner reads the recent tasks in its prompt and
// repeated one's "The Mac's screen is locked" without a single look, long after the unlock.
const BLOCKED = /\b(locked|unlock|permission|not (open|running|available|found|visible)|cannot|can't|unable)\b/i;
export const LOOK_FIRST = "You have not looked at any app in this run, so you cannot know that. What stopped an earlier task may be gone: " +
  "observe the app the request is about (screenshot true), then continue the task or say what you saw.";

const ok = (text) => !/^(error|failed|cancelled)/.test(text ?? "");
const appOf = (call) => { try { return JSON.parse(call.function.arguments || "{}").app ?? null; } catch { return null; } };

export class Verifier {
  constructor({ enabled = true, onEvent = null } = {}) {
    this.enabled = enabled;
    this.onEvent = onEvent;
    this.unchecked = new Map(); // lowercased app -> the name the model used
    this.asks = 0;
    this.changed = false; // anything changed since the last verdict
    this.verdicts = 0;
    this.looked = false; // an app was observed in this run
    this.blockAsked = false;
  }

  // After an answer: {push: message} to send the run back, {end: text} to end it as not done, or
  // null to let the answer stand. judge: {brain, view(), signal} for a verdict, or null.
  async review(tools, judge, answer = "") {
    if (this.enabled && !this.looked && !this.blockAsked && BLOCKED.test(answer) && tools.some((t) => t.function?.name === "observe")) {
      this.blockAsked = true;
      this.emit({ state: "asking", message: LOOK_FIRST });
      return { push: LOOK_FIRST };
    }
    const ask = this.ask(tools);
    if (ask) { this.emit({ state: "asking", message: ask }); return { push: ask }; }
    if (!this.enabled || !judge?.brain || !this.changed || this.verdicts >= MAX_VERDICTS) return null;
    this.verdicts++;
    this.changed = false;
    this.emit({ state: "checking" });
    const r = await judge.brain.turn({ messages: [...judge.view(), { role: "user", content: JUDGE }], tools, toolChoice: "none", signal: judge.signal, onToolCall() {} })
      .catch((e) => { if (judge.signal?.aborted) throw e; return null; });
    const verdict = (r?.text ?? "").trim();
    if (!r || !/^NOT DONE\b/i.test(verdict)) { this.emit({ state: "passed" }); return null; } // DONE, or no verdict to be had: the answer stands
    const why = verdict.replace(/^NOT DONE\s*:?\s*/i, "").split("\n")[0].trim() || "the screen does not show the result";
    if (this.verdicts >= MAX_VERDICTS) { this.emit({ state: "failed", reason: why }); return { end: `Not done: ${why}` }; }
    this.emit({ state: "not_done", reason: why });
    return { push: `A check of the screen says the task is not done: ${why}. Continue until the apps show every part of the request, then observe them again before you answer.` };
  }

  emit(e) { try { this.onEvent?.(e); } catch { /* never fail a run for a UI event */ } }

  // One turn's results ({call, text}), in the order they ran.
  note(results) {
    for (const r of results) {
      const name = r.call.function.name;
      const app = appOf(r.call);
      if (!app) continue;
      if (CHANGES.has(name)) { this.unchecked.set(app.toLowerCase(), app); this.changed = true; }
      else if (CHECKS.has(name) && ok(r.text)) { this.unchecked.delete(app.toLowerCase()); this.looked = true; }
    }
  }

  // The message that sends the model back to check, or null when its answer may stand.
  // tools: the tools of this run; without observe there is nothing to check with.
  ask(tools = []) {
    if (!this.enabled || !this.unchecked.size || this.asks >= MAX_ASKS) return null;
    if (!tools.some((t) => t.function?.name === "observe")) return null;
    this.asks++;
    const apps = [...this.unchecked.values()].map((a) => `"${a}"`).join(", ");
    return `Before you answer, check the result yourself: you changed ${apps} and have not looked at it since. ` +
      `Call observe with screenshot true on ${this.unchecked.size > 1 ? "each of them" : "it"} (and on any other app the request names), ` +
      `then compare what you see with every part of the user's request. Say the task is done only if that observation shows it; ` +
      `if it does not, keep working, or say plainly what is not done.`;
  }
}
