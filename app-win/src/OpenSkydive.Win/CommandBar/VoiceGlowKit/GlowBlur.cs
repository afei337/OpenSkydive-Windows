using System;

namespace OpenSkydive.CommandBar.VoiceGlowKit;

/// <summary>
/// Gaussian-style blur of premultiplied RGBA by three box passes, the standard fast approximation.
/// Cost is independent of the blur radius. Pixels outside the buffer count as transparent.
/// </summary>
internal static class GlowBlur
{
    /// <summary>Blurs <paramref name="data"/> in place; <paramref name="sigma"/> is in buffer pixels.</summary>
    public static void Box(float[] data, int w, int h, double sigma, float[] tmp)
    {
        if (sigma < 0.3) return;
        Span<int> sizes = stackalloc int[3];
        BoxSizes(sigma, sizes);
        for (int pass = 0; pass < 3; pass++)
        {
            int r = (sizes[pass] - 1) / 2;
            BoxLines(data, tmp, h, w, w * 4, 4, r);   // rows: data -> tmp
            BoxLines(tmp, data, w, h, 4, w * 4, r);   // columns: tmp -> data
        }
    }

    /// <summary>Box widths whose three passes approximate a Gaussian of <paramref name="sigma"/> (odd sizes).</summary>
    static void BoxSizes(double sigma, Span<int> sizes)
    {
        const int n = 3;
        double wIdeal = Math.Sqrt(12 * sigma * sigma / n + 1);
        int wl = (int)Math.Floor(wIdeal);
        if (wl % 2 == 0) wl--;
        int wu = wl + 2;
        double mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4.0 * wl - 4);
        int m = (int)Math.Round(mIdeal, MidpointRounding.AwayFromZero);
        for (int i = 0; i < n; i++) sizes[i] = i < m ? wl : wu;
    }

    /// <summary>
    /// One box pass over <paramref name="lines"/> lines of <paramref name="len"/> pixels. Samples are
    /// <paramref name="step"/> floats apart and lines start <paramref name="lineStride"/> floats apart.
    /// </summary>
    static void BoxLines(float[] src, float[] dst, int lines, int len, int lineStride, int step, int r)
    {
        float inv = 1f / (2 * r + 1);
        int reach = Math.Min(r, len - 1);
        for (int line = 0; line < lines; line++)
        {
            int lb = line * lineStride;
            float s0 = 0, s1 = 0, s2 = 0, s3 = 0;
            for (int k = 0; k <= reach; k++)
            {
                int o = lb + k * step;
                s0 += src[o];
                s1 += src[o + 1];
                s2 += src[o + 2];
                s3 += src[o + 3];
            }
            for (int x = 0; x < len; x++)
            {
                int o = lb + x * step;
                dst[o] = s0 * inv;
                dst[o + 1] = s1 * inv;
                dst[o + 2] = s2 * inv;
                dst[o + 3] = s3 * inv;

                int add = x + r + 1;
                if (add < len)
                {
                    int a = lb + add * step;
                    s0 += src[a];
                    s1 += src[a + 1];
                    s2 += src[a + 2];
                    s3 += src[a + 3];
                }
                int rem = x - r;
                if (rem >= 0)
                {
                    int q = lb + rem * step;
                    s0 -= src[q];
                    s1 -= src[q + 1];
                    s2 -= src[q + 2];
                    s3 -= src[q + 3];
                }
            }
        }
    }
}
