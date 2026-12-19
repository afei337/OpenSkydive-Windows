// The voice worker: a child process of the service that loads the sherpa-onnx Node addon and one local
// model, and recognises every open stream. A crash in native code ends this process, never the service.
// Messages from the parent (process.send, advanced serialization so audio arrives as a Float32Array):
//   { type: "load", runtime, mode, modelConfig, vad, numThreads } -> { type: "ready" } | { type: "error", message }
//   { type: "open", sid }  { type: "audio", sid, samples }  { type: "done", sid }  { type: "close", sid }
// Results, in the shape of sherpa-onnx's own websocket server:
//   { type: "result", sid, text, segment, is_final, is_eof }
// Online (streaming) models: partials as the words come, is_final at the model's endpoint (a pause).
// Offline models (Whisper, SenseVoice, Parakeet): Silero VAD cuts the audio at pauses and each utterance
// is decoded whole, so the only partial is "…" while the user speaks, then is_final with the text.
import { createRequire } from "node:module";
import { join } from "node:path";

const SAMPLE_RATE = 16000;
const VAD_WINDOW = 512;
let sherpa = null, recognizer = null, mode = "online", vadConfig = null;
const streams = new Map();

function send(msg) { process.send?.(msg); }

function load({ runtime, mode: m = "online", modelConfig, vad, numThreads = 2 }) {
  const require = createRequire(join(runtime, "node_modules", "openskydive-voice.cjs"));
  sherpa = require("sherpa-onnx-node");
  mode = m;
  const common = { featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 }, modelConfig: { ...modelConfig, numThreads, provider: "cpu", debug: 0 },
    decodingMethod: "greedy_search" };
  if (mode === "offline") {
    recognizer = new sherpa.OfflineRecognizer(common);
    // An utterance ends after 0.5 s of silence; a long one is cut at 20 s so its text does not wait.
    vadConfig = { sileroVad: { model: vad, threshold: 0.5, minSilenceDuration: 0.5, minSpeechDuration: 0.25, maxSpeechDuration: 20, windowSize: VAD_WINDOW },
      sampleRate: SAMPLE_RATE, numThreads: 1, provider: "cpu", debug: 0 };
    return;
  }
  recognizer = new sherpa.OnlineRecognizer({ ...common, enableEndpoint: true,
    // A pause of 1 s after speech ends the utterance; 2.4 s of nothing at all ends an empty one.
    rule1MinTrailingSilence: 2.4, rule2MinTrailingSilence: 1.0, rule3MinUtteranceLength: 20 });
}

function result(sid, s, text, isFinal, eof = false) {
  send({ type: "result", sid, text, segment: s.segment, is_final: isFinal, is_eof: eof });
}

// MARK: online

function stepOnline(sid, s, eof = false) {
  while (recognizer.isReady(s.stream)) recognizer.decode(s.stream);
  const text = recognizer.getResult(s.stream).text.trim();
  if (eof) return result(sid, s, text, true, true);
  if (recognizer.isEndpoint(s.stream)) {
    if (text) result(sid, s, text, true);
    recognizer.reset(s.stream);
    if (text) s.segment += 1;
    s.last = "";
    return;
  }
  if (text !== s.last) { s.last = text; result(sid, s, text, false); }
}

// MARK: offline

function decodeSegments(sid, s) {
  while (!s.vad.isEmpty()) {
    const seg = s.vad.front();
    s.vad.pop();
    const stream = recognizer.createStream();
    stream.acceptWaveform({ samples: seg.samples, sampleRate: SAMPLE_RATE });
    recognizer.decode(stream);
    const text = recognizer.getResult(stream).text.trim();
    if (text) { result(sid, s, text, true); s.segment += 1; }
    s.speaking = false;
  }
}

function feedOffline(sid, s, samples) {
  const all = new Float32Array(s.pending.length + samples.length);
  all.set(s.pending);
  all.set(samples, s.pending.length);
  let i = 0;
  for (; i + VAD_WINDOW <= all.length; i += VAD_WINDOW) s.vad.acceptWaveform(all.subarray(i, i + VAD_WINDOW));
  s.pending = all.slice(i);
  if (s.vad.isDetected() && !s.speaking) { s.speaking = true; result(sid, s, "…", false); }
  decodeSegments(sid, s);
}

// MARK: messages

process.on("message", (m) => {
  try {
    const s = streams.get(m.sid);
    switch (m.type) {
      case "load":
        load(m);
        send({ type: "ready" });
        break;
      case "open":
        streams.set(m.sid, mode === "offline"
          ? { vad: new sherpa.Vad(vadConfig, 60), pending: new Float32Array(0), speaking: false, segment: 0 }
          : { stream: recognizer.createStream(), segment: 0, last: "" });
        break;
      case "audio":
        if (!s) return;
        if (mode === "offline") return feedOffline(m.sid, s, m.samples);
        s.stream.acceptWaveform({ samples: m.samples, sampleRate: SAMPLE_RATE });
        stepOnline(m.sid, s);
        break;
      case "done":
        if (!s) return;
        streams.delete(m.sid);
        if (mode === "offline") {
          feedOffline(m.sid, s, new Float32Array(VAD_WINDOW));
          s.vad.flush();
          decodeSegments(m.sid, s);
          return result(m.sid, s, "", true, true);
        }
        // Trailing silence lets the last chunk decode before the stream ends.
        s.stream.acceptWaveform({ samples: new Float32Array(SAMPLE_RATE / 2), sampleRate: SAMPLE_RATE });
        s.stream.inputFinished();
        stepOnline(m.sid, s, true);
        break;
      case "close":
        streams.delete(m.sid);
        break;
    }
  } catch (e) {
    send({ type: "error", sid: m.sid, message: e.message });
  }
});

process.on("disconnect", () => process.exit(0));
