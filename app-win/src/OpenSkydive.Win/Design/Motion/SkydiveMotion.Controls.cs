using System.Numerics;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Input;

namespace OpenSkydive.Design.Motion;

/// <summary>Shared control motion tokens and helpers extending <see cref="SkydiveMotion"/>.</summary>
public static partial class SkydiveMotion
{
    public static readonly MotionSpec Hover = MotionSpec.EaseOut(0.14f);
    public static readonly MotionSpec MenuOpen = MotionSpec.Curve(0.16f, 1f, 0.3f, 1f, 0.32f);
    public static readonly MotionSpec MenuClose = MotionSpec.Curve(0.4f, 0f, 1f, 1f, 0.22f);
    public static readonly MotionSpec TipOpen = MotionSpec.Curve(0.34f, 1.4f, 0.64f, 1f, 0.26f);
    public static readonly MotionSpec TipClose = MotionSpec.Curve(0.42f, 0f, 1f, 1f, 0.12f);
    public static readonly MotionSpec DialogEnter = MotionSpec.Curve(0.2f, 0.8f, 0.2f, 1f, 0.40f);
    public static readonly MotionSpec DialogExit = MotionSpec.EaseOut(0.20f);
    public static readonly MotionSpec SheetEnter = MotionSpec.Curve(0.22f, 1f, 0.36f, 1f, 0.36f);
    public static readonly MotionSpec SheetExit = MotionSpec.Curve(0.4f, 0f, 1f, 1f, 0.24f);
    public static readonly MotionSpec SwitchThumb = MotionSpec.Curve(0.25f, 0.1f, 0.25f, 1f, 0.16f);
    public static readonly MotionSpec TabIndicator = MotionSpec.Spring(0.28f, 0.15f);
    public static readonly MotionSpec SidebarSlide = MotionSpec.Curve(0.25f, 0.46f, 0.45f, 0.94f, 0.30f);

    public static void AnimateAnchoredMenuOpen(FrameworkElement panel, Vector2 fromOffset, float fromScale = 0.38f)
    {
        var visual = VisualOf(panel);
        var w = (float)Math.Max(1, panel.ActualWidth);
        var h = (float)Math.Max(1, panel.ActualHeight);
        visual.CenterPoint = new Vector3(w / 2f, h / 2f, 0);
        if (!Enabled)
        {
            visual.Opacity = 1;
            visual.Scale = Vector3.One;
            Place(panel, Vector3.Zero);
            return;
        }
        visual.Opacity = 0;
        visual.Scale = new Vector3(fromScale, fromScale, 1);
        Place(panel, new Vector3(fromOffset.X, fromOffset.Y, 0));
        Animate(panel, "Opacity", 1, MotionSpec.EaseOut(0.16f));
        Animate(panel, "Scale.X", 1, MenuOpen);
        Animate(panel, "Scale.Y", 1, MenuOpen);
        Translate(panel, Vector3.Zero, MenuOpen);
    }

    public static void AnimateAnchoredMenuClose(FrameworkElement panel, Vector2 toOffset, float toScale, Action onComplete)
    {
        if (!Enabled) { onComplete(); return; }
        var visual = VisualOf(panel);
        var w = (float)Math.Max(1, panel.ActualWidth);
        var h = (float)Math.Max(1, panel.ActualHeight);
        visual.CenterPoint = new Vector3(w / 2f, h / 2f, 0);
        var batch = visual.Compositor.CreateScopedBatch(CompositionBatchTypes.Animation);
        Animate(panel, "Opacity", 0, MotionSpec.Curve(0.4f, 0f, 1f, 1f, 0.14f));
        Animate(panel, "Scale.X", toScale, MenuClose);
        Animate(panel, "Scale.Y", toScale, MenuClose);
        Translate(panel, new Vector3(toOffset.X, toOffset.Y, 0), MenuClose);
        batch.End();
        batch.Completed += (_, _) => onComplete();
    }

