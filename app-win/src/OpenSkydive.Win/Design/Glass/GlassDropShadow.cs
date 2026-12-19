using System.Numerics;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.UI;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;

namespace OpenSkydive.Design.Glass;

/// <summary>
/// A rounded drop shadow drawn in its own exterior-clipped layer, placed behind a <see cref="GlassSurface"/>.
/// Only the exterior is drawn so the glass backdrop never frosts its own shadow.
/// </summary>
public sealed partial class GlassDropShadow : Grid
{
    readonly Compositor compositor;
    readonly CompositionRoundedRectangleGeometry geometry;
    readonly ShapeVisual maskShape;
    readonly CompositionVisualSurface maskSurface;
    readonly SpriteVisual visual;
    readonly float pad;
    CompositionPathGeometry? clipGeometry;
    float radius;

    public GlassDropShadow(GlassShadow shadow)
    {
        IsHitTestVisible = false;
        compositor = ElementCompositionPreview.GetElementVisual(this).Compositor;
        geometry = compositor.CreateRoundedRectangleGeometry();
        maskShape = compositor.CreateShapeVisual();
        var fill = compositor.CreateSpriteShape(geometry);
        fill.FillBrush = compositor.CreateColorBrush(Colors.Black);
        maskShape.Shapes.Add(fill);
        maskSurface = compositor.CreateVisualSurface();
        maskSurface.SourceVisual = maskShape;

        var drop = compositor.CreateDropShadow();
        drop.Mask = compositor.CreateSurfaceBrush(maskSurface);
        drop.Color = Colors.Black;
        drop.Opacity = shadow.Color.A / 255f;
        drop.BlurRadius = shadow.Blur * 0.65f;
        drop.Offset = new Vector3(shadow.OffsetX, shadow.OffsetY, 0);
        pad = shadow.Blur * 3.5f + MathF.Abs(shadow.OffsetY) + 32;
        visual = compositor.CreateSpriteVisual();
        visual.RelativeSizeAdjustment = Vector2.One;
        visual.Shadow = drop;
        ElementCompositionPreview.SetElementChildVisual(this, visual);
        SizeChanged += (_, _) => Layout();
    }

    public float Radius { get => radius; set { radius = value; Layout(); } }

    void Layout()
    {
        var size = new Vector2((float)ActualWidth, (float)ActualHeight);
        if (size.X <= 0 || size.Y <= 0) return;
        var r = Math.Min(radius, Math.Min(size.X, size.Y) / 2);
        geometry.Size = size;
        geometry.CornerRadius = new Vector2(r);
        maskShape.Size = size;
        maskSurface.SourceSize = size;

        clipGeometry?.Dispose();
        using var outer = CanvasGeometry.CreateRectangle(null, -pad, -pad, size.X + pad * 2, size.Y + pad * 2);
        using var inner = CanvasGeometry.CreateRoundedRectangle(null, 0, 0, size.X, size.Y, r, r);
        using var ring = outer.CombineWith(inner, Matrix3x2.Identity, CanvasGeometryCombine.Exclude);
        clipGeometry = compositor.CreatePathGeometry(new CompositionPath(ring));
        visual.Clip = compositor.CreateGeometricClip(clipGeometry);
    }
}
