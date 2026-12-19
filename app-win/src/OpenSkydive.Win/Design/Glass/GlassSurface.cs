using System.Numerics;
using Microsoft.Graphics.Canvas.Effects;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.UI;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Motion;
using Windows.UI;

namespace OpenSkydive.Design.Glass;

/// <summary>
/// Liquid glass surface for Windows: exterior-only drop shadow, Composition backdrop blur/saturation
/// with fill/tint (in-window or desktop host backdrop), appearance sheen, and light/dark specular rims.
/// </summary>
public sealed partial class GlassSurface : Grid
{
    readonly Border shadowHost = Layer(), backdropHost = Layer(), sheen = Layer(), sheenBottom = Layer();
    readonly Border inset = Layer(), hairline = Layer(), sideRim = Layer();
    readonly Compositor compositor;
    readonly SpriteVisual backdrop, shadow;
    readonly ShapeVisual maskShape;
    readonly CompositionRoundedRectangleGeometry clipGeometry, maskGeometry;
    CompositionBrush? currentBackdropBrush;
    CompositionEffectFactory? currentEffectFactory;
    CompositionPathGeometry? shadowClipGeometry;
    GlassFamily family = GlassFamily.Control;
    Color? tint;
    bool interactive;
    bool useHostBackdrop;
    double requestedRadius;
    bool clampingCornerRadius;
    (GlassFamily Family, bool Dark, Color? Tint, double Radius, bool Host, bool Applied) appliedKey;
    (Vector2 Size, float Radius, float ShadowPad) resizedKey;

    public GlassFamily Family { get => family; set { if (family != value) { family = value; Apply(); } } }
    public Color? Tint { get => tint; set { if (tint != value) { tint = value; Apply(); } } }
    public bool UseHostBackdrop { get => useHostBackdrop; set { if (useHostBackdrop != value) { useHostBackdrop = value; Apply(); } } }

    public bool Interactive
    {
        get => interactive;
        set { if (value && !interactive) SkydiveMotion.AttachPress(this); interactive = value; }
    }

    public GlassSurface()
    {
        foreach (var layer in new[] { shadowHost, backdropHost, sheen, sheenBottom, inset, hairline, sideRim })
            Children.Add(layer);
        compositor = ElementCompositionPreview.GetElementVisual(this).Compositor;
        clipGeometry = compositor.CreateRoundedRectangleGeometry();
        backdrop = compositor.CreateSpriteVisual();
        backdrop.RelativeSizeAdjustment = Vector2.One;
        backdrop.Clip = compositor.CreateGeometricClip(clipGeometry);
        ElementCompositionPreview.SetElementChildVisual(backdropHost, backdrop);

        maskGeometry = compositor.CreateRoundedRectangleGeometry();
        maskShape = compositor.CreateShapeVisual();
        var maskSprite = compositor.CreateSpriteShape(maskGeometry);
        maskSprite.FillBrush = compositor.CreateColorBrush(Colors.Black);
        maskShape.Shapes.Add(maskSprite);
        var maskSurface = compositor.CreateVisualSurface();
        maskSurface.SourceVisual = maskShape;
        shadow = compositor.CreateSpriteVisual();
        shadow.RelativeSizeAdjustment = Vector2.One;
        var dropShadow = compositor.CreateDropShadow();
        dropShadow.Mask = compositor.CreateSurfaceBrush(maskSurface);
        shadow.Shadow = dropShadow;
        ElementCompositionPreview.SetElementChildVisual(shadowHost, shadow);

        SizeChanged += (_, _) => Resize();
        ActualThemeChanged += (_, _) => Apply();
        RegisterPropertyChangedCallback(CornerRadiusProperty, (_, _) =>
        {
            if (clampingCornerRadius) return;
            requestedRadius = CornerRadius.TopLeft;
            Resize();
            Apply();
        });
        Loaded += (_, _) => { requestedRadius = Math.Max(requestedRadius, CornerRadius.TopLeft); Apply(force: true); Resize(force: true); };
        Unloaded += (_, _) => DisposeDynamicResources();
    }

    static Border Layer() => new() { IsHitTestVisible = false };
    double PixelSafe(double dip) => Math.Max(dip, 1 / Math.Max(XamlRoot?.RasterizationScale ?? 1, 1));
    bool IsDarkNow() => family == GlassFamily.CommandBar || (IsLoaded ? ActualTheme == ElementTheme.Dark : DesignTheme.IsDarkFor(this));

