// Mars Voice: the account server's live dictation (docs/account.md, "Mars Voice"), offered while the signed-in
// account's plan runs (`account.voice`). The apps stream to /voice/stream?model=mars as for a local model; this
// relays the audio with the device token, which never leaves the service, and turns the server's answers into
// the local contract. Server side: 16 kHz mono 16-bit PCM in binary frames, then {"type":"stop"}; back come
// "ready", "text" ({final, interim}: final is all text settled so far) and "done" ({text}) or "error".
// Local side: {text, segment, is_final, is_eof} as for a local model, each newly settled part one final segment.
// Audio goes to the account server; the plan's credits pay for it.
import { connectWebSocket } from "./ws.js";

export const MARS_VOICE = "mars";
const FRAME_BYTES = 16384; // the server's largest binary frame

// What the apps show for a refused or failed dictation. Plain English words the apps look up
// (localizedLookup in Runtime.strings), never a server's raw message.
const WORDS = {
  signed_out: "Sign in to OpenSkydive to use Mars Voice",
  unauthorized: "Sign in to OpenSkydive again to use Mars Voice",
  plan_required: "Mars Voice needs an OpenSkydive plan",
  credits_exhausted: "This month's credits are used up",
  voice_unavailable: "Mars Voice is unavailable right now",
  unreachable: "Mars Voice could not be reached",
  transcription_failed: "Mars Voice could not hear that. Try again",
};
export const marsVoiceWords = (code) => WORDS[code] ?? WORDS.voice_unavailable;

/** Float32 samples in [-1, 1] as 16-bit little-endian PCM. */
export function pcm16(samples) {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), i * 2);
  }
  return out;
}

/** Turns the server's cumulative text into local segments; `emit` gets {text, segment, is_final, is_eof}. */
export class SegmentMapper {
  constructor(emit) { Object.assign(this, { emit, settled: "", segment: 0 }); }

  /** The part of `text` past what was already delivered, or "" when the server rewrote earlier words. */
  fresh(text) {
    if (!text.startsWith(this.settled)) { this.settled = text; return ""; }
    const part = text.slice(this.settled.length).trim();
    this.settled = text;
    return part;
  }

  message(m) {
    if (m.type === "text") {
      const part = this.fresh(String(m.final ?? ""));
      if (part) this.emit({ text: part, segment: this.segment++, is_final: true, is_eof: false });
      this.emit({ text: String(m.interim ?? "").trim(), segment: this.segment, is_final: false, is_eof: false });
    } else if (m.type === "done") {
      const part = this.fresh(String(m.text ?? ""));
      this.emit({ text: part, segment: this.segment++, is_final: true, is_eof: true });
    }
  }
}

/**
 * Opens one Mars Voice dictation for `account` (an Account: token, api.base, the stored account's `voice`).
 * `params`: URLSearchParams with `locale` and `phrases`. Resolves with { feed(Float32Array), done(), close() },
 * like VoiceModels.open; rejects with an Error whose message is one of the words above.
 */
export async function openMarsVoice(account, params, onResult, log = () => {}) {
  const token = account.token;
  const path = account.store.load().account?.voice?.path;
  if (!token) throw new Error(marsVoiceWords("signed_out"));
  if (!path) throw new Error(marsVoiceWords("plan_required"));
  const query = new URLSearchParams();
  for (const k of ["locale", "phrases"]) if (params.get(k)) query.set(k, params.get(k));
  const url = `${account.api.base.replace(/^http/, "ws")}${path}${query.size ? `?${query}` : ""}`;
  let ws;
  try {
    ws = await connectWebSocket(url, { headers: { authorization: `Bearer ${token}` } });
  } catch (e) {
    log(`voice: Mars Voice refused (${e.status ?? 0} ${e.code})`);
    if (e.status === 401) account.refresh?.().catch(() => {});
    throw new Error(marsVoiceWords(e.status === 401 ? "unauthorized" : e.code));
  }
  const mapper = new SegmentMapper((r) => onResult({ type: "result", ...r }));
  let ended = false;
  ws.on("message", (text) => {
    if (typeof text !== "string") return;
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (m.type === "error") { ended = true; onResult({ type: "error", message: marsVoiceWords(m.error) }); ws.close(); return; }
    mapper.message(m);
    if (m.type === "done") { ended = true; ws.close(); }
  });
  ws.on("close", () => {
    if (!ended) { ended = true; onResult({ type: "error", message: marsVoiceWords("unreachable") }); }
  });
  return {
    feed(samples) {
      const pcm = pcm16(samples);
      for (let i = 0; i < pcm.length; i += FRAME_BYTES) ws.sendBinary(pcm.subarray(i, i + FRAME_BYTES));
    },
    done() { ws.send(JSON.stringify({ type: "stop" })); },
    close() { ended = true; ws.close(); },
  };
}
