using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>Drawn parts of the onboarding pages: feature glyphs, key chips, headers and buttons.</summary>
public sealed partial class OnboardingWindow
{
    /// <summary>
    /// The pages are laid out at a fixed 1000x688 DIP; a work area smaller than that (a 1080p display at 150 %)
    /// shrinks the whole page to fit instead of cropping its right column and demos.
    /// </summary>
    private static Grid FitToWindow(Grid page)
    {
        var box = new Viewbox { Stretch = Stretch.None, Child = page };
        var host = new Grid { RequestedTheme = ElementTheme.Dark, Background = page.Background, Children = { box } };
        host.SizeChanged += (_, e) =>
        {
            var fit = Math.Min(e.NewSize.Width / PageWidth, e.NewSize.Height / PageHeight);
            box.Stretch = fit < 0.98 ? Stretch.Uniform : Stretch.None;
        };
        return host;
    }

    private static FrameworkElement MakeFeatureGlyph(int kind)
    {
        var host = new Grid { Width = 40, Height = 28, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        if (kind == 0)
        {
            var bars = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 3, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            foreach (var h in new double[] { 7, 15, 22, 15, 7 })
                bars.Children.Add(new Border { Width = 3, Height = h, CornerRadius = new CornerRadius(1.5), Background = new SolidColorBrush(Colors.White), VerticalAlignment = VerticalAlignment.Center });
            host.Children.Add(bars);
        }
        else if (kind == 1)
        {
            var back = new Border { Width = 20, Height = 15, CornerRadius = new CornerRadius(3), BorderBrush = new SolidColorBrush(Color.FromArgb(160, 255, 255, 255)), BorderThickness = new Thickness(1.6), HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 2, 4, 0) };
            var front = new Border { Width = 20, Height = 15, CornerRadius = new CornerRadius(3), Background = new SolidColorBrush(WindowChrome.Hex(0x161618)), BorderBrush = new SolidColorBrush(Colors.White), BorderThickness = new Thickness(1.6), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(6, 0, 0, 2) };
            host.Children.Add(back);
            host.Children.Add(front);
        }
        else
        {
            host.Children.Add(new FontIcon { Glyph = "\uE8B0", FontSize = 22, Foreground = new SolidColorBrush(Colors.White), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center });
        }
        return host;
    }

    private static FrameworkElement MakeKeyChip(string combo)
    {
        var sp = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 3, MinWidth = 104, HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Center };
        foreach (var raw in combo.Split('+', StringSplitOptions.RemoveEmptyEntries))
        {
            var label = raw;
            sp.Children.Add(new Border
            {
                Height = 22,
                MinWidth = 22,
                CornerRadius = new CornerRadius(5),
                Padding = new Thickness(6, 0, 6, 0),
                Background = new SolidColorBrush(Color.FromArgb(36, 255, 255, 255)),
                VerticalAlignment = VerticalAlignment.Center,
                Child = new TextBlock
                {
                    Text = label,
                    FontSize = 12,
                    FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                    Foreground = new SolidColorBrush(Colors.White),
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center
                }
            });
        }
        return sp;
    }

    private static LinearGradientBrush MakeHeadlineBrush()
    {
        var b = new LinearGradientBrush { StartPoint = new Windows.Foundation.Point(0, 0.5), EndPoint = new Windows.Foundation.Point(1, 0.5) };
        b.GradientStops.Add(new GradientStop { Color = Colors.White, Offset = 0 });
        b.GradientStops.Add(new GradientStop { Color = Cream, Offset = 0.55 });
        b.GradientStops.Add(new GradientStop { Color = Peach, Offset = 1 });
        return b;
    }

    private static StackPanel MakeHeader(string title, string subtitle)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 20 };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.png");
        if (File.Exists(iconPath))
            row.Children.Add(new Image { Source = new BitmapImage(new Uri(iconPath)), Width = 64, Height = 64 });

        var text = new StackPanel { Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
        text.Children.Add(new TextBlock { Text = title, FontSize = 44, FontWeight = Microsoft.UI.Text.FontWeights.Bold, Foreground = MakeHeadlineBrush() });
        text.Children.Add(new TextBlock { Text = subtitle, FontSize = 15, Foreground = new SolidColorBrush(Secondary), TextWrapping = TextWrapping.Wrap });
        row.Children.Add(text);
        return row;
    }

    private static Button MakePrimaryButton(string text, bool wide, Action onClick)
    {
        var grad = new LinearGradientBrush { StartPoint = new Windows.Foundation.Point(0, 0.5), EndPoint = new Windows.Foundation.Point(1, 0.5) };
        grad.GradientStops.Add(new GradientStop { Color = Flame, Offset = 0 });
        grad.GradientStops.Add(new GradientStop { Color = Ember, Offset = 1 });

        var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 12 };
        content.Children.Add(new TextBlock { Text = text, FontSize = 19, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold });
        content.Children.Add(new FontIcon { Glyph = "\uE72A", FontSize = 16, VerticalAlignment = VerticalAlignment.Center });

        var btn = new Button
        {
            Content = content,
            Height = 54,
            HorizontalAlignment = wide ? HorizontalAlignment.Stretch : HorizontalAlignment.Right,
            Padding = new Thickness(32, 0, 32, 0),
            CornerRadius = new CornerRadius(27),
            Background = grad,
            Foreground = new SolidColorBrush(Colors.White),
            BorderBrush = new SolidColorBrush(Color.FromArgb(72, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            UseSystemFocusVisuals = false,
            IsTabStop = false
        };
        btn.Click += (_, _) => onClick();
        AutomationProperties.SetName(btn, text);
        return btn;
    }

    /// <summary>
    /// Wraps a drawn control in a bare Button so UI Automation and the keyboard can find and press it by name
    /// (a Border or TextBlock with a pointer handler is invisible to both).
    /// </summary>
    private static Button MakeAccessibleButton(FrameworkElement face, string name, Action onClick)
    {
        var btn = OpenSkydive.Design.Controls.ControlPalette.CreateBareButton();
        btn.Content = face;
        btn.HorizontalAlignment = face.HorizontalAlignment;
        btn.VerticalAlignment = face.VerticalAlignment;
        btn.Margin = face.Margin;
        face.Margin = new Thickness(0);
        AutomationProperties.SetName(btn, name);
        btn.Click += (_, _) => onClick();
        return btn;
    }
}
