using System;

namespace OpenSkydive.CommandBar.VoiceGlowKit;

/// <summary>
/// The CSS filter chain as one 3x3 matrix (upstream VoiceColorMatrix): hue-rotate, then brightness, then
/// saturate, from the W3C Filter Effects formulas. The chain is linear, so it is applied to each colour once.
/// </summary>
internal static class GlowColorMatrix
{
    /// <summary>Writes the row-major matrix for the given hue (degrees), brightness and saturation into <paramref name="o"/>.</summary>
    public static void Compose(double hueDegrees, double brightness, double saturation, double[] o)
    {
        double rad = hueDegrees * Math.PI / 180;
        double c = Math.Cos(rad), s = Math.Sin(rad);
        Span<double> hue = stackalloc double[9];
        hue[0] = (0.213 + c * 0.787 - s * 0.213) * brightness;
        hue[1] = (0.715 - c * 0.715 - s * 0.715) * brightness;
        hue[2] = (0.072 - c * 0.072 + s * 0.928) * brightness;
        hue[3] = (0.213 - c * 0.213 + s * 0.143) * brightness;
        hue[4] = (0.715 + c * 0.285 + s * 0.140) * brightness;
        hue[5] = (0.072 - c * 0.072 - s * 0.283) * brightness;
        hue[6] = (0.213 - c * 0.213 - s * 0.787) * brightness;
        hue[7] = (0.715 - c * 0.715 + s * 0.715) * brightness;
        hue[8] = (0.072 + c * 0.928 + s * 0.072) * brightness;

        Span<double> sat = stackalloc double[9];
        sat[0] = 0.213 + 0.787 * saturation;
        sat[1] = 0.715 - 0.715 * saturation;
        sat[2] = 0.072 - 0.072 * saturation;
        sat[3] = 0.213 - 0.213 * saturation;
        sat[4] = 0.715 + 0.285 * saturation;
        sat[5] = 0.072 - 0.072 * saturation;
        sat[6] = 0.213 - 0.213 * saturation;
        sat[7] = 0.715 - 0.715 * saturation;
        sat[8] = 0.072 + 0.928 * saturation;

        for (int row = 0; row < 3; row++)
        {
            for (int col = 0; col < 3; col++)
            {
                double sum = 0;
                for (int k = 0; k < 3; k++) sum += sat[row * 3 + k] * hue[k * 3 + col];
                o[row * 3 + col] = sum;
            }
        }
    }

    /// <summary>
    /// Applies the matrix to a 0-255 colour and writes the clamped 0-1 result to
    /// <paramref name="dst"/> at <paramref name="offset"/>, as the browser clamps after the chain.
    /// </summary>
    public static void Apply(double[] m, double r255, double g255, double b255, float[] dst, int offset)
    {
        double r = r255 / 255, g = g255 / 255, b = b255 / 255;
        dst[offset] = (float)GlowMath.Clamp01(m[0] * r + m[1] * g + m[2] * b);
        dst[offset + 1] = (float)GlowMath.Clamp01(m[3] * r + m[4] * g + m[5] * b);
        dst[offset + 2] = (float)GlowMath.Clamp01(m[6] * r + m[7] * g + m[8] * b);
    }
}
