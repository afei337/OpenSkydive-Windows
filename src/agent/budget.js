// Turn budget for one agent run. A long task keeps going while it makes progress; the run pauses
// early when it stalls, or at its hard cap of model turns. Stalling is either STALL_TURNS turns in
// a row whose calls all failed, or a loop: the last turns repeat a cycle of up to MAX_CYCLE turns
// (same calls, same resulting app state) REPEATS times, and at least MIN_LOOP turns. The app state
// is part of a turn's signature, so repeating a call that changes the app (scrolling a long list,
// pressing Next) is progress, not a loop. A steer is new work from the user: a fresh budget.
export const STALL_TURNS = 5;
const MAX_CYCLE = 12;
const REPEATS = 3;
const MIN_LOOP = 6;
const KEEP = MAX_CYCLE * REPEATS;

// A short digest of an app state, to compare turns without keeping the text.
function digest(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}:${h >>> 0}`;
}

// The cycle length the newest signatures repeat, or 0.
function cycle(sigs) {
  for (let p = 1; p <= MAX_CYCLE; p++) {
    const n = Math.max(p * REPEATS, MIN_LOOP);
    if (sigs.length < n) break;
    const tail = sigs.slice(-n);
    if (tail.every((x, i) => i < p || x === tail[i - p])) return p;
  }
  return 0;
}

export class Budget {
  constructor(max) {
    this.max = max;
    this.reset();
  }

  reset() {
    this.used = 0;
    this.stalls = 0;
    this.sigs = [];
    this.loop = 0;
  }

  // Count one turn before it runs; false when the cap is already spent.
  take() {
    if (this.used >= this.max) return false;
    this.used++;
    return true;
  }

  // Record a finished turn's tool results ({call, text, state?}). An answer-only turn is not
  // counted here.
  settle(results) {
    if (!results.length) return;
    const failed = results.every((r) => /^(error|failed|cancelled)/.test(r.text));
    this.stalls = failed ? this.stalls + 1 : 0;
    const sig = results.map((r) => `${r.call.function.name} ${r.call.function.arguments ?? ""} ${r.state ? digest(r.state) : ""}`).join("\n");
    this.sigs.push(sig);
    if (this.sigs.length > KEEP) this.sigs.shift();
    this.loop = cycle(this.sigs);
  }

  stalled() { return this.stalls >= STALL_TURNS || this.loop > 0; }

  // Why the run is pausing, for the wrap-up request and the fallback answer.
  reason() {
    if (this.loop) return `it is going in circles, repeating the same ${this.loop === 1 ? "step" : `${this.loop} steps`} without changing the app`;
    if (this.stalls >= STALL_TURNS) return `every call failed in the last ${this.stalls} turns`;
    return `it used its budget of ${this.max} model turns`;
  }
}

// Asked once when the budget runs out, so the run ends with a report instead of a bare error and
// a follow-up ("continue") can pick the task up on the same thread.
export const wrapUp = (why) => ({
  role: "user",
  content: `Pause here: ${why}. Do not call any tool. In the user's language and in a few sentences, ` +
    `say what you have done so far, what is left, and what blocked you if anything did. ` +
    `The user can reply "continue" to resume.`,
});
