using System;

namespace OpenSkydive.CommandBar.VoiceGlowKit;

/// <summary>
/// Composes one frame of the glow in the order VoiceGlowLayers.swift stacks it: inner light, edge
/// stroke, blurred and masked bloom, then the band's halo and ridge. The result is clipped to the
/// host and packed into the BGRA bytes of <see cref="Bytes"/>.
/// </summary>
internal sealed class GlowRenderer
{
    readonly GlowBuffer buf = new();
    readonly GlowBandLayer band = new();
    readonly float[] lobeRgb = new float[GlowTuning.LobeCount * 3];
    readonly float[] bandRgb = new float[9];   // above, mid, below
    readonly float[] whiteRgb = new float[3];

    public int BufferWidth => buf.Bw;
    public int BufferHeight => buf.Bh;
    public bool Resized => buf.Resized;
    public byte[] Bytes => buf.Bytes;

    /// <summary>Renders <paramref name="f"/> into <see cref="Bytes"/> for a canvas of <paramref name="w"/> by <paramref name="h"/> points.</summary>
    public void Render(GlowFrame f, double w, double h)
    {
        buf.Configure(w, h);
        ApplyColours(f);
        buf.Clear();

        double baseAlpha = f.Presence * f.Glow * GlowTuning.Strength;
        double lobeFade = GlowTuning.LobeFade;

        // Inner light (z1): the 0.9 scale of the lobes, the 0.47 theme opacity.
        GlowLobeLayer.Draw(f, buf, lobeRgb, whiteRgb, buf.Layer, new GlowLobeSpec(
            GlowLobeKind.Inner, GlowTuning.InnerAlpha, GlowTuning.GlowWidth * 0.9, GlowTuning.GlowHeight * 0.9,
            0, lobeFade, Math.Min(1, baseAlpha * GlowTuning.InnerOpacity)));
        buf.Over(buf.Layer, 1);

        // Edge stroke (z2): the 1 pt ring and its highlight, the 1.16 theme opacity.
        GlowLobeLayer.Draw(f, buf, lobeRgb, whiteRgb, buf.Layer, new GlowLobeSpec(
            GlowLobeKind.Stroke, 1, GlowTuning.GlowWidth, GlowTuning.GlowHeight,
            GlowTuning.StrokeYOffset, lobeFade, Math.Min(1, baseAlpha * GlowTuning.StrokeOpacity)));
        buf.Over(buf.Layer, 1);

        // Bloom (z3): the gradients are blurred first (radius 10 pt), then masked and faded (CSS order).
        GlowLobeLayer.Draw(f, buf, lobeRgb, whiteRgb, buf.Layer, new GlowLobeSpec(
            GlowLobeKind.Bloom, GlowTuning.BloomAlpha, GlowTuning.GlowWidth * 1.15, GlowTuning.GlowHeight * 1.5,
            0, GlowTuning.BloomFade, 1));
        GlowBlur.Box(buf.Layer, buf.Bw, buf.Bh, 10 * GlowTuning.GlowSize / buf.Sx, buf.Tmp);
        GlowLobeLayer.ApplyBloomMask(f, buf, buf.Layer, Math.Min(1, baseAlpha * GlowTuning.BloomOpacity));
        buf.Over(buf.Layer, 1);

        // Band (z4): its opacity is the presence times the strength.
        if (band.Draw(f, buf, whiteRgb, bandRgb))
        {
            double bandBlur = 3.5 * GlowTuning.BandWidth / 2;
            double bandScale = f.Presence * GlowTuning.Strength;
            GlowBlur.Box(buf.Halo, buf.Bw, buf.Bh, 3 * bandBlur / buf.Sx, buf.Tmp);
            buf.Over(buf.Halo, bandScale);
            GlowBlur.Box(buf.Ridge, buf.Bw, buf.Bh, bandBlur / buf.Sx, buf.Tmp);
            buf.Over(buf.Ridge, bandScale);
        }

        buf.Pack();
    }

    /// <summary>The lobe, band and white colours after the colour matrix (the mood blend is not used).</summary>
    void ApplyColours(GlowFrame f)
    {
        for (int i = 0; i < GlowTuning.LobeCount; i++)
        {
            GlowColorMatrix.Apply(f.Matrix, GlowTuning.Palette[i * 3], GlowTuning.Palette[i * 3 + 1],
                GlowTuning.Palette[i * 3 + 2], lobeRgb, i * 3);
        }
        GlowColorMatrix.Apply(f.Matrix, 255, 255, 255, whiteRgb, 0);
        GlowColorMatrix.Apply(f.Matrix, GlowTuning.BandAbove[0], GlowTuning.BandAbove[1], GlowTuning.BandAbove[2], bandRgb, 0);
        GlowColorMatrix.Apply(f.Matrix, GlowTuning.BandMid[0], GlowTuning.BandMid[1], GlowTuning.BandMid[2], bandRgb, 3);
        GlowColorMatrix.Apply(f.Matrix, GlowTuning.BandBelow[0], GlowTuning.BandBelow[1], GlowTuning.BandBelow[2], bandRgb, 6);
    }
}
