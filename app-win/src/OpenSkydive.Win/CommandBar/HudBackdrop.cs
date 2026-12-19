using System.Numerics;
using System.Runtime.InteropServices;
using Microsoft.Graphics.Canvas.Effects;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Media;
using Windows.Foundation;
using WinComp = Windows.UI.Composition;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The command bar window's system backdrop: the desktop behind the window, blurred and saturated like the macOS
/// liquid glass the bar is drawn on, shown only inside the bar's glass shapes (capsule, pills, cards, discs) and
/// transparent everywhere else. XAML's own backdrop brush sees only the window's content, which is empty behind a
/// floating bar, so this runs on the system compositor, whose host backdrop brush samples what DWM draws behind
/// the window. <see cref="SetShapes"/> takes the shapes in window pixels; <see cref="HudGlass"/> collects them.
/// </summary>
sealed class HudBackdrop : SystemBackdrop
{
    [StructLayout(LayoutKind.Sequential)]
    struct DispatcherQueueOptions { public int dwSize, threadType, apartmentType; }

    [DllImport("CoreMessaging.dll")]
    static extern int CreateDispatcherQueueController(DispatcherQueueOptions options, out nint controller);

    /// <summary>Blur on top of DWM's host backdrop and saturation, as the Mars composer glass (16 DIP, 1.5x).</summary>
    const float Blur = 16f, Saturation = 1.5f;

    static nint dispatcherQueueController;
    WinComp.Compositor? compositor;
    WinComp.CompositionEffectFactory? factory;
    WinComp.CompositionEffectBrush? glass;
    WinComp.CompositionMaskBrush? masked;
    WinComp.ShapeVisual? maskShapes;
    WinComp.CompositionVisualSurface? maskSurface;
    WinComp.CompositionSurfaceBrush? maskBrush;
    WinComp.CompositionColorBrush? maskFill;
    ICompositionSupportsSystemBackdrop? target;
    IReadOnlyList<(Rect Rect, float Radius)> shapes = [];
    Vector2 size;

    protected override void OnTargetConnected(ICompositionSupportsSystemBackdrop connectedTarget, XamlRoot xamlRoot)
    {
        if (Windows.System.DispatcherQueue.GetForCurrentThread() is null && dispatcherQueueController == 0)
        {
            var opts = new DispatcherQueueOptions { dwSize = Marshal.SizeOf<DispatcherQueueOptions>(), threadType = 2, apartmentType = 2 };
            CreateDispatcherQueueController(opts, out dispatcherQueueController);
        }
        compositor ??= new WinComp.Compositor();
        target = connectedTarget;
        try
        {
            var blurred = new GaussianBlurEffect
            {
                Source = new WinComp.CompositionEffectSourceParameter("backdrop"),
                BlurAmount = Blur, BorderMode = EffectBorderMode.Hard, Optimization = EffectOptimization.Balanced,
            };
            var saturated = new ColorMatrixEffect { Source = blurred, ColorMatrix = OpenSkydive.Design.Glass.GlassBrushes.Saturate(Saturation), ClampOutput = true };
            factory = compositor.CreateEffectFactory(saturated);
            glass = factory.CreateBrush();
            glass.SetSourceParameter("backdrop", compositor.CreateHostBackdropBrush());

            maskShapes = compositor.CreateShapeVisual();
            maskFill = compositor.CreateColorBrush(Windows.UI.Color.FromArgb(255, 0, 0, 0));
            maskSurface = compositor.CreateVisualSurface();
            maskSurface.SourceVisual = maskShapes;
            maskBrush = compositor.CreateSurfaceBrush(maskSurface);
            maskBrush.Stretch = WinComp.CompositionStretch.None;
            maskBrush.HorizontalAlignmentRatio = 0;
            maskBrush.VerticalAlignmentRatio = 0;
            masked = compositor.CreateMaskBrush();
            masked.Source = glass;
            masked.Mask = maskBrush;
            Rebuild();
            connectedTarget.SystemBackdrop = masked;
        }
        catch
        {
            // No host backdrop (transparency effects off, remote session): fall back to a clear window; the
            // shapes keep their own tinted fill.
            connectedTarget.SystemBackdrop = compositor.CreateColorBrush(Windows.UI.Color.FromArgb(0, 0, 0, 0));
        }
    }

    protected override void OnTargetDisconnected(ICompositionSupportsSystemBackdrop disconnectedTarget)
    {
        disconnectedTarget.SystemBackdrop = null;
        target = null;
        masked?.Dispose(); masked = null;
        glass?.Dispose(); glass = null;
        factory?.Dispose(); factory = null;
        maskBrush?.Dispose(); maskBrush = null;
        maskSurface?.Dispose(); maskSurface = null;
        maskShapes?.Dispose(); maskShapes = null;
        maskFill?.Dispose(); maskFill = null;
    }

    /// <summary>Shows the blurred desktop inside these rounded rectangles (window pixels) of a window of this size.</summary>
    public void SetShapes(IReadOnlyList<(Rect Rect, float Radius)> next, Vector2 windowPixels)
    {
        if (windowPixels == size && next.SequenceEqual(shapes)) return;
        shapes = next;
        size = windowPixels;
        Rebuild();
    }

    void Rebuild()
    {
        if (compositor is null || maskShapes is null || maskSurface is null || maskFill is null) return;
        maskShapes.Shapes.Clear();
        maskShapes.Size = size;
        maskSurface.SourceSize = size;
        foreach (var (rect, radius) in shapes)
        {
            var geometry = compositor.CreateRoundedRectangleGeometry();
            geometry.Offset = new Vector2((float)rect.X, (float)rect.Y);
            geometry.Size = new Vector2((float)rect.Width, (float)rect.Height);
            geometry.CornerRadius = new Vector2(radius);
            var shape = compositor.CreateSpriteShape(geometry);
            shape.FillBrush = maskFill;
            maskShapes.Shapes.Add(shape);
        }
    }
}
