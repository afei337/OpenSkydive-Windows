using System;

namespace OpenSkydive.CommandBar.VoiceGlowKit;

/// <summary>
/// Tuned values of VoiceGlowKit's .standard type on the dark theme. Each constant names the upstream
/// identifier it ports (VoiceGlowStyle.swift, VoiceGlowTypes.swift, VoiceGlowEngine.swift,
/// VoiceGlowLayers.swift, VoiceGlowBand.swift). Lengths are in points.
/// </summary>
internal static class GlowTuning
{
    // VoiceGlowStyle.lobes: x offset, width, height and band index of the seven lobes.
    public const int LobeCount = 7;
    public static readonly double[] LobeX = { 0, -36, 36, -72, 72, -108, 108 };
    public static readonly double[] LobeW = { 74, 54, 54, 48, 48, 42, 42 };
    public static readonly double[] LobeH = { 46, 40, 40, 32, 32, 26, 26 };
    public static readonly int[] LobeBand = { 0, 1, 1, 2, 2, 1, 1 };

    // VoiceGlowStyle.palette(.colorful, dark: true), 0-255 sRGB; lobe i uses entry i.
    public static readonly double[] Palette =
    {
        255, 70, 120, 60, 190, 255, 175, 70, 255, 60, 220, 130,
        255, 150, 40, 90, 100, 255, 40, 200, 190,
    };

    // VoiceGlowStyle.bandColors(true). The core is white (255, 255, 255).
    public static readonly double[] BandAbove = { 255, 70, 80 };
    public static readonly double[] BandMid = { 90, 255, 150 };
    public static readonly double[] BandBelow = { 80, 140, 255 };

    // VoiceGlowEngine and VoiceGlowOptions defaults.
    public const double Threshold = 0.015;
    public const double Attack = 0.325;
    public const double Release = 0.86;
    public const double BreatheDuration = 5.2;
    public const double FadeIn = 0.6;
    public const double MaxDt = 0.05;

    // VoiceGeometry defaults for .standard (scale 1), with the dark-theme brightness override.
    public const double LobeSpacing = 36.0;       // VoiceGlowStyle.lobeSpacing
    public const double GeomLobeSpacing = 0.85;   // g.lobeSpacing
    public const double Span = LobeSpacing * LobeCount * GeomLobeSpacing;
    public const double Idle = 0.18;
    public const double Reach = 1.2;
    public const double Spread = 1.05;
    public const double Flow = 48.0;
    public const double Bend = 60.0;
    public const double BandStrength = 1.55;
    public const double BandWidth = 2.15;
    public const double BandPosition = 0.35;
    public const double BandCurve = 1.75;
    public const double BandSpread = 0.87;
    public const double BandSkew = 0.12;
    public const double BandOffset = -27.0;
    public const double BandTail = 0.59;
    public const double BandTailPosition = 0.67;
    public const double BandTailCurve = 2.4;
    public const double BandTailOverflow = 15.0;
    public const double BandAberration = 0.89;
    public const double GlowWidth = 0.65;
    public const double GlowHeight = 1.25;
    public const double RangeWidth = 0.75;
    public const double RangeHeight = 1.0;
    public const double Softness = 1.07;
    public const double GlowSize = 1.0;
    public const double CoreSize = 1.0;
    public const double CeilingHalfWidth = 170.0;
    public const double CeilingHeight = 64.0;
    public const double BorderWidth = 1.0;
    public const double Brightness = 1.15;        // g.brightness for .standard on dark
    public const double Saturation = 1.2;         // ThemePreset(dark).saturation
    public const double HueRange = 24.0;          // ThemePreset(dark).hueRange
    public const double HueDuration = 12.0;       // ThemePreset(dark).hueDuration
    public const double HueBase = 0.0;            // ThemePreset(dark).hueBase
    public const double Strength = 1.0;           // ThemePreset(dark).strength

    // ThemePreset(dark) layer opacities.
    public const double StrokeOpacity = 1.16;
    public const double InnerOpacity = 0.47;
    public const double BloomOpacity = 0.89;
    public const double InnerShadowAlpha = 0.1;

    // Layer parameters from VoiceGlowLayers.swift.
    public const double CornerRadius = 20.0;      // cornerRadius passed by HUDEffects.swift
    public const double HostCapRadius = 28.0;     // the 560x56 capsule the Mac host clips to
    public const double InnerAlpha = 0.46;
    public const double BloomAlpha = 0.9;         // dark theme
    public const double StrokeYOffset = 2.0;
    public const double HighlightAlphaCentre = 0.45;
    public const double HighlightStop1 = 0.30;
    public const double HighlightAlphaMid = 0.14;
    public const double HighlightStop2 = 0.65;

    /// <summary>Gradient fade stop of the lobes, as the upstream CSS fade percentage / 100.</summary>
    public static readonly double LobeFade = Math.Max(40, Math.Min(95, Math.Round(70 * Softness, MidpointRounding.AwayFromZero))) / 100;

    /// <summary>Fade stop of the bloom: the lobe fade plus 2 points, capped at 95.</summary>
    public static readonly double BloomFade = Math.Min(95, LobeFade * 100 + 2) / 100;
}
