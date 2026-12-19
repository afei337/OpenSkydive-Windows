// Recognises a sherpa-onnx speech model in a folder by its files, and says how it runs:
//   online   a streaming model (OnlineRecognizer): words appear while the user talks
//   offline  a whole-utterance model (OfflineRecognizer) behind a voice activity detector: the text of
//            each utterance appears once the user pauses (Whisper, SenseVoice, Parakeet, FireRedASR)
// A catalog entry may name its `engine`; a folder the user added is told apart by its file and folder
// names, as sherpa-onnx's releases name them.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Files under `dir` (and its subfolders, two levels down), as full paths. */
function files(dir, depth = 2) {
  let out = [];
  let names = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const p = join(dir, n);
    let s;
    try { s = statSync(p); } catch { continue; }
    if (s.isDirectory()) { if (depth > 0 && n !== "test_wavs") out = out.concat(files(p, depth - 1)); } else out.push(p);
  }
  return out;
}

/** The .onnx file whose name contains `part` (base-encoder.onnx, encoder-epoch-99.onnx), int8 first. */
function pick(all, part) {
  const hits = all.filter((f) => new RegExp(`(^|[\\\\/])[^\\\\/]*${part}[^\\\\/]*\\.onnx$`).test(f));
  return hits.find((f) => /int8/.test(f)) ?? hits[0] ?? null;
}

/** The engine a folder's names suggest when the catalog gives none. */
function guess(dir, all) {
  const names = `${dir} ${all.join(" ")}`.toLowerCase();
  if (/whisper/.test(names)) return "whisper";
  if (/sense-?voice/.test(names)) return "sense-voice";
  if (/fire-?red/.test(names)) return "fire-red";
  if (/parakeet|nemo/.test(names) && !/streaming/.test(names)) return "nemo-transducer";
  if (/paraformer/.test(names) && !/streaming/.test(names) && pick(all, "model")) return "paraformer-offline";
  return "online";
}

/**
 * { kind, mode, modelConfig } for the model in `dir`, or null when the folder holds none:
 * modelConfig is what sherpa-onnx's recognizer takes (tokens included).
 */
export function detectModel(dir, engine = null) {
  const all = files(dir);
  const tokens = all.find((f) => /tokens\.txt$/.test(f));
  if (!tokens) return null;
  const encoder = pick(all, "encoder"), decoder = pick(all, "decoder"), joiner = pick(all, "joiner"), model = pick(all, "model");
  const offline = (kind, cfg) => ({ kind, mode: "offline", modelConfig: { ...cfg, tokens } });
  switch (engine ?? guess(dir, all)) {
    case "whisper":
      return encoder && decoder ? offline("whisper", { whisper: { encoder, decoder, task: "transcribe", tailPaddings: -1 } }) : null;
    case "sense-voice":
      return model ? offline("sense-voice", { senseVoice: { model, useInverseTextNormalization: 1 } }) : null;
    case "fire-red":
      return encoder && decoder ? offline("fire-red", { fireRedAsr: { encoder, decoder } }) : null;
    case "nemo-transducer":
      return encoder && decoder && joiner ? offline("nemo-transducer", { transducer: { encoder, decoder, joiner }, modelType: "nemo_transducer" }) : null;
    case "paraformer-offline":
      return model ? offline("paraformer", { paraformer: { model } }) : null;
  }
  const online = (kind, cfg) => ({ kind, mode: "online", modelConfig: { ...cfg, tokens } });
  if (encoder && decoder && joiner) return online("transducer", { transducer: { encoder, decoder, joiner } });
  if (encoder && decoder) return online("paraformer", { paraformer: { encoder, decoder } });
  if (model) return online("ctc", { zipformer2Ctc: { model } });
  return null;
}
