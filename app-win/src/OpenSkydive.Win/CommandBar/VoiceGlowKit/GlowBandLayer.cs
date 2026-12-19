using System;

namespace OpenSkydive.CommandBar.VoiceGlowKit;

/// <summary>
/// The band (upstream VoiceGlowBand.swift): an organic bell along the glow's ceiling, with a wide
/// halo and a ridge of red, green and blue fringes around a white core. The line is a graph over x,
/// so each buffer pixel takes its distance to the nearest segment within a short window.
/// </summary>
internal sealed class GlowBandLayer
{
    const int Samples = 56;
    const double FadeStop = 0.015;
    static readonly double[] RampWidth = { 1, 0.72, 0.46, 0.22 };
    static readonly double[] RampAlpha = { 0.16, 0.2, 0.26, 0.34 };

    readonly double[] xs = new double[Samples + 1];
    readonly double[] ys = new double[Samples + 1];
    double x0, x1, step;

    /// <summary>
    /// Fills <paramref name="buf"/>.Halo and .Ridge (premultiplied, cleared here) for the frame.
    /// Returns false, with both layers empty, when the band is too faint to draw.
    /// </summary>
    public bool Draw(GlowFrame f, GlowBuffer buf, float[] whiteRgb, float[] bandRgb)
    {
        Array.Clear(buf.Halo, 0, buf.Halo.Length);
        Array.Clear(buf.Ridge, 0, buf.Ridge.Length);
        double alpha = Math.Min(1, 0.6 * GlowTuning.BandStrength * f.BendA);
        if (alpha < 0.005) return false;

        Build(f, buf.Width, buf.Height);
        double bw = GlowTuning.BandWidth * (1 + 0.35 * f.Level);
        double split = GlowTuning.BandAberration * (0.35 + 0.65 * f.Level);
        double dy = 4 + 12 * split;
        double dx = 4 * split;
        double baseAlpha = 0.42 * alpha;   // dark theme
        double thickness = 14 * bw;
        double haloHalf = thickness * 2.2 / 2;
        double reach = haloHalf + 2;

        DrawHalo(buf, whiteRgb, baseAlpha, haloHalf, reach);
        DrawRidge(buf, whiteRgb, bandRgb, baseAlpha, thickness, dx, dy, reach);
        return true;
    }

    /// <summary>The band line: a bell from the centre, with tails that rise toward the edges.</summary>
    void Build(GlowFrame f, double w, double h)
    {
        double over = GlowTuning.BandTailOverflow;
        x0 = -over;
        x1 = w + over;
        step = (x1 - x0) / Samples;
        double centre = w / 2;
        double half = GlowTuning.CeilingHalfWidth * GlowTuning.RangeWidth * f.W;   // maskWidth 1 at rest
        double apex = Math.Min(h * 0.82,
            (GlowTuning.CeilingHeight * GlowTuning.RangeHeight * f.H + f.Lift) * GlowTuning.BandPosition);
        double baseY = h - GlowTuning.BandOffset;
        for (int i = 0; i <= Samples; i++)
        {
            double x = x0 + (x1 - x0) * i / Samples;
            double t = Math.Clamp((x - centre) / Math.Max(1, half), -1, 1);
            double edge = (x < centre ? centre : w - centre) + over;
            double y = Bell(t, GlowTuning.BandCurve, GlowTuning.BandSpread, GlowTuning.BandSkew)
                + TailLift(Math.Abs(x - centre), edge, GlowTuning.BandTail,
                    GlowTuning.BandTailPosition, GlowTuning.BandTailCurve);
            xs[i] = x;
            ys[i] = baseY - apex * y;
        }
    }

    /// <summary>exp(-(|t| / sigma)^p), 1 at the centre and exactly 0 at the ends.</summary>
    static double Bell(double t, double p, double sigma, double skew)
    {
        double side = t < 0 ? 1 - skew : 1 + skew;
        double s = Math.Max(0.05, sigma * side);
        double v = Math.Exp(-Math.Pow(Math.Abs(t) / s, p));
        double tail = Math.Exp(-Math.Pow(1 / s, p));
        return Math.Max(0, (v - tail) / (1 - tail));
    }

    /// <summary>The ends rise again toward the corners.</summary>
    static double TailLift(double dist, double edge, double lift, double position, double curve)
    {
        if (lift <= 0 || edge <= 0) return 0;
        double start = edge * Math.Clamp(position, 0, 0.98);
        if (dist <= start) return 0;
        double u = Math.Min(1, (dist - start) / Math.Max(1, edge - start));
        return lift * Math.Pow(u, Math.Max(0.5, curve));
    }

