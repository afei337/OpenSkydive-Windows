using Microsoft.Graphics.Canvas.Effects;
using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace OpenSkydive.Design.Glass;

/// <summary>XAML gradient brushes and colour matrices shared by <see cref="GlassSurface"/> rim and sheen layers.</summary>
static class GlassBrushes
{
    public static Matrix5x4 Saturate(float s) => new()
    {
        M11 = 0.213f + 0.787f * s, M12 = 0.213f - 0.213f * s, M13 = 0.213f - 0.213f * s, M14 = 0,
        M21 = 0.715f - 0.715f * s, M22 = 0.715f + 0.285f * s, M23 = 0.715f - 0.715f * s, M24 = 0,
        M31 = 0.072f - 0.072f * s, M32 = 0.072f - 0.072f * s, M33 = 0.072f + 0.928f * s, M34 = 0,
        M41 = 0, M42 = 0, M43 = 0, M44 = 1, M51 = 0, M52 = 0, M53 = 0, M54 = 0,
    };

    public static LinearGradientBrush Edges(Color color, bool vertical) =>
        Gradient(vertical, (color, 0), (color with { A = 0 }, 0.3), (color with { A = 0 }, 0.7), (color, 1));

    public static LinearGradientBrush EdgeGlow(Color top, Color bottom, double height, double depth)
    {
        var f = height > depth * 2 ? depth / height : 0.5;
        return Gradient(true, (top, 0), (top with { A = 0 }, f), (bottom with { A = 0 }, 1 - f), (bottom, 1));
    }

    public static LinearGradientBrush Gradient(bool vertical, params (Color Color, double Offset)[] stops)
    {
        var brush = new LinearGradientBrush
        {
            StartPoint = new Windows.Foundation.Point(0, 0),
            EndPoint = vertical ? new Windows.Foundation.Point(0, 1) : new Windows.Foundation.Point(1, 0),
        };
        foreach (var (color, offset) in stops) brush.GradientStops.Add(new GradientStop { Color = color, Offset = offset });
        return brush;
    }

    public static RadialGradientBrush Radial(Windows.Foundation.Point center, double radiusX, double radiusY, Color color)
    {
        var brush = new RadialGradientBrush { Center = center, GradientOrigin = center, RadiusX = radiusX, RadiusY = radiusY };
        brush.GradientStops.Add(new GradientStop { Color = color, Offset = 0 });
        brush.GradientStops.Add(new GradientStop { Color = color with { A = 0 }, Offset = 0.70 });
        return brush;
    }
}
