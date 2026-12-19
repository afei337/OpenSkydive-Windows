# Notice

OpenSkydive is an independent open-source project. It is not affiliated with, endorsed by or
connected to OpenAI. "Skydive", "ChatGPT" and "Codex" are trademarks of their respective owners.
The name is used only to describe the interaction style this project explores; the code, design
and assets here are original.

The macOS executor drives the computer-use runtime that ships inside the ChatGPT desktop app
installed on your machine. OpenSkydive starts that runtime in place, with the app's own Node, and
talks to it over MCP; it adds one module of its own (`src/executor/trusted/sky-service.mjs`) that
forwards to the app's service and ends each turn. That runtime and its instructions stay under
OpenAI's terms; this repository does not include, modify or redistribute any part of it.

## Third-party code

The command bar's voice glow is VoiceGlowKit from [Libraries.dev](https://github.com/Jakubantalik/Libraries.dev)
by Jakub Antalik, under the MIT License. Its copy and license are in `app/Sources/VoiceGlowKit/`.

## Model makers' marks

Settings > Voice shows each voice model with its maker's mark, only to say where the model comes
from: the Doubao mark (ByteDance / Volcengine) for Doubao streaming ASR, the k2-fsa (Next-gen Kaldi)
mark for the sherpa-onnx models, the OpenAI mark for Whisper, the NVIDIA mark for Parakeet, the
FunAudioLLM (Alibaba Tongyi) mark for SenseVoice, and Apple's logo for Apple's built-in dictation. These marks and
names are trademarks of their respective owners; OpenSkydive is not affiliated with or endorsed by
them. The image files are in `app/Resources/Brands/`, taken from each maker's official website or
GitHub organisation, and are not covered by this project's license.
