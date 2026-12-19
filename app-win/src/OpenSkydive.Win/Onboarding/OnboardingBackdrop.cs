using System.Numerics;
using Microsoft.Graphics.Canvas.Brushes;
using Microsoft.Graphics.Canvas.Text;
using Microsoft.Graphics.Canvas.UI.Xaml;
using Microsoft.UI.Xaml;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// Win2D animated ASCII glow backdrop matching macOS OnboardingBackdrop.swift (app-shell.md §5, W6):
/// #0B0B0D base, warm flame->ember->peach->#FFF3E6 radial glow band along the bottom whose centre
/// slides per page (0.15, -0.7, 0.45), overlaid with sparse luminous 0/1 glyphs.
/// </summary>
internal sealed class OnboardingBackdrop
{
    private static readonly Color BaseColor = WindowChrome.Hex(0x0B0B0D);
    private static readonly Color Flame = WindowChrome.Hex(0xFD3717);
    private static readonly Color Ember = WindowChrome.Hex(0xFD6C26);
    private static readonly Color Peach = WindowChrome.Hex(0xFDC799);
    private static readonly Color Core = WindowChrome.Hex(0xFFF3E6);
    private static readonly float[] PageCentres = [0.15f, -0.7f, 0.45f];

    private readonly CanvasControl _canvas;
    private readonly CanvasTextFormat _font = new()
    {
        FontFamily = "Consolas",
        FontSize = 16,
        FontWeight = Microsoft.UI.Text.FontWeights.Light
    };
    private float _targetCentre = 0.15f;
    private float _currentCentre = 0.15f;
    private double _elapsed;

    public FrameworkElement Element => _canvas;

    public OnboardingBackdrop()
    {
        _canvas = new CanvasControl
        {
            ClearColor = BaseColor,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            VerticalAlignment = VerticalAlignment.Stretch,
            IsHitTestVisible = false
        };
        _canvas.Draw += OnDraw;
    }

    public void SetPage(int page)
    {
        _targetCentre = PageCentres[Math.Clamp(page, 0, PageCentres.Length - 1)];
        _canvas.Invalidate();
    }

    public void Step(double dt)
    {
        _elapsed += dt;
        _currentCentre += (_targetCentre - _currentCentre) * (float)Math.Min(1.0, dt * 3.5);
        _canvas.Invalidate();
    }

    private void OnDraw(CanvasControl sender, CanvasDrawEventArgs args)
    {
        var ds = args.DrawingSession;
        var w = (float)sender.ActualWidth;
        var h = (float)sender.ActualHeight;
        if (w <= 0 || h <= 0) return;

        var cx = w * (0.5f + _currentCentre * 0.36f);
        var cy = h * 1.06f;
        var rx = w * 0.58f;
        var ry = h * 0.48f;

        var stops = new[]
        {
            new CanvasGradientStop { Position = 0.0f, Color = Color.FromArgb(235, 255, 255, 255) },
            new CanvasGradientStop { Position = 0.16f, Color = Color.FromArgb(210, Core.R, Core.G, Core.B) },
            new CanvasGradientStop { Position = 0.36f, Color = Color.FromArgb(165, Peach.R, Peach.G, Peach.B) },
            new CanvasGradientStop { Position = 0.62f, Color = Color.FromArgb(115, Ember.R, Ember.G, Ember.B) },
            new CanvasGradientStop { Position = 0.84f, Color = Color.FromArgb(56, Flame.R, Flame.G, Flame.B) },
            new CanvasGradientStop { Position = 1.0f, Color = Color.FromArgb(0, Flame.R, Flame.G, Flame.B) }
        };
        using (var rad = new CanvasRadialGradientBrush(sender, stops) { Center = new Vector2(cx, cy), RadiusX = rx, RadiusY = ry })
            ds.FillRectangle(0, h * 0.35f, w, h * 0.65f, rad);

        const float cell = 22f;
        var glowTop = h * 0.42f;
        var cols = (int)(w / cell) + 1;
        var rows = (int)((h - glowTop) / cell) + 1;
        var t = (float)(_elapsed * 0.45);

        for (var r = 0; r < rows; r++)
        {
            var py = glowTop + r * cell;
            var dy = (py - cy) / ry;
            for (var c = 0; c < cols; c++)
            {
                var px = c * cell;
                var dx = (px - cx) / rx;
                var dist = MathF.Sqrt(dx * dx + dy * dy);
                if (dist > 0.98f) continue;

                // Smooth pseudo-random hash at ~80% density (no visible periodic tiling; V4)
                var seed = MathF.Sin(c * 127.1f + r * 311.7f) * 43758.5453f;
                var rand = seed - MathF.Floor(seed);
                if (rand < 0.20f) continue;

                var wave = 0.10f * MathF.Sin(c * 0.45f + t * 1.8f) * MathF.Cos(r * 0.5f - t * 1.3f);
                var intensity = Math.Clamp(MathF.Pow(1.0f - dist, 1.25f) + wave, 0f, 1f);
                if (intensity <= 0.06f) continue;

                var color = SampleRamp(intensity);
                var alpha = (byte)(Math.Clamp(intensity * 0.90f, 0f, 0.94f) * 255);
                var gSeed = MathF.Sin((c + MathF.Floor(t * 2f)) * 269.5f + r * 183.3f) * 17583.3f;
                var glyph = (gSeed - MathF.Floor(gSeed)) > 0.5f ? "1" : "0";
                ds.DrawText(glyph, new Vector2(px + 4, py), Color.FromArgb(alpha, color.R, color.G, color.B), _font);
            }
        }
    }

    private static Color SampleRamp(float v)
    {
        if (v < 0.35f) return Lerp(Flame, Ember, v / 0.35f);
        if (v < 0.72f) return Lerp(Ember, Peach, (v - 0.35f) / 0.37f);
        return Lerp(Peach, Core, (v - 0.72f) / 0.28f);
    }

    private static Color Lerp(Color a, Color b, float t) => Color.FromArgb(
        255,
        (byte)(a.R + (b.R - a.R) * t),
        (byte)(a.G + (b.G - a.G) * t),
        (byte)(a.B + (b.B - a.B) * t));
}
