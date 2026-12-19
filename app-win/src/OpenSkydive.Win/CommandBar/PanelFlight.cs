using System.Numerics;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using OpenSkydive.Design.Motion;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Entrance and exit flight animation for the command bar content visual, respecting Reduce Motion.
/// </summary>
public sealed class PanelFlight
{
    public bool IsLanding { get; private set; }
    public DateTime LandedAt { get; private set; } = DateTime.MinValue;

    public void Launch(FrameworkElement target)
    {
        IsLanding = false;
        var visual = SkydiveMotion.VisualOf(target);
        var w = (float)Math.Max(1, target.ActualWidth);
        var h = (float)Math.Max(1, target.ActualHeight);
        visual.CenterPoint = new Vector3(w / 2f, h / 2f, 0);
        if (!SkydiveMotion.Enabled)
        {
            visual.Opacity = 1;
            visual.Scale = Vector3.One;
            SkydiveMotion.Place(target, Vector3.Zero);
            return;
        }
        visual.Opacity = 0;
        visual.Scale = new Vector3(0.94f, 0.94f, 1f);
        SkydiveMotion.Place(target, new Vector3(0, -10, 0));
        SkydiveMotion.Animate(target, "Opacity", 1f, MotionSpec.EaseOut(0.18f));
        SkydiveMotion.Animate(target, "Scale.X", 1f, SkydiveMotion.MenuOpen);
        SkydiveMotion.Animate(target, "Scale.Y", 1f, SkydiveMotion.MenuOpen);
        SkydiveMotion.Translate(target, Vector3.Zero, SkydiveMotion.MenuOpen);
    }

    public void Land(FrameworkElement target, Action onDone)
    {
        if (IsLanding) return;
        if (!SkydiveMotion.Enabled)
        {
            LandedAt = DateTime.UtcNow;
            onDone();
            return;
        }
        IsLanding = true;
        var visual = SkydiveMotion.VisualOf(target);
        var batch = visual.Compositor.CreateScopedBatch(CompositionBatchTypes.Animation);
        SkydiveMotion.Animate(target, "Opacity", 0f, MotionSpec.EaseOut(0.14f));
        SkydiveMotion.Animate(target, "Scale.X", 0.96f, SkydiveMotion.MenuClose);
        SkydiveMotion.Animate(target, "Scale.Y", 0.96f, SkydiveMotion.MenuClose);
        batch.End();
        batch.Completed += (_, _) =>
        {
            IsLanding = false;
            LandedAt = DateTime.UtcNow;
            onDone();
            visual.Opacity = 1;
            visual.Scale = Vector3.One;
        };
    }
}
