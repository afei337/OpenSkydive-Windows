// Local voice input models: the sherpa-onnx runtime that runs them (its Node addon, from npm: the JS
// wrapper plus this platform's native package) and the built-in model catalog. Every archive is pinned
// by URL and checksum. The runtime runs inside the service's voice worker, so recognition stays on
// 127.0.0.1 and nothing listens on the network. A model folder is recognised by its files, so a user's
// own sherpa-onnx streaming model works too.

const RELEASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
const NPM = "https://registry.npmjs.org";
// npm's mainland China mirror serves the same tarballs (the pinned sha512 is checked either way): the origin
// measured about 320 KB/s from Hangzhou, the mirror about 16 MB/s.
const NPM_MIRROR = "https://registry.npmmirror.com";
export const RUNTIME_VERSION = "2.0.4";

const PACKAGES = {
  "sherpa-onnx-node": { size: 75280, sha512: "VAwp1vsgjFH7k9OyLiAldKujzEGW7fUqXxBLgYfxIA4nQoJL5sHbpuMA+xfT0bo6XIIlOMPQUMTHaVR96++BhA==" },
  "sherpa-onnx-darwin-arm64": { size: 36968201, sha512: "s4NckU2HXB+cdWVELMnSGcTEzPUXB4lHGipESIuCWnUdsLWE68YmGuxczykgaWqci5uHFp2Szd19YRcjsSAv4Q==" },
  "sherpa-onnx-darwin-x64": { size: 40578989, sha512: "5xy7EAeHETMxumpvH9XVNCu6ObK9SuSdqgYUoU73Ov3POAh7VM0axUGjPrfenRrdfkoomcs2jaTg48NvHama1Q==" },
  "sherpa-onnx-win-x64": { size: 24531005, sha512: "Lf1A2KpglbuiGpGDZYmZmsCmo52VzpKJD/3UU2ZGbva1vx2SdrOy6regSTJEJ5+qLS+eyJTYZ6O78gwWNFPR3g==" },
};

/** The npm packages that make up the runtime here (wrapper first), or null on a platform without one. */
export function runtimeFor(platform = process.platform, arch = process.arch) {
  const native = `sherpa-onnx-${platform === "win32" ? "win" : platform}-${arch}`;
  if (!PACKAGES[native]) return null;
  const pkgs = ["sherpa-onnx-node", native].map((name) => {
    const path = `/${name}/-/${name}-${RUNTIME_VERSION}.tgz`;
    return { name, url: NPM + path, mirrors: [NPM_MIRROR + path], ...PACKAGES[name] };
  });
  // Silero VAD cuts the audio into utterances for the whole-utterance (offline) models.
  pkgs.push({ name: "silero_vad.onnx", raw: true, url: `${RELEASE}/asr-models/silero_vad.onnx`, size: 643854,
    sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6" });
  return { id: `sherpa-onnx-${RUNTIME_VERSION}`, packages: pkgs, size: pkgs.reduce((n, p) => n + p.size, 0) };
}

/**
 * Built-in models. `engine` says how one runs (detect.js): "online" streams words as the user talks; the
 * others decode each utterance once the user pauses. `detail` may bold words with **…** and `badge` is
 * the card's highlight (both apps translate them); `brand` names the maker's mark the apps show
 * (app resources Brands/<brand>.png); accuracy and speed are 1-5 for the cards.
 */
export const MODELS = [
  { id: "x-asr-zh-en", engine: "online", name: "X-ASR Chinese–English", badge: "Best for Chinese and English", recommended: true,
    languages: ["zh", "en"], punctuation: true, accuracy: 4, speed: 5, brand: "k2-fsa",
    detail: "**Streams as you talk** in Chinese and English mixed, **with punctuation**; int8, 160 ms chunks",
    url: `${RELEASE}/asr-models/sherpa-onnx-x-asr-160ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2`,
    size: 133898007, sha256: "8a6fca056e1a342546edd78be4d50274e2c01898e7b8ae8fc336f6410319c399" },
  { id: "sense-voice", engine: "sense-voice", name: "SenseVoice Small", badge: "Most accurate for Chinese",
    languages: ["zh", "en", "yue", "ja", "ko"], punctuation: true, accuracy: 5, speed: 5, brand: "funaudiollm",
    detail: "**Very accurate on Chinese**, also Cantonese, English, Japanese and Korean, **with punctuation**; the text appears after each pause",
    url: `${RELEASE}/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2`,
    size: 165783878, sha256: "7305f7905bfcf77fa0b39388a313f3da35c68d971661a65475b56fb2162c8e63" },
  { id: "whisper-turbo", engine: "whisper", name: "Whisper large-v3 turbo", badge: "Most languages",
    languages: ["mul"], punctuation: true, accuracy: 5, speed: 3, brand: "openai",
    detail: "**OpenAI's open-source Whisper**: about 100 languages, **with punctuation**; the text appears after each pause",
    url: `${RELEASE}/asr-models/sherpa-onnx-whisper-turbo.tar.bz2`,
    size: 563790207, sha256: "b11acbbcd660b44a8e0df33724feb5aaa709cf65668f2823d59f656312544f22" },
  { id: "whisper-base", engine: "whisper", name: "Whisper base", badge: null,
    languages: ["mul"], punctuation: true, accuracy: 3, speed: 4, brand: "openai",
    detail: "**A small Whisper** for slower computers; about 100 languages; the text appears after each pause",
    url: `${RELEASE}/asr-models/sherpa-onnx-whisper-base.tar.bz2`,
    size: 207557382, sha256: "911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de" },
  { id: "parakeet-110m-en", engine: "nemo-transducer", name: "Parakeet TDT 110M", badge: "Best for English",
    languages: ["en"], punctuation: true, accuracy: 4, speed: 5, brand: "nvidia",
    detail: "**NVIDIA's fast English model**, **with punctuation**; the text appears after each pause",
    url: `${RELEASE}/asr-models/sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8.tar.bz2`,
    size: 108035095, sha256: "f628312e9fdf8686374cb01a69425c41732529d540860311f16f37cbc32cfe9b" },
  { id: "zipformer-zh-14m", engine: "online", name: "Zipformer Chinese 14M", badge: "Smallest",
    languages: ["zh"], punctuation: false, accuracy: 3, speed: 5, brand: "k2-fsa",
    detail: "**Small and fast**, for slower Macs and PCs; Chinese only",
    url: `${RELEASE}/asr-models/sherpa-onnx-streaming-zipformer-zh-14M-2023-02-23.tar.bz2`,
    size: 74004050, sha256: "2cbd71b640d9c37d3784f29367333a4577b0398b62e9deeed418170b081cba8b" },
];

export { detectModel } from "./detect.js";
