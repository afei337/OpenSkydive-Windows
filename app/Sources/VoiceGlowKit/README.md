# VoiceGlowKit (vendored)

The command bar's voice glow is VoiceGlowKit from Libraries.dev by Jakub Antalik, MIT licensed
(see `LICENSE` here): https://github.com/Jakubantalik/Libraries.dev, path
`packages/voice-glow/ports/ios/VoiceGlowKit/Sources/VoiceGlowKit`, commit
`9194b0e215390773abbc753da506b35a081ad501` (2026-12-11).

The drawing, the engine, the shader and every tuned value are upstream's, unchanged. Local changes:

- `VoiceMeter.swift` is left out, with the `meter:` parameter: the app has its own microphone and
  drives the glow with `levelProvider`.
- The shader loads from `VoiceGlowKit.metallib`, which `app/build.sh` compiles with `xcrun metal`
  (`VoiceGlowShaderLibrary.swift`), instead of `ShaderLibrary.bundle(.module)`, which needs Xcode.
- Files are split to stay under the repository's 300-line limit: `VoiceGlowBand.swift` (from
  `VoiceGlowLayers.swift`) and `VoiceGlowConfig.swift` (from `VoiceGlowEngine.swift`).

To update, copy the upstream files again and reapply the three changes above.
