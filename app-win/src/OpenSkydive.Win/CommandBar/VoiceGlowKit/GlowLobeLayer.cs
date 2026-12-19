using System;

namespace OpenSkydive.CommandBar.VoiceGlowKit;

/// <summary>Which layer of VoiceGlowShaders.metal a lobe pass reproduces.</summary>
internal enum GlowLobeKind
{
    /// <summary>The 1 pt edge ring, with the white highlight at the centre of the edge.</summary>
    Stroke = 0,
    /// <summary>The inner light: corner fades and the inset shadow.</summary>
    Inner = 1,
    /// <summary>The bloom: gradients only; blurred and masked afterwards.</summary>
    Bloom = 2,
}

/// <summary>
/// One lobe pass. Sw and Sh scale the lobe sizes, YOffset moves the lobes down, FadeStop is the
/// gradient radius as a fraction of the lobe radius and Opacity is the layer opacity.
/// </summary>
internal readonly record struct GlowLobeSpec(
    GlowLobeKind Kind, double Alpha, double Sw, double Sh, double YOffset, double FadeStop, double Opacity);

/// <summary>
/// CPU form of voiceGlowLayer (VoiceGlowShaders.metal) for the three lobe layers. Each pixel is
/// evaluated at its centre, in points, so the geometry matches the shader's formulas.
/// </summary>
internal static class GlowLobeLayer
{
    /// <summary>
    /// Rasterises one layer into <paramref name="dst"/> (premultiplied RGBA, cleared first).
    /// <paramref name="lobeRgb"/> holds the seven lobe colours after the colour matrix, and
    /// <paramref name="whiteRgb"/> the matrix-applied white used by the highlight and the shadow.
    /// </summary>
    public static void Draw(GlowFrame f, GlowBuffer buf, float[] lobeRgb, float[] whiteRgb, float[] dst, GlowLobeSpec spec)
    {
        double w = buf.Width, h = buf.Height;
        int n = GlowTuning.LobeCount;
        Span<double> cx = stackalloc double[n];
        Span<double> cy = stackalloc double[n];
        Span<double> rx = stackalloc double[n];
        Span<double> ry = stackalloc double[n];
        for (int i = 0; i < n; i++)
        {
            rx[i] = Math.Round(GlowTuning.LobeW[i] * spec.Sw, MidpointRounding.AwayFromZero) * f.W;
            ry[i] = Math.Round(GlowTuning.LobeH[i] * spec.Sh, MidpointRounding.AwayFromZero) * f.H * f.LobeL[i];
            cx[i] = w / 2 + f.LobeX[i] * f.W;
            cy[i] = h + spec.YOffset;
        }

        bool bloom = spec.Kind == GlowLobeKind.Bloom;
        bool inner = spec.Kind == GlowLobeKind.Inner;
        bool stroke = spec.Kind == GlowLobeKind.Stroke;
        double radius = GlowMath.PaintedRadius(GlowTuning.CornerRadius, w, h);
        double innerRadius = Math.Max(radius - GlowTuning.BorderWidth, 0);
        // edgeMask(170, 64, mid: 0.45, tail): the inner light tails at 0.3, the stroke drops to 0.
        double maskTail = inner ? 0.3 : -1;
        double maskRx = GlowTuning.CeilingHalfWidth * GlowTuning.RangeWidth * f.W;
        double maskRy = GlowTuning.CeilingHeight * GlowTuning.RangeHeight * f.H + f.Lift;
        double fade = spec.FadeStop;

        Array.Clear(dst, 0, dst.Length);
        for (int py = 0; py < buf.Bh; py++)
        {
            double y = (py + 0.5) * buf.Sy;
            for (int px = 0; px < buf.Bw; px++)
            {
                double x = (px + 0.5) * buf.Sx;
                double relX = x - w / 2, relY = y - h / 2;
                double geom = 1, mask = 1, outerSdf = 0;

                if (!bloom)
                {
                    outerSdf = GlowMath.RoundedRectSdf(relX, relY, w / 2, h / 2, radius);
                    double outerCov = 1 - GlowMath.Smoothstep(-0.5, 0.5, outerSdf);
                    if (stroke)
                    {
                        double innerSdf = GlowMath.RoundedRectSdf(relX, relY,
                            w / 2 - GlowTuning.BorderWidth, h / 2 - GlowTuning.BorderWidth, innerRadius);
                        double innerCov = 1 - GlowMath.Smoothstep(-0.5, 0.5, innerSdf);
                        geom = Math.Max(outerCov - innerCov, 0);
                    }
                    else
                    {
                        // Inner light: the top and bottom fades (28 pt) united with the left and right fades.
                        const double cornerFade = 28.0;
                        double v = Math.Max(Math.Max(0, 1 - y / cornerFade), Math.Max(0, 1 - (h - y) / cornerFade));
                        double hz = Math.Max(Math.Max(0, 1 - x / cornerFade), Math.Max(0, 1 - (w - x) / cornerFade));
                        geom = outerCov * (v + hz * (1 - v));
                    }
                    mask = GlowMath.MaskAlpha(GlowMath.EllipseDistance(x, y, w / 2, h, maskRx, maskRy), 0.45, maskTail);
                    if (geom * mask <= 0) continue;
                }

                // Lobes, first on top: composite from the last lobe back to the first.
                double cr = 0, cg = 0, cb = 0, ca = 0;
                for (int i = n - 1; i >= 0; i--)
                {
                    double d = GlowMath.EllipseDistance(x, y, cx[i], cy[i], rx[i], ry[i]);
                    double a = spec.Alpha * Math.Max(0, 1 - d / fade);
                    if (a <= 0) continue;
                    cr = lobeRgb[i * 3] * a + cr * (1 - a);
                    cg = lobeRgb[i * 3 + 1] * a + cg * (1 - a);
                    cb = lobeRgb[i * 3 + 2] * a + cb * (1 - a);
                    ca = a + ca * (1 - a);
                }

                if (stroke)
                {
                    // The white highlight at the centre of the edge (dark theme).
                    double hd = GlowMath.EllipseDistance(x, y, w / 2, h + 2,
                        30 * GlowTuning.CoreSize * f.W, 30 * GlowTuning.CoreSize * f.H);
                    double ha = hd <= GlowTuning.HighlightStop1
                        ? GlowMath.Lerp(GlowTuning.HighlightAlphaCentre, GlowTuning.HighlightAlphaMid, hd / GlowTuning.HighlightStop1)
                        : (hd < GlowTuning.HighlightStop2
                            ? GlowMath.Lerp(GlowTuning.HighlightAlphaMid, 0,
                                (hd - GlowTuning.HighlightStop1) / (GlowTuning.HighlightStop2 - GlowTuning.HighlightStop1))
                            : 0);
                    if (ha > 0)
                    {
                        cr = whiteRgb[0] * ha + cr * (1 - ha);
                        cg = whiteRgb[1] * ha + cg * (1 - ha);
                        cb = whiteRgb[2] * ha + cb * (1 - ha);
                        ca = ha + ca * (1 - ha);
                    }
                }

                if (inner)
                {
                    // box-shadow: inset 0 0 9 pt 1 pt, full at the edge and gone about 9 pt in.
                    double e = -outerSdf;
                    double s = GlowTuning.InnerShadowAlpha * (1 - GlowMath.Smoothstep(1 - 9, 1 + 9, e));
                    cr = whiteRgb[0] * s + cr * (1 - s);
                    cg = whiteRgb[1] * s + cg * (1 - s);
                    cb = whiteRgb[2] * s + cb * (1 - s);
                    ca = s + ca * (1 - s);
                }

                double k = geom * mask * spec.Opacity;
                int o = (py * buf.Bw + px) * 4;
                dst[o] = (float)(cr * k);
                dst[o + 1] = (float)(cg * k);
                dst[o + 2] = (float)(cb * k);
                dst[o + 3] = (float)(ca * k);
            }
        }
    }

    /// <summary>
    /// The bloom's own mask (edgeMask(200, 130, mid: 0.35, tail: -1)), applied after its blur, with its opacity.
    /// </summary>
    public static void ApplyBloomMask(GlowFrame f, GlowBuffer buf, float[] layer, double opacity)
    {
        double w = buf.Width, h = buf.Height;
        double rx = 200 * GlowTuning.RangeWidth * f.W;
        double ry = 130 * GlowTuning.RangeHeight * f.H + f.Lift;
        for (int py = 0; py < buf.Bh; py++)
        {
            double y = (py + 0.5) * buf.Sy;
            for (int px = 0; px < buf.Bw; px++)
            {
                double x = (px + 0.5) * buf.Sx;
                double m = GlowMath.MaskAlpha(GlowMath.EllipseDistance(x, y, w / 2, h, rx, ry), 0.35, -1) * opacity;
                int o = (py * buf.Bw + px) * 4;
                layer[o] *= (float)m;
                layer[o + 1] *= (float)m;
                layer[o + 2] *= (float)m;
                layer[o + 3] *= (float)m;
            }
        }
    }
}
