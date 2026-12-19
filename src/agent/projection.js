// The request view of a thread's message log. The log itself is append-only; what the planner
// sees is a projection of it:
//   - the observed prefix (log[0, observedUntil)) is gone, replaced by observations in the
//     system prompt (see observer.js);
//   - inside the rest, old screenshots and superseded app states become short placeholders.
// Pruning runs in batches, from a high-water mark down to a low-water mark, and the set of
// pruned messages only grows, so the prompt prefix stays byte-identical between turns and a
// local model's KV cache keeps working.

export const SCREENSHOT_DROPPED = "[screenshot dropped]";
export const STATE_SUPERSEDED = "[app state superseded]";
const IMAGE_TOKENS = 1000;
const KEEP_SCREENSHOTS = 2;

// Memory thresholds, in tokens, derived from the planner's context window.
export function limitsFor(context) {
  return {
    context,
    observe: Math.round(context * 0.5), // unobserved history that triggers the observer after a run
    reflect: Math.round(context * 0.25), // observations that trigger the reflector
    pruneHigh: Math.round(context * 0.5), // mid-run: a request above this is pruned...
    pruneLow: Math.round(context * 0.3), // ...down to this
    keepTail: Math.round(context * 0.15), // raw history the observer leaves in place
  };
}

// Metadata (kind, app, time) rides on each logged message as a non-enumerable property, so it
// never reaches a request body.
export const meta = (m) => m.meta ?? {};
export function tag(m, v) {
  Object.defineProperty(m, "meta", { value: v, enumerable: false, configurable: true });
  return m;
}

// Rough token estimate: 3.5 characters per token, about 1000 tokens per image.
export function tokens(m) {
  if (typeof m === "string") return Math.ceil(m.length / 3.5);
  let n = 4;
  if (typeof m.content === "string") n += tokens(m.content);
  else for (const c of m.content ?? []) n += c.type === "text" ? tokens(c.text) : IMAGE_TOKENS;
  for (const c of m.tool_calls ?? []) n += 4 + tokens(c.function.name + c.function.arguments);
  return n;
}

// Message i as the planner sees it.
export function view(m, i, pruned) {
  if (!pruned.has(i)) return m;
  const k = meta(m);
  if (k.kind === "screenshot") return { role: "user", content: SCREENSHOT_DROPPED };
  if (k.kind === "state") return { role: "tool", tool_call_id: m.tool_call_id, content: `${k.head}\n\n${STATE_SUPERSEDED}` };
  return m;
}

export function project({ system, log, from, pruned }) {
  return [{ role: "system", content: system }, ...log.slice(from).map((m, k) => view(m, from + k, pruned))];
}

export function projectedTokens({ log, from, pruned }, base = 0) {
  let total = base;
  for (let i = from; i < log.length; i++) total += tokens(view(log[i], i, pruned));
  return total;
}

// When the request passes `high`, prune the oldest screenshots and superseded app states until it
// is under `low`. The last two screenshots and the newest state of each app are never pruned.
// Whole messages are never removed, so a tool call always keeps its result.
export function prune(t, { high, low, base = 0 }) {
  const { log, from, pruned } = t;
  let total = projectedTokens(t, base);
  if (total <= high) return 0;
  const keep = new Set();
  const apps = new Set();
  let shots = 0;
  for (let i = log.length - 1; i >= from; i--) {
    const k = meta(log[i]);
    if (k.kind === "screenshot" && shots < KEEP_SCREENSHOTS) { keep.add(i); shots++; }
    if (k.kind === "state" && !apps.has(k.app)) { keep.add(i); apps.add(k.app); }
  }
  let n = 0;
  for (let i = from; i < log.length && total > low; i++) {
    const k = meta(log[i]);
    if (pruned.has(i) || keep.has(i) || (k.kind !== "screenshot" && k.kind !== "state")) continue;
    const before = tokens(log[i]);
    pruned.add(i);
    total -= before - tokens(view(log[i], i, pruned));
    n++;
  }
  return n;
}

// The log may be cut before a user message of the user's own (an instruction or steer), never
// between a tool call, its results and their screenshot. The cut leaves at most `keepTail`
// tokens of raw history after it; the end of the log is always a valid cut.
const cuttable = (m) => m.role === "user" && meta(m).kind !== "screenshot" && typeof m.content === "string";
export function cutPoint({ log, from, pruned }, keepTail) {
  let tail = 0;
  let cut = log.length;
  for (let i = log.length - 1; i > from; i--) {
    tail += tokens(view(log[i], i, pruned));
    if (tail > keepTail) break;
    if (cuttable(log[i])) cut = i;
  }
  return cut;
}

// Free what can never be sent again: images and app states that are pruned or observed. The
// placeholders are the same as the projection's, so requests do not change.
export function compact({ log, from, pruned }) {
  log.forEach((m, i) => {
    if (i >= from && !pruned.has(i)) return;
    const k = meta(m);
    if (k.kind === "screenshot" && typeof m.content !== "string") m.content = SCREENSHOT_DROPPED;
    if (k.kind === "state" && k.head !== undefined) m.content = `${k.head}\n\n${STATE_SUPERSEDED}`;
  });
}

// A request the server refused as too large (HTTP 413) is sent again with fewer screenshots: the
// newest one only, then none. False when it is not a 413 or nothing is left to drop.
export function shrinkOn413(err, t, log) {
  if (!/HTTP 413\b/.test(err?.message ?? "")) return false;
  for (const keep of [1, 0]) {
    const n = dropScreenshots(t, keep);
    if (n) { log?.(`agent: request too large (HTTP 413), dropped ${n} screenshot(s)`); return true; }
  }
  return false;
}

// Prune every screenshot but the newest `keep`, whatever the token estimate says. Returns how many.
export function dropScreenshots({ log, from, pruned }, keep = 1) {
  let left = keep;
  let n = 0;
  for (let i = log.length - 1; i >= from; i--) {
    if (meta(log[i]).kind !== "screenshot" || pruned.has(i)) continue;
    if (left > 0) { left--; continue; }
    pruned.add(i);
    n++;
  }
  return n;
}
