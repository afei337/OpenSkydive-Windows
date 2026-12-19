// Planner brain over the OpenAI-compatible Chat Completions API with tool calling (oMLX,
// Ollama, LM Studio, vLLM, llama.cpp, hosted open-model gateways). Streams text, and hands each
// tool call to `onToolCall` the moment its arguments are complete, so the loop can execute it
// while the model is still writing the next one. A call is complete when its arguments parse
// as a JSON object, when the next call index starts, or when the stream ends.

import { resolveApiKey } from "../config.js";

export class ChatBrain {
  constructor(cfg) {
    this.name = cfg.name;
    this.baseUrl = cfg.baseUrl.replace(/\/+$/, "");
    this.model = cfg.model;
    this.convention = cfg.convention; // how the model writes screen coordinates (grounding.js CONVENTIONS)
    this.apiKey = resolveApiKey(cfg);
    this.extraBody = cfg.agentExtraBody ?? cfg.extraBody ?? {};
    this.toolChoice = cfg.agentToolChoice ?? cfg.toolChoice;
    this.maxTokens = cfg.agentMaxTokens ?? 1024;
    this.timeoutMs = cfg.timeoutMs ?? 120000;
    // Live frames (optional, opt-in with the provider's `video` field): while a run works on an
    // app, video.js pushes the newest frame of its window (at most 1 fps). Every request carries
    // the latest frame as a user message, so a chat model sees what changed between tool calls
    // without an observe screenshot per decision (coordinate clicks still use observe's frame).
    const v = cfg.video;
    this.video = v === undefined || v === null || v === false ? null : {
      fps: (typeof v === "object" && v.fps) || 1,
      maxWidth: (typeof v === "object" && v.maxWidth) || 1024,
    };
    this.liveFrame = null;
  }

  // VideoPump -> this: keep the newest frame for the next request (true when accepted).
  sendFrame(data, mimeType = "image/png") {
    if (!this.video || !data) return false;
    this.liveFrame = { data, mimeType, at: Date.now() };
    return true;
  }

  // One model turn. Resolves { text, toolCalls, finishReason, ms, firstTokenMs }; rejects with
  // the signal's reason when aborted (steer or stop).
  async turn({ messages, tools, toolChoice, signal, onText, onThought, onToolCall, onRetry, reasoningEffort }) {
    const t0 = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new Error(`model timeout after ${this.timeoutMs} ms`)), this.timeoutMs);
    const relay = () => ctl.abort(signal.reason);
    signal?.addEventListener("abort", relay, { once: true });
    const headers = { "content-type": "application/json" };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    try {
      if (signal?.aborted) throw signal.reason;
      if (!this.model || !String(this.model).trim()) {
        throw new Error(`${this.name}: no model name configured. Set a model name in Settings → Model.`);
      }
      const outgoing = this.liveFrame ? [...messages, liveFrameMessage(this.liveFrame)] : messages;
      const body = { model: this.model, messages: outgoing, tools, stream: true, max_tokens: this.maxTokens, ...this.extraBody };
      // Per-run effort from the HUD (refined/precise/fast) overrides the provider's default.
      if (reasoningEffort !== undefined) body.reasoning_effort = reasoningEffort;
      if (toolChoice !== undefined) body.tool_choice = toolChoice;
      else if (tools?.length && this.toolChoice !== undefined && body.tool_choice === undefined) body.tool_choice = this.toolChoice;
      const res = await this.post(JSON.stringify(body), headers, ctl.signal, onRetry);
      const acc = new ToolCallAccumulator(onToolCall);
      let text = "";
      let finishReason = null;
      let firstTokenMs = null;
      for await (const data of sseData(res.body)) {
        if (data === "[DONE]") break;
        const choice = JSON.parse(data).choices?.[0];
        if (!choice) continue;
        const d = choice.delta ?? {};
        if (d.content || d.tool_calls || d.reasoning_content || d.reasoning) firstTokenMs ??= Date.now() - t0;
        const thought = d.reasoning_content ?? d.reasoning ?? (isThought(d.extra_content) ? d.content : null);
        if (thought) onThought?.(thought);
        else if (d.content) { text += d.content; const v = d.content.replace(/<\/?thought>/g, ""); if (v) onText?.(v); }
        for (const tc of d.tool_calls ?? []) acc.add(tc);
        if (choice.finish_reason) finishReason = choice.finish_reason;
      }
      acc.finish();
      return { text: stripThought(text), toolCalls: acc.calls, finishReason, ms: Date.now() - t0, firstTokenMs };
    } catch (e) {
      if (signal?.aborted) throw signal.reason;
      throw e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", relay);
    }
  }
}

// Rate limits and overloads are retried with the server's delay (Retry-After, or Google's
// retryDelay), else exponential backoff; the wait is interruptible by stop and steer.
const RETRY = new Set([429, 502, 503]);
const MAX_RETRIES = 4;

