// Is a voice take meant for the agent? The HUD's voice mode stays on until the user stops it, so the
// microphone also hears talk with other people, thinking aloud and filler words. Each take is checked
// here before it becomes a run or a steer. Pure interjections are dropped without a model call; the
// rest goes to a small model call that sees the task in progress and the agent's last reply, so a
// short answer to the agent ("按等号", "yes, send it") still counts. Any failure (no model, a
// timeout, an unreadable answer) counts the take as an instruction: losing a command is worse than
// running one the user can stop.
// With `rewrite`, the same call also returns the take cleaned up for the agent ("text"): recognition
// errors fixed against the user's vocabulary, punctuation added, fillers and false starts dropped. One
// call does both, so on-device speech recognition plus this rewrite costs no extra round trip.
// A pause can cut one spoken instruction in two; judged alone, the first part may look like thinking
// aloud and be left out. A left-out take is held for a moment (HeldTake) and shown with the next one
// ("before"): when the model says the new take continues it ("joins"), the two are sent as one.

export const INTENT_PROMPT = `You sit between an always-on microphone and an agent that operates the user's Mac.
Decide whether the user's latest utterance is meant for the agent.

It is meant for the agent (instruction: true) when it asks the agent to do, change, stop or answer something:
a task, a correction, a follow-up, a reply to a question the agent asked, or a question to the agent.
Short replies count when they answer the agent's last message (e.g. "按等号", "好的，发吧", "yes", "the second one").
A request to operate the Mac or an app (open, click, type, calculate, search, write, send, close...) is always meant
for the agent, whatever the earlier conversation was about.

It is not meant for the agent (instruction: false) when it is talk with another person, a phone call, thinking
aloud, a song or video playing, filler words, or words that make no sense as a request.
When unsure, answer true: a missed request is worse than one the user can stop.`;

const VERDICT_FORMAT = `

Answer with exactly one JSON object and nothing else: {"instruction": true or false, "reason": "<a few words>"}`;

export const REWRITE_PROMPT = `

Also rewrite the utterance into the clean text the agent should receive, in "text". It came from on-device
speech recognition, so it may contain misheard words: fix words that sound like a term in the user's
vocabulary (use the vocabulary's exact spelling) and homophones that do not fit the request (检查日子 → 检查日志,
"open sky dive" → OpenSkydive when it is in the vocabulary), add punctuation, drop filler words, and when the user
corrects themselves keep only the corrected version. Keep the user's language, meaning and wording otherwise:
never add details, answer the request or translate it. When nothing needs fixing, return it unchanged.

Answer with exactly one JSON object and nothing else, keys in this order:
{"instruction": true or false, "reason": "<a few words>", "text": "<the rewritten utterance>"}`;

export const JOIN_PROMPT = `

The user said this a moment before, and it was judged not meant for the agent on its own. Speech is cut at
pauses, so the latest utterance may continue it. If it does, judge the two together and add "joins": true
(with a "text", rewrite the whole joined sentence); otherwise add "joins": false.`;

const FILLER = /^(?:[嗯唔啊呃额哦噢喔哈呵诶欸哎唉嘿哼]|um+|uh+|hm+|mm+|ah+|oh+|er+|erm|huh|hmm+)$/i;
const TIMEOUT_MS = 8000;

/** Strips punctuation and spaces; what is left of a filler-only take is a run of interjections. */
export function isFiller(text) {
  const words = String(text).toLowerCase().split(/[\s\p{P}\p{S}]+/u).filter(Boolean);
  if (!words.length) return true;
  return words.every((w) => FILLER.test(w) || [...w].every((c) => FILLER.test(c)));
}

/** Joins two takes: a space between Latin ones, a comma between Chinese ones that have no punctuation. */
export function joinTakes(a, b) {
  const x = String(a).trim(), y = String(b).trim();
  if (!x || !y) return x + y;
  const end = x.at(-1);
  if (/[\p{P}]/u.test(end)) return /[\x00-\x7f]/.test(end) ? `${x} ${y}` : x + y;
  const latin = (c) => /[A-Za-z0-9]/.test(c);
  return latin(end) && latin(y[0]) ? `${x} ${y}` : `${x}，${y}`;
}

