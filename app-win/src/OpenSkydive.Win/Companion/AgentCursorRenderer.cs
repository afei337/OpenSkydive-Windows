using System.Numerics;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Brushes;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.Graphics.Canvas.Text;
using Windows.UI;

namespace OpenSkydive.Companion;

/// <summary>
/// Renders the click-through agent cursor (rounded pointer + accent name pill + optional step caption)
/// offscreen with Win2D at the target monitor's exact DPI into premultiplied BGRA pixels.
/// </summary>
internal static class AgentCursorRenderer
{
    public const float DipWidth = 210f;
    public const float DipHeight = 64f;
    public const float TipDipX = 9f;
    public const float TipDipY = 9f;

    public static (byte[] Pixels, int WidthPx, int HeightPx) Render(string agent, string? caption, CursorTint tint, bool dark, uint dpi)
    {
        var scale = Math.Max(1f, dpi / 96f);
        var wPx = (int)Math.Ceiling(DipWidth * scale);
        var hPx = (int)Math.Ceiling(DipHeight * scale);

        var device = CanvasDevice.GetSharedDevice();
        using var target = new CanvasRenderTarget(device, DipWidth, DipHeight, dpi);
        using (var ds = target.CreateDrawingSession())
        {
            ds.Clear(Color.FromArgb(0, 0, 0, 0));
            DrawPointer(ds, tint, dark);
            DrawBadge(ds, agent, tint);
        }
        return (target.GetPixelBytes(), wPx, hPx);
    }

    static ICanvasBrush CreateFillBrush(CanvasDrawingSession ds, CursorTint tint, float x, float y, float w, float h)
    {
        if (tint.Gradient is not { Length: >= 2 } g) return new CanvasSolidColorBrush(ds, tint.Color);
        var stops = new CanvasGradientStop[g.Length];
        for (var i = 0; i < g.Length; i++)
            stops[i] = new CanvasGradientStop { Position = (float)i / (g.Length - 1), Color = g[i] };
        return new CanvasLinearGradientBrush(ds, stops)
        {
            StartPoint = new Vector2(x, y),
            EndPoint = new Vector2(x + w, y + h),
        };
    }

    static void DrawPointer(CanvasDrawingSession ds, CursorTint tint, bool dark)
    {
        const float ox = 6f, oy = 6f, w = 22f, h = 23f;
        static Vector2 Pt(float x, float y) => new(ox + x * w, oy + y * h);

        using var pb = new CanvasPathBuilder(ds);
        pb.BeginFigure(Pt(0.24f, 0.08f));
        pb.AddLine(Pt(0.78f, 0.26f));
        pb.AddCubicBezier(Pt(0.95f, 0.32f), Pt(0.94f, 0.49f), Pt(0.76f, 0.54f));
        pb.AddQuadraticBezier(Pt(0.60f, 0.58f), Pt(0.55f, 0.72f));
        pb.AddCubicBezier(Pt(0.49f, 0.94f), Pt(0.30f, 0.95f), Pt(0.23f, 0.78f));
        pb.AddLine(Pt(0.06f, 0.25f));
        pb.AddCubicBezier(Pt(0.01f, 0.11f), Pt(0.11f, 0.03f), Pt(0.24f, 0.08f));
        pb.EndFigure(CanvasFigureLoop.Closed);
        using var geo = CanvasGeometry.CreatePath(pb);

        // Soft drop shadow
        using var shadowGeo = geo.Transform(Matrix3x2.CreateTranslation(0f, 1.5f));
        ds.FillGeometry(shadowGeo, Color.FromArgb(dark ? (byte)115 : (byte)80, 0, 0, 0));

        var edge = Color.FromArgb(dark ? (byte)158 : (byte)217, 255, 255, 255);
        using var fillBrush = CreateFillBrush(ds, tint, ox, oy, w, h);
        ds.FillGeometry(geo, fillBrush);
        ds.DrawGeometry(geo, edge, 0.75f);
    }

    static void DrawBadge(CanvasDrawingSession ds, string agent, CursorTint tint)
    {
        if (string.IsNullOrWhiteSpace(agent)) return;
        const float bx = 24f, by = 24f, padX = 8f, padY = 3.5f, maxW = 168f;

        using var nameFmt = new CanvasTextFormat
        {
            FontFamily = "Segoe UI Variable Small",
            FontSize = 11f,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            WordWrapping = CanvasWordWrapping.NoWrap,
            TrimmingGranularity = CanvasTextTrimmingGranularity.Character,
        };
        using var nameLayout = new CanvasTextLayout(ds, agent, nameFmt, maxW - padX * 2, 18f);
        var pillW = Math.Min(maxW, Math.Max(36f, (float)nameLayout.LayoutBounds.Width + padX * 2));
        var pillH = (float)nameLayout.LayoutBounds.Height + padY * 2;
        var radius = pillH / 2f;

        ds.FillRoundedRectangle(bx, by + 1.5f, pillW, pillH, radius, radius, Color.FromArgb(72, 0, 0, 0));
        using var pillBrush = CreateFillBrush(ds, tint, bx, by, pillW, pillH);
        ds.FillRoundedRectangle(bx, by, pillW, pillH, radius, radius, pillBrush);
        ds.DrawRoundedRectangle(bx, by, pillW, pillH, radius, radius, Color.FromArgb(72, 255, 255, 255), 0.6f);
        ds.DrawTextLayout(nameLayout, bx + padX, by + padY - 1f, Color.FromArgb(255, 255, 255, 255));
    }
}