// A request that got no answer at all (Node's fetch rejects with "fetch failed": the connection
// was reset or timed out connecting, or the name did not resolve) is retried the same way: no
// response means the server never answered it. A refused connection is not retried (nothing
// listens there: a local model that is not running, reach.js). The error names the cause.
ChatBrain.prototype.post = async function post(body, headers, signal, onRetry) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(`${this.baseUrl}/chat/completions`, { method: "POST", headers, signal, body });
    } catch (e) {
      if (signal?.aborted) throw signal.reason;
      const why = netCause(e);
      if (/ECONNREFUSED/.test(why) || attempt >= MAX_RETRIES) {
        const tries = attempt ? `, ${attempt + 1} attempts` : "";
        throw new Error(`${this.name} (${this.baseUrl}) unreachable: ${e.message} (${why}${tries}). Check Settings → Model, start your local model server, or connect an MCP agent.`, { cause: e });
      }
      const wait = retryDelay(null, "", attempt);
      onRetry?.({ status: 0, error: why, wait_ms: wait, attempt: attempt + 1 });
      await sleepFor(wait, signal);
      continue;
    }
    if (res.ok) return res;
    const text = await res.text();
    if (!RETRY.has(res.status) || attempt >= MAX_RETRIES) throw new Error(`${this.name}: HTTP ${res.status} ${text.slice(0, 400)}`);
    const wait = retryDelay(res.headers.get("retry-after"), text, attempt);
    onRetry?.({ status: res.status, wait_ms: wait, attempt: attempt + 1 });
    await sleepFor(wait, signal);
  }
};

const sleepFor = (ms, signal) => new Promise((ok, fail) => {
  const t = setTimeout(ok, ms);
  signal.addEventListener("abort", () => { clearTimeout(t); fail(signal.reason); }, { once: true });
});

// "fetch failed" hides the reason in e.cause (undici): its code, else its message.
export function netCause(e) {
  const c = e?.cause;
  const code = c?.code ?? c?.errors?.[0]?.code;
  return code ? `${code}${c.message && !c.message.includes(code) ? `: ${c.message}` : ""}` : c?.message ?? e?.message ?? String(e);
}

export function retryDelay(header, body, attempt) {
  const s = Number(header) || Number(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body)?.[1]);
  return Math.min(30000, s ? Math.ceil(s * 1000) : 2000 * 2 ** attempt);
}

// Gemma on Google's gateway wraps its thinking in <thought> tags inside content; the flagged
// thought deltas never reach text, but the closing tag can arrive in a plain delta.
export function stripThought(text) {
  return text.replace(/<thought>[\s\S]*?<\/thought>/g, "").replace(/<\/?thought>/g, "").trim();
}

// SSE `data:` payloads from a fetch body.
export async function* sseData(body) {
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.startsWith("data:")) yield line.slice(5).trim();
    }
  }
  if (buf.trim().startsWith("data:")) yield buf.trim().slice(5).trim();
}

// Merges streamed tool-call fragments by index and emits each call once, as soon as complete.
export class ToolCallAccumulator {
  constructor(onComplete) {
    this.onComplete = onComplete;
    this.calls = [];
    this.emitted = new Set();
  }

  add(frag) {
    const i = frag.index ?? this.calls.length;
    for (let k = 0; k < i; k++) this.emit(k); // a later index means earlier calls are done
    const c = (this.calls[i] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
    if (frag.id) c.id = frag.id;
    if (frag.extra_content) c.extra_content = frag.extra_content; // e.g. Gemini thought_signature
    if (frag.function?.name) c.function.name += frag.function.name;
    if (frag.function?.arguments) c.function.arguments += frag.function.arguments;
    if (complete(c)) this.emit(i);
  }

  emit(i) {
    const c = this.calls[i];
    if (!c || this.emitted.has(i)) return;
    this.emitted.add(i);
    c.id ||= `call_${i}_${Date.now().toString(36)}`;
    this.onComplete?.(c, i);
  }

  finish() {
    this.calls.forEach((_, i) => this.emit(i));
  }
}

function complete(c) {
  const a = c.function.arguments.trim();
  if (!c.function.name || !a.endsWith("}")) return false;
  try { return typeof JSON.parse(a) === "object"; } catch { return false; }
}

// Thought parts flagged under any vendor key of extra_content: Google's own API uses
// extra_content.google.thought, the OpenSkydive gateway renames that key to "mars".
export const isThought = (x) => !!x && typeof x === "object" && Object.values(x).some((v) => !!v?.thought);

export const LIVE_FRAME_NOTE = "Live frame of the app being worked on, as it is now (pushed whenever its window changed, about once a second). Use it to see what changed between tool calls; pixel clicks still use the last observe screenshot's coordinates.";

function liveFrameMessage(frame) {
  return {
    role: "user",
    content: [
      { type: "image_url", image_url: { url: `data:${frame.mimeType};base64,${frame.data}` } },
      { type: "text", text: LIVE_FRAME_NOTE },
    ],
  };
}
