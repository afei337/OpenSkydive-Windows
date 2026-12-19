import Foundation

/// Everything the engine and the layers need, resolved from the type
/// preset, the theme and the caller's options.
struct VoiceGlowConfig {
    /// The type preset with the caller's overrides, and `scale` already
    /// multiplied into every pt dimension (as the web component does).
    var g: VoiceGeometry
    var options: VoiceGlowOptions
    var dark: Bool
    var colorVariant: VoiceGlowColorVariant
    var cornerRadius: Double
    var reducedMotion: Bool

    init(
        type: VoiceGlowType, options o: VoiceGlowOptions, dark: Bool,
        colorVariant: VoiceGlowColorVariant, cornerRadius: Double, reducedMotion: Bool
    ) {
        var g = VoiceGeometry.resolve(type, dark: dark)
        if let v = o.scale { g.scale = v }
        if let v = o.reach { g.reach = v }
        if let v = o.spread { g.spread = v }
        if let v = o.flow { g.flow = v }
        if let v = o.bend { g.bend = v }
        if let v = o.bandStrength { g.bandStrength = v }
        if let v = o.bandWidth { g.bandWidth = v }
        let sc = max(0.05, g.scale)
        g.scale = sc
        g.flow *= sc
        g.bend *= sc
        g.bandWidth *= sc
        g.bandOffset *= sc
        g.bandTailOverflow *= sc
        g.glowWidth *= sc
        g.glowHeight *= sc
        g.lobeSpacing *= sc
        g.rangeWidth *= sc
        g.rangeHeight *= sc
        g.coreSize *= sc
        g.glowSize *= sc
        self.g = g
        self.options = o
        self.dark = dark
        self.colorVariant = colorVariant
        self.cornerRadius = cornerRadius
        self.reducedMotion = reducedMotion
    }

    var theme: VoiceGlowStyle.ThemePreset { VoiceGlowStyle.themePreset(dark) }
    var idle: Double { min(max(options.idle ?? g.idle, 0), 1) }
    var strength: Double { min(max(options.strength ?? g.strength ?? theme.strength, 0), 1) }
    var brightness: Double { options.brightness ?? g.brightness ?? theme.brightness }
    var saturation: Double { options.saturation ?? g.saturation ?? theme.saturation }
    var hueRange: Double { max(0, options.hueRange ?? theme.hueRange) }
    var hueDuration: Double { max(0.5, options.hueDuration ?? theme.hueDuration) }
    var staticColors: Bool { colorVariant == .mono }

    var baseColors: [VoiceGlowColor] {
        let palette = VoiceGlowStyle.palette(colorVariant, dark: dark)
        guard let custom = options.colors else { return palette }
        return palette.enumerated().map { i, c in i < custom.count ? custom[i] : c }
    }
}

/// One frame's worth of driven values — what the web driver writes as CSS
/// custom properties, plus the colours it leaves to the stylesheet's filter.
struct VoiceGlowFrame {
    var level = 0.0
    /// Presence of the whole effect, 0–1 (the fade in and out).
    var presence = 0.0
    /// `--vb-glow`: layer opacity factor.
    var glow = 0.4
    /// `--vb-h` / `--vb-w`: height and spread multipliers.
    var h = 0.8
    var w = 1.0
    /// `--vb-cx` / `--vb-cy`: the beam's sideways travel and its corner lift, pt.
    var cx = 0.0
    var cy = 0.0
    /// `--vb-mw`: the range narrowed into a beam while gathered.
    var maskWidth = 1.0
    /// `--vb-bh` / `--vb-bendA`: the ceiling's extra height and the band's strength.
    var lift = 0.0
    var bendA = 0.0
    /// How far the lobes are gathered into one beam (the motion), 0–1.
    var morph = 0.0
    /// Per lobe: offset along the flow (`--vb-xN`), amplitude (`--vb-lN`), corner lift (`--vb-yN`).
    var lobeX = [Double](repeating: 0, count: VoiceGlowStyle.lobes.count)
    var lobeL = [Double](repeating: 1, count: VoiceGlowStyle.lobes.count)
    var lobeY = [Double](repeating: 0, count: VoiceGlowStyle.lobes.count)
    /// Lobe colours after the mood blend and the hue / brightness / saturate
    /// chain, 0–1 linear-in-sRGB-space components.
    var colors = [SIMD3<Float>](repeating: .zero, count: VoiceGlowStyle.lobes.count)
    /// The chain itself, for the highlight and the band.
    var colorMatrix: [Double] = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    /// The mood as the glow currently shows it (smoothed).
    var mood = VoiceMood.neutral
    /// How far the glow has moved into the mood palette, 0–1.
    var moodAmount = 0.0
    /// The mood palette at the current mood (before the filter chain), so
    /// the band's fringes can take the mood too.
    var moodColors: [VoiceGlowColor] = []
}

/// Raw input for one frame.
struct VoiceGlowInput {
    /// Raw RMS from the meter, or the caller's level when there is no meter.
    var level: Double
    var bands: SIMD3<Double>?
    var motion: VoiceGlowMotion
    var active: Bool
    var mood: VoiceMood?
}

