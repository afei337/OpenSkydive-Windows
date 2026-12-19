using System;

namespace OpenSkydive.CommandBar.VoiceGlowKit;

/// <summary>
/// Scalar helpers that mirror the GLSL and Swift helpers used by VoiceGlowShaders.metal and VoiceGlowEngine.swift.
/// </summary>
internal static class GlowMath
{
    public static double Clamp01(double v) => Math.Clamp(v, 0, 1);

    public static double Lerp(double a, double b, double t) => a + (b - a) * t;

    /// <summary>GLSL smoothstep.</summary>
    public static double Smoothstep(double e0, double e1, double x)
    {
        double t = Clamp01((x - e0) / (e1 - e0));
        return t * t * (3 - 2 * t);
    }

    /// <summary>Signed distance from (px, py), relative to the centre, to a rounded rectangle.</summary>
    public static double RoundedRectSdf(double px, double py, double halfW, double halfH, double radius)
    {
        double qx = Math.Abs(px) - halfW + radius;
        double qy = Math.Abs(py) - halfH + radius;
        double ox = Math.Max(qx, 0), oy = Math.Max(qy, 0);
        return Math.Sqrt(ox * ox + oy * oy) + Math.Min(Math.Max(qx, qy), 0) - radius;
    }

    /// <summary>Normalised distance from the ellipse centre; 1e6 when a radius is not positive (as in the shader).</summary>
    public static double EllipseDistance(double px, double py, double cx, double cy, double rx, double ry)
    {
        if (rx <= 0 || ry <= 0) return 1e6;
        double dx = (px - cx) / rx, dy = (py - cy) / ry;
        return Math.Sqrt(dx * dx + dy * dy);
    }

    /// <summary>
    /// The ellipse mask: 1 at the centre, 0.5 at <paramref name="mid"/>, 0 at the edge. A negative tail
    /// drops straight to 0; otherwise the tail value sits at 0.85 of the radius.
    /// </summary>
    public static double MaskAlpha(double d, double mid, double tail)
    {
        if (d >= 1) return 0;
        if (d <= mid) return Lerp(1, 0.5, d / Math.Max(mid, 1e-4));
        if (tail < 0) return Lerp(0.5, 0, (d - mid) / Math.Max(1 - mid, 1e-4));
        if (d <= 0.85) return Lerp(0.5, tail, (d - mid) / Math.Max(0.85 - mid, 1e-4));
        return Lerp(tail, 0, (d - 0.85) / 0.15);
    }

    /// <summary>The radius the host actually paints: clamped to half the box (paintedRadius).</summary>
    public static double PaintedRadius(double radius, double w, double h) =>
        Math.Max(0, Math.Min(radius, Math.Min(w / 2, h / 2)));
}
