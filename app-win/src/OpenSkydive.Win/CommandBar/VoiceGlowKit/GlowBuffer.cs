using System;

namespace OpenSkydive.CommandBar.VoiceGlowKit;

/// <summary>
/// The low-resolution canvas the layers are rasterised into: premultiplied RGBA floats, and the BGRA
/// bytes uploaded to the bitmap. One buffer pixel covers about 2 pt, and the bitmap is scaled up with
/// linear filtering. All arrays are reused; they are reallocated only when the size changes.
/// </summary>
internal sealed class GlowBuffer
{
    const double PixelPt = 2.0;

    public int Bw { get; private set; }
    public int Bh { get; private set; }
    /// <summary>Canvas size in points.</summary>
    public double Width { get; private set; }
    public double Height { get; private set; }
    /// <summary>Points per buffer pixel, horizontally and vertically.</summary>
    public double Sx { get; private set; }
    public double Sy { get; private set; }
    /// <summary>True when the last Configure changed the buffer size, so the bitmap must be recreated.</summary>
    public bool Resized { get; private set; }

    /// <summary>Scratch layer for one lobe pass.</summary>
    public float[] Layer { get; private set; } = Array.Empty<float>();
    /// <summary>The halo of the band (blurred separately).</summary>
    public float[] Halo { get; private set; } = Array.Empty<float>();
    /// <summary>The chromatic ridge of the band (blurred separately).</summary>
    public float[] Ridge { get; private set; } = Array.Empty<float>();
    /// <summary>Scratch for the blur passes.</summary>
    public float[] Tmp { get; private set; } = Array.Empty<float>();
    /// <summary>The composited glow, premultiplied RGBA.</summary>
    public float[] Accum { get; private set; } = Array.Empty<float>();
    /// <summary>The composited glow as premultiplied BGRA bytes, ready for CanvasBitmap.</summary>
    public byte[] Bytes { get; private set; } = Array.Empty<byte>();

    /// <summary>Sizes the buffer for a canvas of <paramref name="w"/> by <paramref name="h"/> points.</summary>
    public void Configure(double w, double h)
    {
        int bw = Math.Max(1, (int)Math.Round(w / PixelPt, MidpointRounding.AwayFromZero));
        int bh = Math.Max(1, (int)Math.Round(h / PixelPt, MidpointRounding.AwayFromZero));
        Resized = bw != Bw || bh != Bh;
        Width = w;
        Height = h;
        Sx = w / bw;
        Sy = h / bh;
        if (!Resized) return;

        Bw = bw;
        Bh = bh;
        int n = bw * bh * 4;
        Layer = new float[n];
        Halo = new float[n];
        Ridge = new float[n];
        Tmp = new float[n];
        Accum = new float[n];
        Bytes = new byte[n];
    }

    /// <summary>Clears the composited glow before a frame.</summary>
    public void Clear() => Array.Clear(Accum, 0, Accum.Length);

    /// <summary>Composites a premultiplied layer over the glow (source over), scaled by <paramref name="scale"/>.</summary>
    public void Over(float[] src, double scale)
    {
        float s = (float)scale;
        float[] dst = Accum;
        for (int i = 0; i < dst.Length; i += 4)
        {
            float sa = src[i + 3] * s;
            if (sa <= 0) continue;
            float ia = 1 - sa;
            dst[i] = src[i] * s + dst[i] * ia;
            dst[i + 1] = src[i + 1] * s + dst[i + 1] * ia;
            dst[i + 2] = src[i + 2] * s + dst[i + 2] * ia;
            dst[i + 3] = sa + dst[i + 3] * ia;
        }
    }

    /// <summary>
    /// Clips the glow to the host: the 20 pt layer rounded rectangle and the capsule of
    /// min(28, height/2), each anti-aliased at the buffer pixel centre, then writes BGRA bytes.
    /// </summary>
    public void Pack()
    {
        double r20 = GlowMath.PaintedRadius(GlowTuning.CornerRadius, Width, Height);
        double r28 = GlowMath.PaintedRadius(GlowTuning.HostCapRadius, Width, Height);
        for (int py = 0; py < Bh; py++)
        {
            double y = (py + 0.5) * Sy - Height / 2;
            for (int px = 0; px < Bw; px++)
            {
                double x = (px + 0.5) * Sx - Width / 2;
                double clip = Math.Min(Coverage(x, y, r20), Coverage(x, y, r28));
                int i = (py * Bw + px) * 4;
                Bytes[i] = ToByte(Accum[i + 2] * clip);
                Bytes[i + 1] = ToByte(Accum[i + 1] * clip);
                Bytes[i + 2] = ToByte(Accum[i] * clip);
                Bytes[i + 3] = ToByte(Accum[i + 3] * clip);
            }
        }
    }

    double Coverage(double x, double y, double radius) =>
        1 - GlowMath.Smoothstep(-0.5, 0.5, GlowMath.RoundedRectSdf(x, y, Width / 2, Height / 2, radius));

    static byte ToByte(double v) => (byte)Math.Clamp((int)(v * 255 + 0.5), 0, 255);
}