/** The last take left out, given to the next take once if that comes within `windowMs`. */
export class HeldTake {
  constructor(windowMs = 8000) { this.windowMs = windowMs; this.held = null; }
  hold(text, now = Date.now()) { this.held = { text: String(text).trim().slice(-300), at: now }; }
  take(now = Date.now()) {
    const h = this.held;
    this.held = null;
    return h && now - h.at <= this.windowMs ? h.text : null;
  }
}

/** Reads {"instruction": bool, "text"?: string} out of a model reply; null when the reply does not say. */
export function parseVerdict(reply) {
  const raw = String(reply);
  const block = raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
  try {
    const o = JSON.parse(block);
    if (typeof o?.instruction === "boolean") {
      const out = { instruction: o.instruction, reason: typeof o.reason === "string" ? o.reason : "" };
      if (typeof o.text === "string") out.text = o.text;
      if (typeof o.joins === "boolean") out.joins = o.joins;
      return out;
    }
  } catch { /* a truncated or chatty reply: fall back to the patterns below */ }
  const m = /"instruction"\s*:\s*(true|false)/i.exec(String(reply));
  if (!m) return null;
  const reason = /"reason"\s*:\s*"([^"]*)"/.exec(String(reply))?.[1] ?? "";
  return { instruction: m[1].toLowerCase() === "true", reason };
}

/**
 * `brain`: a ChatBrain (or a fake with the same turn()), or null when none can classify.
 * `context`: { running?: the instruction in progress, lastAnswer?: the agent's last reply,
 *   before?: a take left out a moment ago, which the new take may continue }.
 * `options`: { rewrite?: also return the cleaned-up take as `text`, vocabulary?: terms to spell right }.
 * Resolves { instruction, reason, by: "filler" | "model" | "fallback", text?, joined? }: text with rewrite,
 * and with joined (the take continues `before`) the whole joined instruction.
 */
export async function classifyIntent(brain, text, context = {}, options = {}) {
  const verdict = await classify(brain, text, context, options);
  const { text: rewritten, joins, ...rest } = verdict;
  if (joins && rest.instruction && context.before) {
    const whole = joinTakes(context.before, text);
    return { ...rest, joined: true, text: options.rewrite ? acceptRewrite(whole, rewritten) : whole };
  }
  return options.rewrite ? { ...rest, text: acceptRewrite(text, rewritten) } : rest;
}

/** The rewrite when it is plausible, else the take as heard: a rewrite never loses or invents a command. */
export function acceptRewrite(heard, rewritten) {
  const original = String(heard ?? "").trim();
  const t = typeof rewritten === "string" ? rewritten.trim() : "";
  if (!t || t.length > original.length * 2 + 20) return original;
  return t;
}

async function classify(brain, text, context, options) {
  if (typeof text !== "string" || !text.trim()) return { instruction: false, reason: "empty", by: "filler" };
  if (isFiller(text)) return { instruction: false, reason: "filler words", by: "filler" };
  if (!brain) return { instruction: true, reason: "no model to check with", by: "fallback" };
  const lines = [];
  if (context.running) lines.push(`Task in progress: ${String(context.running).slice(0, 300)}`);
  if (context.lastAnswer) lines.push(`The agent's last message to the user: ${String(context.lastAnswer).slice(0, 400)}`);
  const vocabulary = (options.vocabulary ?? []).filter((w) => typeof w === "string" && w.trim()).slice(0, 100);
  if (options.rewrite && vocabulary.length) lines.push(`The user's vocabulary: ${vocabulary.join(", ")}`);
  if (context.before) lines.push(`Said a moment before (left out on its own): ${String(context.before).slice(0, 300)}`);
  lines.push(`The user's latest utterance: ${text.trim().slice(0, 600)}`);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const out = await brain.turn({
      messages: [{ role: "system", content: INTENT_PROMPT + (context.before ? JOIN_PROMPT : "") + (options.rewrite ? REWRITE_PROMPT : VERDICT_FORMAT) },
        { role: "user", content: lines.join("\n") }],
      signal,
    });
    const verdict = parseVerdict(out.text);
    if (!verdict) return { instruction: true, reason: "unreadable verdict", by: "fallback" };
    return { ...verdict, by: "model" };
  } catch (e) {
    return { instruction: true, reason: `check failed: ${String(e?.message ?? e).slice(0, 80)}`, by: "fallback" };
  }
}
