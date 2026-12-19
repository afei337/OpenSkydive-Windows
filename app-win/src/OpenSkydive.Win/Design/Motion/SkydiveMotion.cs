using System.Numerics;
using System.Runtime.CompilerServices;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Hosting;
using Microsoft.UI.Xaml.Input;
using Windows.UI.ViewManagement;

namespace OpenSkydive.Design.Motion;

/// <summary>
/// A Composition animation spec: a spring (period + damping ratio) or a cubic Bézier curve.
/// </summary>
public sealed record MotionSpec(float Duration, float Bounce = 0, Vector2? Control1 = null, Vector2? Control2 = null)
{
    public bool IsSpring => Control1 is null;

    public static MotionSpec Smooth(float duration) => new(duration);
    public static MotionSpec Spring(float duration, float bounce) => new(duration, bounce);
    public static MotionSpec Curve(float x1, float y1, float x2, float y2, float duration) => new(duration, 0, new(x1, y1), new(x2, y2));
    public static MotionSpec EaseOut(float duration) => Curve(0, 0, 0.58f, 1, duration);
}

/// <summary>
/// Composition motion helpers that respect Windows Animation Effects (Reduce Motion).
/// </summary>
public static partial class SkydiveMotion
{
    static readonly UISettings settings = new();
    static readonly ConditionalWeakTable<UIElement, StrongBox<int>> generations = new();

    public static readonly MotionSpec Step = MotionSpec.Smooth(0.32f);
    public static readonly MotionSpec Mode = MotionSpec.Curve(0.22f, 1, 0.36f, 1, 0.32f);
    public static readonly MotionSpec Focus = MotionSpec.EaseOut(0.2f);
    public static readonly MotionSpec Slot = MotionSpec.Spring(0.3f, 0.2f);
    public static readonly MotionSpec Press = MotionSpec.Spring(0.35f, 0.3f);
    public static readonly MotionSpec CardCover = MotionSpec.Smooth(0.5f);

    public static bool Enabled => settings.AnimationsEnabled && !DebugReduced;

    static readonly bool DebugReduced =
#if DEBUG
        Environment.GetEnvironmentVariable("OPENSKYDIVE_DEBUG_REDUCE_MOTION") == "1";
#else
        false;
#endif

    public static Visual VisualOf(UIElement element) => ElementCompositionPreview.GetElementVisual(element);

    public static void Animate(UIElement element, string property, float to, MotionSpec animation, float delay = 0)
    {
        var visual = VisualOf(element);
        if (!Enabled) { visual.StopAnimation(property); SetScalar(visual, property, to); return; }
        var compositor = visual.Compositor;
        CompositionAnimation built;
        if (animation.IsSpring)
        {
            var spring = compositor.CreateSpringScalarAnimation();
            spring.FinalValue = to;
            spring.Period = TimeSpan.FromSeconds(animation.Duration);
            spring.DampingRatio = 1 - animation.Bounce;
            spring.DelayTime = TimeSpan.FromSeconds(delay);
            built = spring;
        }
        else
        {
            var frames = compositor.CreateScalarKeyFrameAnimation();
            frames.InsertKeyFrame(1, to, Easing(compositor, animation));
            frames.Duration = TimeSpan.FromSeconds(animation.Duration);
            frames.DelayTime = TimeSpan.FromSeconds(delay);
            built = frames;
        }
        visual.StartAnimation(property, built);
    }

    public static void Place(UIElement element, Vector3 translation)
    {
        ElementCompositionPreview.SetIsTranslationEnabled(element, true);
        var visual = VisualOf(element);
        visual.StopAnimation("Translation");
        visual.Properties.InsertVector3("Translation", translation);
    }

