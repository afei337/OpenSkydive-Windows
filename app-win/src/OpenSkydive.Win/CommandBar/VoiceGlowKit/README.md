# VoiceGlowKit (Windows port)

This folder is a port of VoiceGlowKit from Libraries.dev by Jakub Antalik, MIT licensed (see `LICENSE` here):
https://github.com/Jakubantalik/Libraries.dev, path `packages/voice-glow/ports/ios/VoiceGlowKit/Sources/VoiceGlowKit`,
commit `9194b0e215390773abbc753da506b35a081ad501` (2026-12-11), as vendored for the Mac app in
`app/Sources/VoiceGlowKit`.

Only the `.standard` type on the dark theme is ported, as the Mac command bar uses it (`HUDEffects.swift`). The
palette, band shapes, layer opacities, motion, timing and engine smoothing use the upstream constants, each named
after its Swift identifier in `GlowTuning.cs`.

## File map

| C# file | Upstream |
|---|---|
| `GlowTuning.cs` | `VoiceGlowStyle.swift`, `VoiceGlowTypes.swift` (`VoiceGeometry.resolve`), `VoiceGlowOptions` defaults |
| `GlowEngine.cs` | `VoiceGlowEngine.swift` (`step`, `shape`, `follow`, `wrapX`, `edgeEnvelope`, `pingPong`) |
| `GlowColorMatrix.cs` | `VoiceColorMatrix` (`VoiceMoodPalette.swift`) |
| `GlowMath.cs` | the GLSL helpers of `VoiceGlowShaders.metal` and the mask maths |
| `GlowLobeLayer.cs` | `VoiceGlowShaders.metal` (`voiceGlowLayer`, kinds 0, 1, 2) and the bloom mask of `VoiceGlowLayers.swift` |
| `GlowBandLayer.cs` | `VoiceGlowBand.swift` (`points`, `bell`, `tailLift`, `drawBand`) |
| `GlowRenderer.cs` | `VoiceGlowLayers.swift` (the layer order and opacities) |
| `GlowBuffer.cs`, `GlowBlur.cs` | the compositing and the layer blur (`.blur`, `.mask`, `.clipShape`) |
| `../VoiceGlow.cs` | `VoiceGlow.swift` (the view, the level provider, the Rendering tick) |

## Approximations

The Win2D port has no compiled shader, so the Metal code is evaluated on the CPU:

- The glow is rasterised at 2 pt per pixel into a premultiplied buffer, then drawn scaled up with linear filtering.
  Edges of the lobes and the band are close to the shader, but not identical at the pixel level.
- Blurs use three box passes, a standard Gaussian approximation. The SwiftUI blur radius is taken as the standard
  deviation, as CSS does.
- The band is a polyline. Stroke coverage uses the exact distance to the nearest segment, with a 0.5 pt edge ramp.
- Colours are the sRGB values from upstream, with no colour-space conversion. The Metal path does not convert either.
- The host clips to the capsule in the buffer (the 20 pt layer radius and min(28, height/2)), not with a XAML `Clip`.

Left out, with reasons:

- The mood path (`VoiceMood`). The Mac host never passes a mood, so the path never runs there.
- The VoiceGlow Pro motion (gather, offset, held level, corner follow). It is at rest on the Mac too.
- The core wash. It is drawn only for the light theme (`coreLight` is 0 on dark).
- The light theme and the other type presets and palettes.
- Fade-out. The host collapses the glow, so it stops drawing at once. Presence fades in over 0.6 s each time it is shown.

Reduced motion maps `UISettings.AnimationsEnabled` to the upstream `accessibilityReduceMotion` path: breathing is held
at 0.5, and the flow and hue drift stop. This mapping is approximate.

## Licence

MIT. See `LICENSE` beside this file.