    void Resize(bool force = false)
    {
        var size = new Vector2((float)ActualWidth, (float)ActualHeight);
        if (size.X <= 0 || size.Y <= 0) return;
        var rawRadius = requestedRadius > 0 ? requestedRadius : CornerRadius.TopLeft;
        var radius = (float)Math.Min(rawRadius, Math.Min(size.X, size.Y) / 2);
        var spec = GlassSpec.For(family, IsDarkNow());
        var pad = spec.Shadow.HasShadow ? MathF.Max(spec.Shadow.Blur * 3.5f + MathF.Abs(spec.Shadow.OffsetY) + 32, 180) : 0;
        var next = (size, radius, pad);
        if (!force && next == resizedKey) return;
        resizedKey = next;

        if (Math.Abs(CornerRadius.TopLeft - radius) > 0.25)
        {
            clampingCornerRadius = true;
            try { CornerRadius = new CornerRadius(radius); } finally { clampingCornerRadius = false; }
        }

        clipGeometry.Size = maskGeometry.Size = size;
        clipGeometry.CornerRadius = maskGeometry.CornerRadius = new Vector2(radius);
        maskShape.Size = size;
        ((CompositionVisualSurface)((CompositionSurfaceBrush)((DropShadow)shadow.Shadow).Mask).Surface).SourceSize = size;
        ApplyClampedRadius(radius);
        if (spec.RimStyle == GlassRimStyle.LightHead && spec.InsetTop is { } glowTop && spec.InsetBottom is { } glowBottom)
            inset.Background = GlassBrushes.EdgeGlow(glowTop, glowBottom, size.Y, depth: 6);
        UpdateShadowExteriorClip(size, radius, pad);
    }

    void ApplyClampedRadius(float radius)
    {
        var clamped = new CornerRadius(radius);
        foreach (var layer in new[] { sheen, sheenBottom, inset, sideRim }) layer.CornerRadius = clamped;
        hairline.CornerRadius = GlassSpec.For(family, IsDarkNow()).RimStyle == GlassRimStyle.RightBorderOnly ? new CornerRadius(0) : clamped;
    }

    void UpdateShadowExteriorClip(Vector2 size, float radius, float pad)
    {
        shadowClipGeometry?.Dispose();
        shadowClipGeometry = null;
        if (pad <= 0) { shadow.Clip = null; return; }
        using var outer = CanvasGeometry.CreateRectangle(null, -pad, -pad, size.X + pad * 2, size.Y + pad * 2);
        using var inner = CanvasGeometry.CreateRoundedRectangle(null, 0, 0, size.X, size.Y, radius, radius);
        using var ring = outer.CombineWith(inner, Matrix3x2.Identity, CanvasGeometryCombine.Exclude);
        shadowClipGeometry = compositor.CreatePathGeometry(new CompositionPath(ring));
        shadow.Clip = compositor.CreateGeometricClip(shadowClipGeometry);
    }

    void Apply(bool force = false)
    {
        var dark = IsDarkNow();
        var key = (family, dark, tint, CornerRadius.TopLeft, useHostBackdrop, true);
        if (!force && key == appliedKey) return;
        appliedKey = key;

        var spec = GlassSpec.For(family, dark);
        DisposeBackdrop();
        currentBackdropBrush = CreateBackdropBrush(spec);
        backdrop.Brush = currentBackdropBrush;

        var dropShadow = (DropShadow)shadow.Shadow;
        shadow.IsVisible = spec.Shadow.HasShadow;
        if (spec.Shadow.HasShadow)
        {
            dropShadow.Color = spec.Shadow.Color;
            dropShadow.BlurRadius = MathF.Min(spec.Shadow.Blur * 0.65f, 48f);
            dropShadow.Opacity = 0.72f;
            dropShadow.Offset = new Vector3(spec.Shadow.OffsetX, spec.Shadow.OffsetY, 0);
        }

        ApplyRimAndSheen(spec);
        var w = (float)ActualWidth;
        var h = (float)ActualHeight;
        if (w > 0 && h > 0) ApplyClampedRadius((float)Math.Min(CornerRadius.TopLeft, Math.Min(w, h) / 2));
        Resize(force: true);
    }

