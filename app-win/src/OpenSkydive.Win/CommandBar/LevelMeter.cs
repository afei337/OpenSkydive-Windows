using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Six neutral-grey vertical bars on the command bar's right end while listening, pulsing with the
/// microphone RMS level and a gentle idle breath.
/// </summary>
public sealed partial class LevelMeter : StackPanel
{
    static readonly double[] Profile = [0.55, 0.85, 1.0, 0.92, 0.72, 0.50];
    const double BarWidth = 3.5, BarMinHeight = 4, BarMaxHeight = 26;
    readonly Border[] bars = new Border[Profile.Length];
    readonly DateTime origin = DateTime.UtcNow;
    double[] levels = [0.12, 0.12, 0.12, 0.12, 0.12];
    bool hooked;

    public LevelMeter()
    {
        Orientation = Orientation.Horizontal;
        Spacing = 3;
        Height = BarMaxHeight;
        VerticalAlignment = VerticalAlignment.Center;
        IsHitTestVisible = false;

        var brush = new SolidColorBrush(Color.FromArgb(158, 255, 255, 255));
        for (var i = 0; i < bars.Length; i++)
        {
            bars[i] = new Border
            {
                Width = BarWidth,
                Height = BarMinHeight + 4,
                CornerRadius = new CornerRadius(BarWidth / 2),
                Background = brush,
                VerticalAlignment = VerticalAlignment.Center,
            };
            Children.Add(bars[i]);
        }

        Loaded += (_, _) => SetAnimating(Visibility == Visibility.Visible);
        Unloaded += (_, _) => SetAnimating(false);
    }

    public void UpdateLevels(IReadOnlyList<double> next)
    {
        if (next.Count == 0) return;
        if (levels.Length != next.Count) levels = new double[next.Count];
        for (var i = 0; i < next.Count; i++) levels[i] = next[i];
        RenderFrame();
    }

    public void SetAnimating(bool active)
    {
        if (active) RenderFrame();
        if (active && !hooked && IsLoaded)
        {
            CompositionTarget.Rendering += OnRender;
            hooked = true;
        }
        else if (!active && hooked)
        {
            CompositionTarget.Rendering -= OnRender;
            hooked = false;
        }
    }

    void OnRender(object? sender, object e) => RenderFrame();

    void RenderFrame()
    {
        var t = (DateTime.UtcNow - origin).TotalSeconds;
        for (var i = 0; i < bars.Length; i++)
        {
            var sample = levels[Math.Min(levels.Length - 1, i * levels.Length / bars.Length)];
            var loud = Math.Max(0, (sample - 0.12) / 0.88);
            var ripple = 0.5 + 0.5 * Math.Sin(t * 6.0 + i * 1.1);
            var breath = 0.14 + 0.14 * (0.5 + 0.5 * Math.Sin(t * 2.2 + i * 0.8));
            var v = Math.Min(1.0, breath + loud * Profile[i] * (0.7 + 0.3 * ripple));
            bars[i].Height = BarMinHeight + (BarMaxHeight - BarMinHeight) * v;
        }
    }
}