    public static void Translate(UIElement element, Vector3 to, MotionSpec animation)
    {
        ElementCompositionPreview.SetIsTranslationEnabled(element, true);
        var visual = VisualOf(element);
        if (!Enabled) { visual.StopAnimation("Translation"); visual.Properties.InsertVector3("Translation", to); return; }
        var compositor = visual.Compositor;
        CompositionAnimation built;
        if (animation.IsSpring)
        {
            var spring = compositor.CreateSpringVector3Animation();
            spring.FinalValue = to;
            spring.Period = TimeSpan.FromSeconds(animation.Duration);
            spring.DampingRatio = 1 - animation.Bounce;
            built = spring;
        }
        else
        {
            var frames = compositor.CreateVector3KeyFrameAnimation();
            frames.InsertKeyFrame(1, to, Easing(compositor, animation));
            frames.Duration = TimeSpan.FromSeconds(animation.Duration);
            built = frames;
        }
        visual.StartAnimation("Translation", built);
    }

    public static void Enter(UIElement element, MotionSpec animation, float offsetY = 12, float offsetX = 0)
    {
        Bump(element);
        element.Visibility = Visibility.Visible;
        ElementCompositionPreview.SetIsTranslationEnabled(element, true);
        var visual = VisualOf(element);
        if (Enabled)
        {
            visual.Opacity = 0;
            visual.Properties.InsertVector3("Translation", new Vector3(offsetX, offsetY, 0));
        }
        Animate(element, "Opacity", 1, animation);
        Translate(element, Vector3.Zero, animation);
    }

    public static void Exit(UIElement element, MotionSpec animation, float offsetY = 12, float offsetX = 0)
    {
        var generation = Bump(element);
        if (!Enabled) { element.Visibility = Visibility.Collapsed; return; }
        var visual = VisualOf(element);
        var batch = visual.Compositor.CreateScopedBatch(CompositionBatchTypes.Animation);
        var fade = MotionSpec.Curve(0.42f, 0, 1, 1, animation.Duration * 0.75f);
        Animate(element, "Opacity", 0, fade);
        Translate(element, new Vector3(offsetX, offsetY, 0), fade);
        batch.End();
        batch.Completed += (_, _) =>
        {
            if (generations.GetOrCreateValue(element).Value == generation) element.Visibility = Visibility.Collapsed;
        };
    }

    public static void AttachPress(FrameworkElement element, float scale = 1.12f)
    {
        void Centre() => VisualOf(element).CenterPoint = new Vector3((float)element.ActualWidth / 2, (float)element.ActualHeight / 2, 0);
        void To(float value)
        {
            Centre();
            Animate(element, "Scale.X", value, Press);
            Animate(element, "Scale.Y", value, Press);
        }
        element.SizeChanged += (_, _) => Centre();
        element.AddHandler(UIElement.PointerPressedEvent, new PointerEventHandler((_, _) => To(scale)), true);
        element.AddHandler(UIElement.PointerReleasedEvent, new PointerEventHandler((_, _) => To(1)), true);
        element.AddHandler(UIElement.PointerCanceledEvent, new PointerEventHandler((_, _) => To(1)), true);
        element.AddHandler(UIElement.PointerCaptureLostEvent, new PointerEventHandler((_, _) => To(1)), true);
        element.AddHandler(UIElement.PointerExitedEvent, new PointerEventHandler((_, _) => To(1)), true);
    }

    static int Bump(UIElement element) => ++generations.GetOrCreateValue(element).Value;

    static CompositionEasingFunction Easing(Compositor compositor, MotionSpec animation) =>
        compositor.CreateCubicBezierEasingFunction(animation.Control1!.Value, animation.Control2!.Value);

    static void SetScalar(Visual visual, string property, float value)
    {
        switch (property)
        {
            case "Opacity": visual.Opacity = value; break;
            case "Scale.X": visual.Scale = visual.Scale with { X = value }; break;
            case "Scale.Y": visual.Scale = visual.Scale with { Y = value }; break;
            case "RotationAngleInDegrees": visual.RotationAngleInDegrees = value; break;
            default: visual.Properties.InsertScalar(property, value); break;
        }
    }
}