    void ApplyRimAndSheen(GlassSpec spec)
    {
        sheen.Background = sheenBottom.Background = inset.Background = null;
        inset.BorderBrush = hairline.BorderBrush = sideRim.BorderBrush = null;
        inset.BorderThickness = hairline.BorderThickness = sideRim.BorderThickness = new Thickness(0);

        switch (spec.RimStyle)
        {
            case GlassRimStyle.LightHead:
                if (spec.HasTopShade)
                {
                    var topShade = new LinearGradientBrush { MappingMode = BrushMappingMode.Absolute, StartPoint = new(0, 0), EndPoint = new(0, 14) };
                    topShade.GradientStops.Add(new GradientStop { Color = Color.FromArgb(10, 0, 0, 0), Offset = 0 });
                    topShade.GradientStops.Add(new GradientStop { Color = Color.FromArgb(0, 0, 0, 0), Offset = 1 });
                    sheen.Background = topShade;
                }
                hairline.BorderThickness = new Thickness(PixelSafe(0.5));
                hairline.BorderBrush = new SolidColorBrush(spec.Hairline);
                sideRim.BorderThickness = new Thickness(PixelSafe(0.75));
                sideRim.BorderBrush = GlassBrushes.Edges(spec.SideRim, false);
                break;

            case GlassRimStyle.DarkEdge:
                if (spec.SheenTop is { } top && spec.SheenBottom is { } bottom)
                {
                    var mid = spec.SheenMid is { A: > 0 } m ? m : top with { A = 0 };
                    sheen.Background = GlassBrushes.Gradient(true, (top, 0), (top with { A = 0 }, 0.45), (mid, 0.5), (bottom with { A = 0 }, 0.55), (bottom, 1));
                }
                hairline.BorderThickness = new Thickness(1);
                hairline.BorderBrush = GlassBrushes.Gradient(true, (spec.Hairline, 0), (spec.SideRim, 0.35), (spec.SideRim, 0.65), (spec.Reflection, 1));
                if (spec.InsetTop is { } insetTop && spec.InsetBottom is { } insetBottom)
                {
                    inset.BorderThickness = new Thickness(1);
                    inset.BorderBrush = GlassBrushes.Gradient(true,
                        (insetTop, 0), (insetTop with { A = 0 }, 0.08), (insetBottom with { A = 0 }, 0.92), (insetBottom, 1));
                }
                break;

            case GlassRimStyle.AccentCapsule:
                sheen.Background = GlassBrushes.Radial(new(0.5, 0), 0.9, 0.55, spec.SheenTop!.Value);
                sheenBottom.Background = GlassBrushes.Radial(new(0.5, 1), 0.8, 0.40, spec.SheenBottom!.Value);
                hairline.BorderThickness = new Thickness(PixelSafe(0.5));
                hairline.BorderBrush = new SolidColorBrush(spec.Hairline);
                sideRim.BorderThickness = new Thickness(1.25, 0, 1.25, 0);
                sideRim.BorderBrush = new SolidColorBrush(spec.SideRim);
                inset.BorderThickness = new Thickness(0, 1.5, 0, 1.5);
                inset.BorderBrush = GlassBrushes.Gradient(true,
                    (spec.InsetTop!.Value, 0), (spec.InsetTop!.Value with { A = 0 }, 0.25),
                    (spec.InsetBottom!.Value with { A = 0 }, 0.75), (spec.InsetBottom!.Value, 1));
                break;

            case GlassRimStyle.RightBorderOnly:
                hairline.CornerRadius = new CornerRadius(0);
                hairline.BorderThickness = new Thickness(0, 0, 1, 0);
                hairline.BorderBrush = new SolidColorBrush(spec.Hairline);
                break;

            case GlassRimStyle.None:
                break;
        }
    }

    CompositionBrush CreateBackdropBrush(GlassSpec spec)
    {
        if (!spec.UsesBackdrop) return compositor.CreateColorBrush(tint ?? spec.Fill);
        var blurred = new GaussianBlurEffect
        {
            Source = new CompositionEffectSourceParameter("backdrop"),
            BlurAmount = spec.Blur, BorderMode = EffectBorderMode.Hard, Optimization = EffectOptimization.Balanced,
        };
        var saturated = new ColorMatrixEffect { Source = blurred, ColorMatrix = GlassBrushes.Saturate(spec.Saturation), ClampOutput = true };
        var composite = new CompositeEffect { Mode = Microsoft.Graphics.Canvas.CanvasComposite.SourceOver };
        composite.Sources.Add(saturated);
        composite.Sources.Add(new ColorSourceEffect { Color = spec.Fill });
        if (tint is { } color) composite.Sources.Add(new ColorSourceEffect { Color = color });
        currentEffectFactory = compositor.CreateEffectFactory(composite);
        var brush = currentEffectFactory.CreateBrush();
        brush.SetSourceParameter("backdrop", compositor.CreateBackdropBrush());
        return brush;
    }

    void DisposeBackdrop()
    {
        backdrop.Brush = null;
        currentBackdropBrush?.Dispose(); currentBackdropBrush = null;
        currentEffectFactory?.Dispose(); currentEffectFactory = null;
    }

    void DisposeDynamicResources()
    {
        DisposeBackdrop();
        shadow.Clip = null;
        shadowClipGeometry?.Dispose(); shadowClipGeometry = null;
        appliedKey = default; resizedKey = default;
    }
}
