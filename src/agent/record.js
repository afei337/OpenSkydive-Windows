// How one model turn enters the thread log: the assistant's tool calls, one result per call
// (the app state rides on the last result only), and the screenshots as one user message.
// Each message is tagged so the projection can prune it later without parsing its text.
import { imageSize } from "../vision/grounding.js";

export const STATE_CHARS = 12000;

// Lines of the AX state without element indices, so a renumbered tree does not count as change.
const lines = (s) => s.split("\n").map((l) => l.replace(/^\s*\d+ /, "").trim()).filter(Boolean);

// What changed since the model last saw this app: small models act on a short list of changed
// lines far more reliably than on two full trees.
function changes(before, after) {
  if (!before) return "";
  const old = new Set(lines(before));
  const fresh = lines(after).filter((l) => !old.has(l));
  return fresh.length ? `\nChanged on screen since you last looked:\n${fresh.slice(0, 15).map((l) => `  ${l}`).join("\n")}` : "\nNo visible change since you last looked.";
}

export function record(thread, text, results, seen, run) {
  thread.push({ role: "assistant", content: text, tool_calls: results.map((x) => x.call) }, { kind: "calls", run });
  const last = results.length - 1;
  results.forEach((x, k) => {
    if (k === last && x.state) {
      const head = x.text + changes(seen.get(x.app), x.state);
      seen.set(x.app, x.state);
      const body = x.state.length > STATE_CHARS ? `${x.state.slice(0, STATE_CHARS)}\n... (truncated: ${x.state.length - STATE_CHARS} more chars not shown)` : x.state;
      thread.push({ role: "tool", tool_call_id: x.call.id, content: `${head}\n\nApp state now:\n${body}` }, { kind: "state", app: x.app, head, run });
    } else {
      thread.push({ role: "tool", tool_call_id: x.call.id, content: x.text }, { kind: "result", run });
    }
  });
  const images = results.filter((x) => x.image).map((x) => ({ type: "image_url", image_url: { url: `data:${imageSize(x.image)?.mime ?? "image/jpeg"};base64,${x.image.toString("base64")}` } }));
  if (images.length) thread.push({ role: "user", content: [...images, { type: "text", text: "Screenshot of the window from the tool results above." }] }, { kind: "screenshot", run });
}
