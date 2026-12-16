// Realtime brain (optional, disabled by default): Gemini Live over a WebSocket, behind the same
// turn() interface as ChatBrain. The session is stateful, so each turn sends only what is new
// since the last one: user text and screenshots as client content, tool results as tool
// responses. Enable with `agent.realtime: true` and a provider like
//   { "name": "gemini-live", "realtime": "gemini-live", "model": "gemini-3.1-flash-live-preview",
//     "apiKeyEnv": "GEMINI_API_KEY" }
// Live models answer in audio only (TEXT is refused at setup), so the default is AUDIO with
// output transcription, which arrives as the text stream. Smoke-tested 2026-12-15 on
// gemini-3.1-flash-live-preview: three tool calls in the first turn, final answer in the second.
import { resolveApiKey } from "../config.js";

const URL_BASE = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

export class RealtimeBrain {
  constructor(cfg) {
    this.name = cfg.name;
    this.model = cfg.model.startsWith("models/") ? cfg.model : `models/${cfg.model}`;
    this.apiKey = resolveApiKey(cfg);
    this.modality = cfg.responseModality ?? "AUDIO";
    this.url = cfg.baseUrl ?? URL_BASE;
    this.ws = null;
    this.sent = 0; // messages already in the session
    this.handlers = null;
  }

  async connect(messages, tools) {
    if (this.ws) return;
    const ws = new WebSocket(`${this.url}?key=${encodeURIComponent(this.apiKey ?? "")}`);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error(`${this.name}: websocket failed`)); });
    const system = messages.find((m) => m.role === "system")?.content;
    const setup = {
      model: this.model,
      generationConfig: { responseModalities: [this.modality] },
      ...(this.modality === "AUDIO" && { outputAudioTranscription: {} }),
      ...(system && { systemInstruction: { parts: [{ text: system }] } }),
      tools: [{ functionDeclarations: tools.map((t) => ({ name: t.function.name, description: t.function.description, parameters: t.function.parameters })) }],
    };
    ws.send(JSON.stringify({ setup }));
    await new Promise((ok, fail) => {
      ws.onmessage = async (m) => { const v = JSON.parse(await text(m.data)); if (v.setupComplete) ok(); };
      ws.onclose = (e) => fail(new Error(`${this.name}: closed during setup (${e.code} ${e.reason})`));
    });
    ws.onmessage = async (m) => this.handlers?.(JSON.parse(await text(m.data)));
    ws.onclose = (e) => { this.ws = null; this.handlers?.({ closed: `${e.code} ${e.reason}` }); };
    if (this.closed) { ws.close(); throw new Error(`${this.name}: closed`); }
    this.ws = ws;
    this.sent = messages.findIndex((m) => m.role !== "system");
  }

  // Send the messages added since the last turn, then collect the model's answer.
  async turn({ messages, tools, signal, onText, onToolCall }) {
    const t0 = Date.now();
    const reconnect = !this.ws;
    // Session setup takes about a second; stop and steer must not wait for it.
    let off;
    const aborted = new Promise((_, fail) => {
      if (signal?.aborted) return fail(signal.reason);
      off = () => fail(signal.reason);
      signal?.addEventListener("abort", off, { once: true });
    });
    try { await Promise.race([this.connect(messages, tools), aborted]); } finally { signal?.removeEventListener("abort", off); }
    aborted.catch(() => {});
    const fresh = messages.slice(this.sent);
    this.sent = messages.length;
    // A new session (first turn, or after an interrupt closed the old one) has no pending tool
    // calls, so earlier tool results travel as user text instead of tool responses.
    const responses = reconnect ? [] : fresh.filter((m) => m.role === "tool").map((m) => ({ id: m.tool_call_id, name: this.names?.[m.tool_call_id] ?? "tool", response: { result: m.content } }));
    if (responses.length) this.ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
    const parts = fresh.filter((m) => m.role === "user" || (reconnect && m.role === "tool"))
      .flatMap((m) => (m.role === "tool" ? [{ text: `Tool result: ${m.content}` }] : toParts(m.content)));
    if (parts.length) this.ws.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts }], turnComplete: true } }));
    let out = "";
    let firstTokenMs = null;
    const calls = [];
    // Tool responses plus new user input in one turn yield two completions; the first is empty.
    let interrupted = responses.length > 0 && parts.length > 0;
    this.names ??= {};
    return new Promise((ok, fail) => {
      const end = (v, e) => { this.handlers = null; signal?.removeEventListener("abort", abort); e ? fail(e) : ok(v); };
      const abort = () => { this.ws?.close(); this.ws = null; end(null, signal.reason); };
      signal?.addEventListener("abort", abort, { once: true });
      this.handlers = (v) => {
        if (v.closed) return end(null, new Error(`${this.name}: session closed (${v.closed})`));
        const sc = v.serverContent;
        const delta = (sc?.modelTurn?.parts ?? []).map((p) => p.text ?? "").join("") + (sc?.outputTranscription?.text ?? "");
        if (delta) { firstTokenMs ??= Date.now() - t0; out += delta; onText?.(delta); }
        for (const fc of v.toolCall?.functionCalls ?? []) {
          firstTokenMs ??= Date.now() - t0;
          const call = { id: fc.id ?? `rt_${calls.length}_${Date.now().toString(36)}`, type: "function", function: { name: fc.name, arguments: JSON.stringify(fc.args ?? {}) } };
          this.names[call.id] = fc.name;
          calls.push(call);
          onToolCall?.(call, calls.length - 1);
        }
        // A generation cut short by our new input reports interrupted, and its turnComplete
        // carries nothing: the answer to the new input follows, so wait for that one.
        if (sc?.interrupted) { interrupted = true; return; }
        if (sc?.turnComplete && !out && !calls.length && interrupted) { interrupted = false; return; }
        // Live waits for tool responses after a toolCall, so that ends this turn too.
        if (sc?.turnComplete || v.toolCall) end({ text: out.trim(), toolCalls: calls, finishReason: v.toolCall ? "tool_calls" : "stop", ms: Date.now() - t0, firstTokenMs });
      };
    });
  }

  // Ends the session; also one still being set up, which closes itself when setup completes.
  close() { this.closed = true; this.ws?.close(); this.ws = null; }
}

async function text(data) { return typeof data === "string" ? data : Buffer.from(await data.arrayBuffer?.() ?? data).toString("utf8"); }

function toParts(content) {
  if (typeof content === "string") return [{ text: content }];
  return content.map((c) => {
    if (c.type === "text") return { text: c.text };
    const m = /^data:([^;]+);base64,(.*)$/.exec(c.image_url.url);
    return { inlineData: { mimeType: m[1], data: m[2] } };
  });
}
