using System.Numerics;
using Microsoft.Graphics.Canvas.Effects;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using OpenSkydive.Design.Glass;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// A frosted-glass layer for the onboarding demo windows: whatever lies behind the window (the other demo
/// window, the backdrop) is blurred and saturated, then tinted, inside the window's rounded corners. Same
/// recipe as GlassSurface.CreateBackdropBrush, sized for a fixed demo window.
/// </summary>
internal static class FrostedBackdrop
{
    /// <summary>A layer of <paramref name="w"/> x <paramref name="h"/> to put under the window's content.</summary>
    public static FrameworkElement Create(double w, double h, double radius, Color tint, float blur = 14f, float saturation = 1.4f)
    {
        var host = new Border { Width = w, Height = h, IsHitTestVisible = false };
        var compositor = ElementCompositionPreview.GetElementVisual(host).Compositor;
        var size = new Vector2((float)w, (float)h);

        var blurred = new GaussianBlurEffect
        {
            Source = new CompositionEffectSourceParameter("backdrop"),
            BlurAmount = blur, BorderMode = EffectBorderMode.Hard, Optimization = EffectOptimization.Balanced,
        };
        var saturated = new ColorMatrixEffect { Source = blurred, ColorMatrix = GlassBrushes.Saturate(saturation), ClampOutput = true };
        var composite = new CompositeEffect { Mode = Microsoft.Graphics.Canvas.CanvasComposite.SourceOver };
        composite.Sources.Add(saturated);
        composite.Sources.Add(new ColorSourceEffect { Color = tint });
        var factory = compositor.CreateEffectFactory(composite);
        var brush = factory.CreateBrush();
        brush.SetSourceParameter("backdrop", compositor.CreateBackdropBrush());

        var clip = compositor.CreateRoundedRectangleGeometry();
        clip.Size = size;
        clip.CornerRadius = new Vector2((float)radius);
        var sprite = compositor.CreateSpriteVisual();
        sprite.Size = size;
        sprite.Brush = brush;
        sprite.Clip = compositor.CreateGeometricClip(clip);
        ElementCompositionPreview.SetElementChildVisual(host, sprite);
        return host;
    }
}
