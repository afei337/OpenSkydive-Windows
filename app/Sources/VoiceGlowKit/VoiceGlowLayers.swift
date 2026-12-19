import SwiftUI

/// The glow's layers for one frame, bottom to top as the web stacks them:
/// inner light (z1), edge stroke (z2), blurred bloom (z3), the band and its
/// halo (z4), and — light theme — the white epicentre wash over the band's
/// halo.
struct VoiceGlowLayers: View {
    let frame: VoiceGlowFrame
    let config: VoiceGlowConfig
    let size: CGSize

    var body: some View {
        let c = config
        let g = c.g
        let f = frame
        let theme = c.theme
        let mono = c.colorVariant == .mono ? 0.6 : 1
        let base = f.presence * f.glow * c.strength
        let fade = max(40, min(95, (70 * g.softness).rounded())) / 100
        let bloomFade = min(95, fade * 100 + 2) / 100

        ZStack {
            layer(
                kind: 1,
                lobes: lobes(alpha: 0.46, sw: g.glowWidth * 0.9 * g.innerScale, sh: g.glowHeight * 0.9 * g.innerScale * g.innerHeight, y: 0),
                highlight: [],
                mask: edgeMask(170, 64, mid: 0.45, tail: 0.3),
                fade: fade,
                opacity: min(1, base * theme.innerOpacity * mono * g.innerOpacity)
            )
            layer(
                kind: 0,
                lobes: lobes(alpha: 1, sw: g.glowWidth * g.strokeScale, sh: g.glowHeight * g.strokeScale, y: 2),
                highlight: highlight,
                mask: edgeMask(170, 64, mid: 0.45, tail: -1),
                fade: fade,
                opacity: min(1, base * theme.strokeOpacity * mono * g.strokeOpacity)
            )
            // CSS blurs the bloom's gradients first and masks after.
            layer(
                kind: 2,
                lobes: lobes(alpha: c.dark ? 0.9 : 0.7, sw: g.glowWidth * 1.15 * g.bloomScale, sh: g.glowHeight * 1.5 * g.bloomScale * g.bloomHeight, y: 0),
                highlight: [],
                mask: [],
                fade: bloomFade,
                opacity: 1
            )
            .blur(radius: max(0.5, 10 * g.glowSize))
            .mask {
                layer(kind: 3, lobes: [], highlight: [], mask: edgeMask(200, 130, mid: 0.35, tail: -1), fade: 1, opacity: 1)
            }
            .opacity(min(1, base * theme.bloomOpacity * mono * g.bloomOpacity))

            VoiceGlowBand(frame: f, config: c, size: size)
                .opacity(f.presence * c.strength)
        }
        .frame(width: size.width, height: size.height)
        .clipShape(RoundedRectangle(cornerRadius: c.cornerRadius, style: .continuous))
    }

    // MARK: - Layer inputs

    private var beamX: Double { Double(size.width) / 2 + frame.cx * frame.w }

    /// Each lobe as [cx, cy, rx, ry, r, g, b, a].
    private func lobes(alpha: Double, sw: Double, sh: Double, y: Double) -> [Float] {
        let W = Double(size.width), H = Double(size.height)
        var out: [Float] = []
        out.reserveCapacity(VoiceGlowStyle.lobes.count * 8)
        for (i, lobe) in VoiceGlowStyle.lobes.enumerated() {
            let rx = (lobe.w * sw).rounded() * frame.w
            let ry = (lobe.h * sh).rounded() * frame.h * frame.lobeL[i]
            let cx = W / 2 + (frame.cx + frame.lobeX[i]) * frame.w
            let cy = H + y + frame.lobeY[i]
            let col = frame.colors[i]
            out += [Float(cx), Float(cy), Float(rx), Float(ry), col.x, col.y, col.z, Float(alpha)]
        }
        return out
    }

    /// The ellipse every layer is masked to: on the beam, growing with the
    /// level, humped by the bend, narrowed into a beam while gathered.
    private func edgeMask(_ w: Double, _ h: Double, mid: Double, tail: Double) -> [Float] {
        let g = config.g
        let rx = w * g.rangeWidth * frame.w * frame.maskWidth
        let ry = h * g.rangeHeight * frame.h + frame.lift
        return [Float(beamX), Float(Double(size.height) + frame.cy), Float(rx), Float(ry), Float(mid), Float(tail)]
    }

    /// The hot core at the centre of the edge: white on dark, ink on light.
    private var highlight: [Float] {
        let g = config.g
        let H = Double(size.height)
        let dark = config.dark
        let rx = (dark ? 30 : 40) * g.coreSize * frame.w
        let ry = 30 * g.coreSize * frame.h
        let col = VoiceColorMatrix.apply(frame.colorMatrix, dark ? VoiceGlowColor(255, 255, 255) : VoiceGlowColor(0, 0, 0))
        return dark
            ? [Float(beamX), Float(H + 2 + frame.cy), Float(rx), Float(ry), col.x, col.y, col.z, 0.45, 0.30, 0.14, 0.65]
            : [Float(beamX), Float(H + 2 + frame.cy), Float(rx), Float(ry), col.x, col.y, col.z, 0.55, 0.35, 0.22, 0.70]
    }

    private func layer(kind: Int, lobes: [Float], highlight: [Float], mask: [Float], fade: Double, opacity: Double) -> some View {
        let c = config
        let shadow = c.theme.innerShadow
        let shadowColor = VoiceColorMatrix.apply(frame.colorMatrix, shadow.0)
        let params: [Float] = [
            Float(kind), Float(c.cornerRadius), Float(VoiceGlowStyle.borderWidth), Float(fade),
            Float(28 * c.g.scale), Float(9 * c.g.scale),
            shadowColor.x, shadowColor.y, shadowColor.z, Float(shadow.1),
            Float(opacity),
        ]
        let shader = VoiceGlowShaderLibrary.library.voiceGlowLayer(
            .float2(size),
            .floatArray(lobes.isEmpty ? [0] : lobes),
            .floatArray(highlight.isEmpty ? [0] : highlight),
            .floatArray(mask.isEmpty ? [0] : mask),
            .floatArray(params)
        )
        return Rectangle().fill(Color.white).colorEffect(shader).opacity(VoiceGlowStyle.shadersCompiled ? 1 : 0)
    }
}