    public static void AnimateDialogEnter(FrameworkElement dialog)
    {
        var visual = VisualOf(dialog);
        var w = (float)Math.Max(1, dialog.ActualWidth);
        var h = (float)Math.Max(1, dialog.ActualHeight);
        visual.CenterPoint = new Vector3(w / 2f, h / 2f, 0);
        if (!Enabled) { visual.Opacity = 1; visual.Scale = Vector3.One; return; }
        var compositor = visual.Compositor;
        var ease = compositor.CreateCubicBezierEasingFunction(new Vector2(0.2f, 0.8f), new Vector2(0.2f, 1f));
        var scaleX = compositor.CreateScalarKeyFrameAnimation();
        scaleX.InsertKeyFrame(0f, 1.15f);
        scaleX.InsertKeyFrame(0.7f, 0.99f, ease);
        scaleX.InsertKeyFrame(1f, 1f, ease);
        scaleX.Duration = TimeSpan.FromMilliseconds(400);

        var scaleY = compositor.CreateScalarKeyFrameAnimation();
        scaleY.InsertKeyFrame(0f, 1.15f);
        scaleY.InsertKeyFrame(0.7f, 0.99f, ease);
        scaleY.InsertKeyFrame(1f, 1f, ease);
        scaleY.Duration = TimeSpan.FromMilliseconds(400);

        var opacity = compositor.CreateScalarKeyFrameAnimation();
        opacity.InsertKeyFrame(0f, 0f);
        opacity.InsertKeyFrame(0.7f, 1f, ease);
        opacity.InsertKeyFrame(1f, 1f);
        opacity.Duration = TimeSpan.FromMilliseconds(400);

        visual.StartAnimation("Scale.X", scaleX);
        visual.StartAnimation("Scale.Y", scaleY);
        visual.StartAnimation("Opacity", opacity);
    }

    public static void AnimateDialogExit(FrameworkElement dialog, Action onComplete)
    {
        if (!Enabled) { onComplete(); return; }
        var visual = VisualOf(dialog);
        var batch = visual.Compositor.CreateScopedBatch(CompositionBatchTypes.Animation);
        Animate(dialog, "Opacity", 0, DialogExit);
        batch.End();
        batch.Completed += (_, _) => onComplete();
    }

    public static void AttachInteractivePress(FrameworkElement element, UIElement? glyph = null, float scale = 1.12f)
    {
        void Centre() => VisualOf(element).CenterPoint = new Vector3((float)element.ActualWidth / 2f, (float)element.ActualHeight / 2f, 0);
        void PressDown()
        {
            Centre();
            Animate(element, "Scale.X", scale, Press);
            Animate(element, "Scale.Y", scale, Press);
            if (glyph is not null) Animate(glyph, "Opacity", 0.6f, MotionSpec.EaseOut(0.10f));
        }
        void Release()
        {
            Centre();
            Animate(element, "Scale.X", 1f, Press);
            Animate(element, "Scale.Y", 1f, Press);
            if (glyph is not null) Animate(glyph, "Opacity", 1f, MotionSpec.EaseOut(0.28f));
        }
        element.SizeChanged += (_, _) => Centre();
        element.AddHandler(UIElement.PointerPressedEvent, new PointerEventHandler((_, e) =>
        {
            if (e.GetCurrentPoint(element).Properties.IsLeftButtonPressed) PressDown();
        }), true);
        element.AddHandler(UIElement.PointerReleasedEvent, new PointerEventHandler((_, _) => Release()), true);
        element.AddHandler(UIElement.PointerCanceledEvent, new PointerEventHandler((_, _) => Release()), true);
        element.AddHandler(UIElement.PointerCaptureLostEvent, new PointerEventHandler((_, _) => Release()), true);
        element.AddHandler(UIElement.PointerExitedEvent, new PointerEventHandler((_, _) => Release()), true);
    }
}
