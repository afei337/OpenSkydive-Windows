using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using Windows.Foundation;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The command bar's dark liquid glass, after macOS <c>darkGlass</c> (Glass.swift: white 0.16 at 0.78 over the
/// live blurred backdrop) and the Mars composer's dark rim: every glass shape in the bar (capsule, status pills,
/// task rows, output and Agent cards, gear and close discs) gets the tint and rim here and is registered, so
/// <see cref="HudBackdrop"/> shows the blurred desktop exactly inside it.
/// </summary>
static class HudGlass
{
    /// <summary>macOS tint over the glass: white 0.16 at 0.78 opacity.</summary>
    public static readonly Color Tint = Color.FromArgb(199, 41, 41, 41);

    static readonly List<(WeakReference<FrameworkElement> Element, double Radius)> registered = [];

    public static Brush TintBrush() => new SolidColorBrush(Tint);

    /// <summary>Dark-glass rim: a 1 DIP edge, light at the top and fading down the sides (Mars composer DarkEdge).</summary>
    public static Brush RimBrush()
    {
        var rim = new LinearGradientBrush { StartPoint = new Point(0.5, 0), EndPoint = new Point(0.5, 1) };
        rim.GradientStops.Add(new GradientStop { Color = Color.FromArgb(64, 255, 255, 255), Offset = 0 });
        rim.GradientStops.Add(new GradientStop { Color = Color.FromArgb(26, 166, 166, 166), Offset = 0.35 });
        rim.GradientStops.Add(new GradientStop { Color = Color.FromArgb(26, 166, 166, 166), Offset = 0.65 });
        rim.GradientStops.Add(new GradientStop { Color = Color.FromArgb(43, 255, 255, 255), Offset = 1 });
        return rim;
    }

    /// <summary>Tints and rims a panel-shaped glass surface and registers it.</summary>
    public static void Dress(Panel host, double radius)
    {
        host.Background = TintBrush();
        if (host is Grid grid) { grid.BorderBrush = RimBrush(); grid.BorderThickness = new Thickness(1); }
        else if (host is StackPanel stack) { stack.BorderBrush = RimBrush(); stack.BorderThickness = new Thickness(1); }
        Register(host, radius);
    }

    /// <summary>Tints and rims a disc (gear, close) and registers it.</summary>
    public static void Dress(Ellipse disc)
    {
        disc.Fill = TintBrush();
        disc.Stroke = RimBrush();
        disc.StrokeThickness = 1;
        Register(disc, disc.Width / 2);
    }

    /// <summary>Registers a glass shape whose look is drawn elsewhere (the capsule's GlassSurface).</summary>
    public static void Register(FrameworkElement element, double radius)
    {
        registered.RemoveAll(r => !r.Element.TryGetTarget(out _));
        registered.Add((new WeakReference<FrameworkElement>(element), radius));
    }

    /// <summary>The registered shapes that are on screen under <paramref name="root"/>, in window pixels.</summary>
    public static List<(Rect Rect, float Radius)> Shapes(UIElement root, double rasterScale)
    {
        var list = new List<(Rect, float)>();
        foreach (var (weak, radius) in registered)
        {
            if (!weak.TryGetTarget(out var el) || el.ActualWidth <= 0 || el.ActualHeight <= 0 || !IsShown(el, root)) continue;
            Rect bounds;
            try { bounds = el.TransformToVisual(root).TransformBounds(new Rect(0, 0, el.ActualWidth, el.ActualHeight)); }
            catch (ArgumentException) { continue; }
            var scale = bounds.Width / el.ActualWidth * rasterScale;
            var px = new Rect(Math.Round(bounds.X * rasterScale), Math.Round(bounds.Y * rasterScale),
                Math.Round(bounds.Width * rasterScale), Math.Round(bounds.Height * rasterScale));
            var r = (float)Math.Min(radius * scale, Math.Min(px.Width, px.Height) / 2);
            list.Add((px, r));
        }
        return list;
    }

    static bool IsShown(FrameworkElement el, UIElement root)
    {
        DependencyObject? node = el;
        while (node is not null)
        {
            if (node is UIElement u && (u.Visibility != Visibility.Visible || u.Opacity <= 0.01)) return false;
            if (ReferenceEquals(node, root)) return true;
            node = VisualTreeHelper.GetParent(node);
        }
        return false;
    }
}
