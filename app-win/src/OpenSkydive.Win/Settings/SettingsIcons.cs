using System.Numerics;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Brushes;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.Graphics.Canvas.UI.Xaml;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Win2D vector renderer matching macOS SettingsIcons.swift: rounded gradient tile (r = 0.235 * size),
/// subtle upper rim highlight, and exact white glyphs with destination-out cutouts.
/// </summary>
internal static class SettingsIcons
{
    public static FrameworkElement CreateTile(SettingsPaneId pane, double size)
    {
        var meta = SettingsPanes.Get(pane);
        var canvas = new CanvasControl
        {
            Width = size,
            Height = size,
            ClearColor = Colors.Transparent
        };
        canvas.Draw += (sender, args) => DrawTile(sender, args.DrawingSession, meta, (float)size);
        return canvas;
    }

    private static void DrawTile(ICanvasResourceCreator res, CanvasDrawingSession ds, SettingsPaneMeta meta, float s)
    {
        var r = s * 0.235f;
        using var grad = new CanvasLinearGradientBrush(res, meta.TopColor, meta.BottomColor)
        {
            StartPoint = new Vector2(0, 0),
            EndPoint = new Vector2(0, s)
        };
        ds.FillRoundedRectangle(0, 0, s, s, r, r, grad);

        var rimW = Math.Max(0.5f, s / 64f);
        ds.DrawRoundedRectangle(0, 0.5f, s, s, r, r, Color.FromArgb(72, 255, 255, 255), rimW);

        using var glyphTarget = new CanvasRenderTarget(res, s, s, 96);
        using (var gds = glyphTarget.CreateDrawingSession())
        {
            gds.Clear(Colors.Transparent);
            gds.Transform = Matrix3x2.CreateScale(s, s);
            DrawGlyph(res, gds, meta.Id);
        }
        ds.DrawImage(glyphTarget);
    }