    /// <summary>Horizontal fade of the stroke: clear at both ends, full between the 1.5% stops.</summary>
    double Envelope(double x)
    {
        double u = (x - x0) / (x1 - x0);
        if (u <= 0 || u >= 1) return 0;
        if (u < FadeStop) return u / FadeStop;
        if (u > 1 - FadeStop) return (1 - u) / FadeStop;
        return 1;
    }

    /// <summary>Distance from (qx, qy) to the band line, using only the segments near qx.</summary>
    double MinDistance(double qx, double qy, double reach)
    {
        double lo = (qx - reach - x0) / step, hi = (qx + reach - x0) / step;
        int i0 = Math.Clamp((int)Math.Floor(lo) - 1, 0, Samples - 1);
        int i1 = Math.Clamp((int)Math.Ceiling(hi) + 1, 1, Samples);
        double best = double.MaxValue;
        for (int j = i0; j < i1; j++)
        {
            double ax = xs[j], ay = ys[j];
            double vx = xs[j + 1] - ax, vy = ys[j + 1] - ay;
            double wx = qx - ax, wy = qy - ay;
            double len2 = vx * vx + vy * vy;
            double t = len2 > 0 ? Math.Clamp((wx * vx + wy * vy) / len2, 0, 1) : 0;
            double dx = wx - t * vx, dy = wy - t * vy;
            double d2 = dx * dx + dy * dy;
            if (d2 < best) best = d2;
        }
        return Math.Sqrt(best);
    }

    /// <summary>The halo: a stroke 2.2 times the ridge width, at 30% of the band alpha.</summary>
    void DrawHalo(GlowBuffer buf, float[] whiteRgb, double baseAlpha, double halfWidth, double reach)
    {
        float[] dst = buf.Halo;
        double haloAlpha = baseAlpha * 0.3;
        for (int py = 0; py < buf.Bh; py++)
        {
            double y = (py + 0.5) * buf.Sy;
            for (int px = 0; px < buf.Bw; px++)
            {
                double x = (px + 0.5) * buf.Sx;
                double env = Envelope(x);
                if (env <= 0) continue;
                double cov = GlowMath.Clamp01(halfWidth + 0.5 - MinDistance(x, y, reach));
                double a = haloAlpha * env * cov;
                if (a <= 0) continue;
                int o = (py * buf.Bw + px) * 4;
                dst[o] = (float)(whiteRgb[0] * a);
                dst[o + 1] = (float)(whiteRgb[1] * a);
                dst[o + 2] = (float)(whiteRgb[2] * a);
                dst[o + 3] = (float)a;
            }
        }
    }

    /// <summary>
    /// The ridge: four copies of the line shifted apart (red above, green between, blue below, white core),
    /// each stroked in four widths, composited in the Mac's order.
    /// </summary>
    void DrawRidge(GlowBuffer buf, float[] whiteRgb, float[] bandRgb, double baseAlpha,
        double thickness, double dx, double dy, double reach)
    {
        Span<double> ox = stackalloc double[4] { dx, dx * 0.35, -dx, 0 };
        Span<double> oy = stackalloc double[4] { -dy, -dy * 0.35, dy, 0 };
        Span<double> ra = stackalloc double[4] { 1, 0.55, 1, 0.9 };
        Span<double> halfWidth = stackalloc double[4];
        for (int k = 0; k < 4; k++) halfWidth[k] = Math.Max(0.6, thickness * RampWidth[k]) / 2;

        float[] dst = buf.Ridge;
        for (int py = 0; py < buf.Bh; py++)
        {
            double y = (py + 0.5) * buf.Sy;
            for (int px = 0; px < buf.Bw; px++)
            {
                double x = (px + 0.5) * buf.Sx;
                double env = Envelope(x);
                if (env <= 0) continue;

                double cr = 0, cg = 0, cb = 0, ca = 0;
                for (int r = 0; r < 4; r++)
                {
                    float[] src = r switch { 0 => bandRgb, 1 => bandRgb, 2 => bandRgb, _ => whiteRgb };
                    int so = r switch { 0 => 0, 1 => 3, 2 => 6, _ => 0 };
                    double d = MinDistance(x - ox[r], y - oy[r], reach);
                    for (int k = 0; k < 4; k++)
                    {
                        double a = baseAlpha * ra[r] * RampAlpha[k] * env * GlowMath.Clamp01(halfWidth[k] + 0.5 - d);
                        if (a <= 0) continue;
                        cr = src[so] * a + cr * (1 - a);
                        cg = src[so + 1] * a + cg * (1 - a);
                        cb = src[so + 2] * a + cb * (1 - a);
                        ca = a + ca * (1 - a);
                    }
                }

                int o = (py * buf.Bw + px) * 4;
                dst[o] = (float)cr;
                dst[o + 1] = (float)cg;
                dst[o + 2] = (float)cb;
                dst[o + 3] = (float)ca;
            }
        }
    }
}
