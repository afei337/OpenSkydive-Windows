// Observational memory for a thread. After a run ends, if the thread's unobserved history is
// large, an observer call (in the background, never blocking a new instruction) turns its oldest
// part into dated, prioritised observations; when the observations themselves grow large, a
// reflector call condenses them. The result waits in thread.pending and is applied at the start
// of the next run (Thread.activate), only if the log is still the one it describes. If a call
// fails or returns nothing usable, raw history stays.
import { tokens, cutPoint, meta } from "./projection.js";
import { osWords } from "./tools.js";

/** The observer's prompt for this system (os: "darwin" or "win32"). */
export const observerPrompt = (os) => `You keep the working memory of an agent that operates ${osWords(os).os} apps for one user.
You read a transcript of the agent's latest work and write observations: short facts the agent will need
later, after the transcript is gone.

Write one line per fact, oldest first, in exactly this form:
* <priority> (HH:MM) <fact>
Under a line, a sequence of actions worth repeating may follow as indented lines: "   -> <action and outcome>".
Priorities: 🔴 the user's goals, requests, corrections and preferences; 🟡 progress, values read, how an app
behaves; 🟢 minor detail; ✅ a task finished, with its result.

Rules:
- Every "User:" line of the transcript gets its own 🔴 line that quotes it word for word, in the user's own
  language and script (never translate it), e.g. * 🔴 (09:12) User: "把结果填到 TextEdit 新文档里".
- Record outcomes and every value read from the screen exactly as shown.
- Record what worked and what failed in each app (keys, approach), so the agent does not repeat a mistake.
- Never record element numbers or indices (they change between reads) and never copy accessibility trees.
- Do not repeat facts that are already in the existing observations.
- Use the times shown in the transcript.

After the lines, write what the user wants now:
<current-task>
Primary: <the task in progress, or "none: the last task is finished">
Secondary: <other open requests, or "none">
</current-task>
Write nothing else.`;

/** The reflector's prompt for this system (os: "darwin" or "win32"). */
export const reflectorPrompt = (os) => `You condense the working memory of an agent that operates ${osWords(os).os} apps for one user.
Rewrite the observations you are given to about half their length:
- keep the format: the "Date:" headers exactly as given (never invent or change one), lines "* <priority> (HH:MM) <fact>", indented "   -> " action lines;
- keep every 🔴 line (the user's goals, corrections and preferences) word for word;
- keep ✅ results and values read; merge repeated facts; drop 🟢 details and anything a later line made obsolete;
- never add facts, element numbers or screen contents.
Write only the rewritten observations.`;
export const OBSERVER_PROMPT = observerPrompt();
export const REFLECTOR_PROMPT = reflectorPrompt();

const pad = (n) => String(n).padStart(2, "0");
const hhmm = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const day = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const RESULT_CHARS = 300;
const CHANGED_LINES = 3;

function args(call) {
  try {
    const a = JSON.parse(call.function.arguments || "{}");
    if (a.element !== undefined) a.element = "(an element)"; // indices renumber; never keep them
    return JSON.stringify(a);
  } catch { return ""; }
}

// log[from, cut) as plain text: no images, no accessibility trees, no element indices.
export function transcript(log, from, cut) {
  const out = [];
  for (let i = from; i < cut; i++) {
    const m = log[i];
    const k = meta(m);
    const t = k.at ? `(${hhmm(k.at)}) ` : "";
    if (k.kind === "screenshot") continue;
    if (m.role === "user") out.push(`${t}User: ${m.content}`);
    else if (m.role === "assistant") {
      if (m.content) out.push(`${t}Agent: ${m.content}`);
      for (const c of m.tool_calls ?? []) out.push(`   -> ${c.function.name} ${args(c)}`);
    } else if (m.role === "tool") {
      // The result's first line, and at most a few changed lines (values read), never the tree.
      const [first, ...rest] = (k.head ?? String(m.content).split("\n\nApp state now:")[0]).split("\n");
      const changed = rest.filter((l) => l.startsWith("  ")).slice(0, CHANGED_LINES).map((l) => l.trim().slice(0, 120));
      const note = changed.length ? ` (on screen now: ${changed.join("; ")})` : rest.some((l) => l.startsWith("No visible change")) ? " (no visible change)" : "";
      out.push(`      result: ${first.slice(0, RESULT_CHARS)}${note}`);
    }
  }
  return out.join("\n");
}

export function parseObservations(text) {
  const currentTask = /<current-task>([\s\S]*?)<\/current-task>/.exec(text)?.[1]?.trim() ?? "";
  const lines = text.replace(/<current-task>[\s\S]*$/, "").split("\n").map((l) => l.trimEnd())
    .filter((l) => /^\s*(\*|->)/.test(l))
    .map((l) => l.replace(/\b(element|index)\s*#?\d+/gi, "$1"));
  return lines.length ? { lines, currentTask } : null;
}

// Append new lines under today's "Date:" header.
export function merge(observations, lines, at) {
  const header = `Date: ${day(at)}`;
  const last = observations.split("\n").filter((l) => l.startsWith("Date: ")).at(-1);
  return [observations, last === header ? null : header, ...lines].filter(Boolean).join("\n");
}

const ask = async (brain, system, user) => (await brain.turn({ messages: [{ role: "system", content: system }, { role: "user", content: user }] }))?.text ?? "";

export async function observe(brain, observations, text) {
  return parseObservations(await ask(brain, OBSERVER_PROMPT, `Existing observations:\n${observations || "(none)"}\n\nNew transcript:\n${text}`));
}

// Condensed observations, or null when the answer is unusable (empty, or not shorter).
export async function reflect(brain, observations) {
  const out = (await ask(brain, REFLECTOR_PROMPT, observations)).trim();
  return /^\s*\*/m.test(out) && out.length < observations.length ? out : null;
}

// Start an observation of the thread in the background when its unobserved history passes the
// threshold. Returns the promise (for tests), or null when there is nothing to do.
export function scheduleObservation(thread, brain, limits, log = () => {}) {
  if (!brain || thread.observing || thread.unobservedTokens() < limits.observe) return null;
  const from = thread.observedUntil;
  const base = thread.observations;
  const cut = cutPoint(thread, limits.keepTail);
  if (cut <= from) return null;
  const text = transcript(thread.log, from, cut);
  const at = meta(thread.log[from]).at ?? Date.now();
  thread.observing = (async () => {
    try {
      const got = await observe(brain, base, text);
      if (!got) return log("agent: observer returned no observations; raw history kept");
      let observations = merge(base, got.lines, at);
      if (tokens(observations) > limits.reflect) observations = (await reflect(brain, observations).catch(() => null)) ?? observations;
      thread.pending = { from, cut, base, observations, currentTask: got.currentTask };
    } catch (e) {
      log(`agent: observer failed, raw history kept: ${e.message}`);
    } finally {
      thread.observing = null;
    }
  })();
  return thread.observing;
}