    private static void DrawGlyph(ICanvasResourceCreator res, CanvasDrawingSession ds, SettingsPaneId pane)
    {
        var white = Colors.White;
        using var stroke = new CanvasStrokeStyle { StartCap = CanvasCapStyle.Round, EndCap = CanvasCapStyle.Round, LineJoin = CanvasLineJoin.Round };

        void CutCircle(float x, float y, float rad)
        {
            var prev = ds.Blend;
            ds.Blend = CanvasBlend.Copy;
            ds.FillCircle(x, y, rad, Colors.Transparent);
            ds.Blend = prev;
        }

        switch (pane)
        {
            case SettingsPaneId.Account:
                ds.FillCircle(0.5f, 0.38f, 0.14f, white);
                using (var pb = new CanvasPathBuilder(res))
                {
                    pb.BeginFigure(0.24f, 0.78f);
                    pb.AddCubicBezier(new Vector2(0.26f, 0.52f), new Vector2(0.74f, 0.52f), new Vector2(0.76f, 0.78f));
                    pb.EndFigure(CanvasFigureLoop.Closed);
                    using var geom = CanvasGeometry.CreatePath(pb);
                    ds.FillGeometry(geom, white);
                }
                break;

            case SettingsPaneId.General:
                using (var gear = BuildGear(res, 8, 0.34f, 0.265f))
                    ds.FillGeometry(gear, white);
                CutCircle(0.5f, 0.5f, 0.115f);
                break;

            case SettingsPaneId.Shortcuts:
                ds.DrawRoundedRectangle(0.2f, 0.2f, 0.6f, 0.6f, 0.13f, 0.13f, white, 0.065f, stroke);
                using (var pb = new CanvasPathBuilder(res))
                {
                    pb.BeginFigure(0.37f, 0.55f);
                    pb.AddLine(0.5f, 0.41f);
                    pb.AddLine(0.63f, 0.55f);
                    pb.EndFigure(CanvasFigureLoop.Open);
                    using var geom = CanvasGeometry.CreatePath(pb);
                    ds.DrawGeometry(geom, white, 0.07f, stroke);
                }
                break;

            case SettingsPaneId.Voice:
                float[] heights = [0.2f, 0.42f, 0.58f, 0.42f, 0.2f];
                for (var i = 0; i < heights.Length; i++)
                {
                    var x = 0.24f + i * 0.13f;
                    var h = heights[i];
                    ds.FillRoundedRectangle(x - 0.04f, 0.5f - h / 2f, 0.08f, h, 0.04f, 0.04f, white);
                }
                break;

            case SettingsPaneId.Model:
                using (var s1 = BuildSparkle(res, 0.45f, 0.55f, 0.29f)) ds.FillGeometry(s1, white);
                using (var s2 = BuildSparkle(res, 0.72f, 0.27f, 0.11f)) ds.FillGeometry(s2, white);
                break;

            case SettingsPaneId.Agents:
                var a = new Vector2(0.5f, 0.29f);
                var b = new Vector2(0.29f, 0.69f);
                var c = new Vector2(0.71f, 0.69f);
                ds.DrawLine(a, b, white, 0.055f, stroke);
                ds.DrawLine(b, c, white, 0.055f, stroke);
                ds.DrawLine(c, a, white, 0.055f, stroke);
                foreach (var p in new[] { a, b, c }) ds.FillCircle(p, 0.115f, white);
                foreach (var p in new[] { a, b, c }) CutCircle(p.X, p.Y, 0.045f);
                break;

            case SettingsPaneId.Service:
                foreach (var y in new[] { 0.21f, 0.53f })
                {
                    ds.FillRoundedRectangle(0.19f, y, 0.62f, 0.26f, 0.07f, 0.07f, white);
                    CutCircle(0.68f, y + 0.13f, 0.04f);
                    var prev = ds.Blend;
                    ds.Blend = CanvasBlend.Copy;
                    ds.FillRoundedRectangle(0.28f, y + 0.11f, 0.22f, 0.04f, 0.02f, 0.02f, Colors.Transparent);
                    ds.Blend = prev;
                }
                break;

            case SettingsPaneId.Requirements:
                using (var pb = new CanvasPathBuilder(res))
                {
                    pb.BeginFigure(0.5f, 0.17f);
                    pb.AddCubicBezier(new Vector2(0.6f, 0.25f), new Vector2(0.7f, 0.28f), new Vector2(0.79f, 0.29f));
                    pb.AddCubicBezier(new Vector2(0.8f, 0.58f), new Vector2(0.68f, 0.76f), new Vector2(0.5f, 0.85f));
                    pb.AddCubicBezier(new Vector2(0.32f, 0.76f), new Vector2(0.2f, 0.58f), new Vector2(0.21f, 0.29f));
                    pb.AddCubicBezier(new Vector2(0.3f, 0.28f), new Vector2(0.4f, 0.25f), new Vector2(0.5f, 0.17f));
                    pb.EndFigure(CanvasFigureLoop.Closed);
                    using var shield = CanvasGeometry.CreatePath(pb);
                    ds.FillGeometry(shield, white);
                }
                using (var cb = new CanvasPathBuilder(res))
                {
                    cb.BeginFigure(0.38f, 0.5f);
                    cb.AddLine(0.47f, 0.59f);
                    cb.AddLine(0.63f, 0.41f);
                    cb.EndFigure(CanvasFigureLoop.Open);
                    using var check = CanvasGeometry.CreatePath(cb);
                    var prev = ds.Blend;
                    ds.Blend = CanvasBlend.Copy;
                    ds.DrawGeometry(check, Colors.Transparent, 0.07f, stroke);
                    ds.Blend = prev;
                }
                break;
        }
    }

    private static CanvasGeometry BuildGear(ICanvasResourceCreator res, int teeth, float outer, float root)
    {
        using var pb = new CanvasPathBuilder(res);
        var step = 2f * MathF.PI / teeth;
        static Vector2 Pt(float a, float r) => new(0.5f + r * MathF.Cos(a), 0.5f + r * MathF.Sin(a));
        for (var i = 0; i < teeth; i++)
        {
            var a = i * step;
            var p0 = Pt(a - step * 0.3f, root);
            if (i == 0) pb.BeginFigure(p0);
            else pb.AddLine(p0);
            pb.AddLine(Pt(a - step * 0.17f, outer));
            pb.AddLine(Pt(a + step * 0.17f, outer));
            pb.AddLine(Pt(a + step * 0.3f, root));
            pb.AddLine(Pt(a + step * 0.5f, root));
        }
        pb.EndFigure(CanvasFigureLoop.Closed);
        return CanvasGeometry.CreatePath(pb);
    }

    private static CanvasGeometry BuildSparkle(ICanvasResourceCreator res, float cx, float cy, float r)
    {
        using var pb = new CanvasPathBuilder(res);
        var k = r * 0.12f;
        Vector2[] tips = [new(cx, cy - r), new(cx + r, cy), new(cx, cy + r), new(cx - r, cy)];
        pb.BeginFigure(tips[0]);
        for (var i = 0; i < 4; i++)
        {
            var next = tips[(i + 1) % 4];
            var ctrl = new Vector2(cx + (tips[i].X + next.X - 2 * cx) * k / r, cy + (tips[i].Y + next.Y - 2 * cy) * k / r);
            pb.AddQuadraticBezier(ctrl, next);
        }
        pb.EndFigure(CanvasFigureLoop.Closed);
        return CanvasGeometry.CreatePath(pb);
    }
}
