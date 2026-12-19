using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.UI.Xaml.Shapes;
using OpenSkydive.Win.Shell;
using Windows.Foundation;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

/// <summary>Lays its children out left to right and starts a new line when the next one does not fit (macOS WrapLayout).</summary>
internal sealed partial class WrapPanel : Panel
{
    public double Spacing { get; set; } = 6;

    protected override Size MeasureOverride(Size available)
    {
        double x = 0, y = 0, line = 0, widest = 0;
        foreach (var c in Children)
        {
            c.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
            var s = c.DesiredSize;
            if (x > 0 && x + s.Width > available.Width) { y += line + Spacing; x = 0; line = 0; }
            x += s.Width + Spacing;
            line = Math.Max(line, s.Height);
            widest = Math.Max(widest, x - Spacing);
        }
        return new Size(double.IsInfinity(available.Width) ? widest : Math.Min(widest, available.Width), y + line);
    }

    protected override Size ArrangeOverride(Size final)
    {
        double x = 0, y = 0, line = 0;
        foreach (var c in Children)
        {
            var s = c.DesiredSize;
            if (x > 0 && x + s.Width > final.Width) { y += line + Spacing; x = 0; line = 0; }
            c.Arrange(new Rect(x, y, s.Width, s.Height));
            x += s.Width + Spacing;
            line = Math.Max(line, s.Height);
        }
        return final;
    }
}

/// <summary>Small pieces of Settings &gt; Voice: brand tiles, chips, glyphs and bold-aware text (macOS VoiceModelCards.swift).</summary>
internal static class VoiceParts
{
    public static readonly Color Accent = WindowChrome.Hex(0x0A84FF);

    /// <summary>The white rounded tile with the model maker's mark (Assets/Brands, see NOTICE.md), or a drawn symbol.</summary>
    public static Border BrandTile(string? brand, UIElement? symbol = null)
    {
        UIElement inner;
        var path = brand is null ? null : System.IO.Path.Combine(AppContext.BaseDirectory, "Assets", "Brands", brand + ".png");
        if (path is not null && File.Exists(path))
            inner = new Border
            {
                CornerRadius = new CornerRadius(8),
                Margin = new Thickness(5),
                Child = new Image { Source = new BitmapImage(new Uri(path)), Stretch = Stretch.Uniform },
            };
        else inner = symbol ?? Waveform(Colors.Black, 22);
        return new Border
        {
            Width = 46,
            Height = 46,
            CornerRadius = new CornerRadius(11),
            Background = new SolidColorBrush(Colors.White),
            BorderBrush = new SolidColorBrush(Color.FromArgb(20, 0, 0, 0)),
            BorderThickness = new Thickness(1),
            VerticalAlignment = VerticalAlignment.Top,
            Child = inner,
        };
    }

    /// <summary>The four-pane window mark for Windows speech recognition, drawn (no Microsoft asset).</summary>
    public static UIElement WindowsMark()
    {
        var g = new Grid { Width = 22, Height = 22, RowSpacing = 2, ColumnSpacing = 2, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        g.RowDefinitions.Add(new RowDefinition()); g.RowDefinitions.Add(new RowDefinition());
        g.ColumnDefinitions.Add(new ColumnDefinition()); g.ColumnDefinitions.Add(new ColumnDefinition());
        for (var i = 0; i < 4; i++)
        {
            var r = new Rectangle { Fill = new SolidColorBrush(Colors.Black) };
            Grid.SetRow(r, i / 2); Grid.SetColumn(r, i % 2);
            g.Children.Add(r);
        }
        return g;
    }

    public static UIElement Glyph(string glyph, double size = 22) => new FontIcon
    {
        Glyph = glyph, FontSize = size, Foreground = new SolidColorBrush(Colors.Black),
        HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center,
    };

    public static UIElement Waveform(Color color, double height)
    {
        var s = new StackPanel { Orientation = Orientation.Horizontal, Spacing = height / 8, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        foreach (var f in new[] { 0.35, 0.7, 1.0, 0.7, 0.35 })
            s.Children.Add(new Border { Width = Math.Max(1.5, height / 10), Height = height * f, CornerRadius = new CornerRadius(1), Background = new SolidColorBrush(color), VerticalAlignment = VerticalAlignment.Center });
        return s;
    }

    /// <summary>A chip symbol: a Segoe Fluent glyph, or a drawn one for marks the font lacks ("scope", "quote").</summary>
    public static UIElement ChipIcon(string symbol, Color color, double size = 11)
    {
        var brush = new SolidColorBrush(color);
        switch (symbol)
        {
            case "scope":
                var g = new Grid { Width = size, Height = size, VerticalAlignment = VerticalAlignment.Center };
                g.Children.Add(new Ellipse { Stroke = brush, StrokeThickness = 1.2 });
                g.Children.Add(new Ellipse { Width = size * 0.3, Height = size * 0.3, Fill = brush });
                return g;
            case "quote":
                return new TextBlock { Text = "\u201C", FontSize = size + 5, LineHeight = size, Foreground = brush, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 0, -5) };
            case "waveform":
                return Waveform(color, size);
            default:
                return new FontIcon { Glyph = symbol, FontSize = size, Foreground = brush, VerticalAlignment = VerticalAlignment.Center };
        }
    }

    /// <summary>A capsule chip: symbol, label and, for accuracy and speed, five dots.</summary>
    public static Border Chip(string symbol, string label, int? dots = null)
    {
        var fg = WindowChrome.TextSecondary;
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4 };
        row.Children.Add(ChipIcon(symbol, fg));
        row.Children.Add(new TextBlock { Text = label, FontSize = 11, Foreground = new SolidColorBrush(fg), VerticalAlignment = VerticalAlignment.Center });
        if (dots is { } n)
        {
            var d = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 2, VerticalAlignment = VerticalAlignment.Center };
            for (var i = 0; i < 5; i++)
                d.Children.Add(new Ellipse { Width = 5, Height = 5, Fill = new SolidColorBrush(fg), Opacity = i < n ? 0.9 : 0.25 });
            row.Children.Add(d);
        }
        return new Border
        {
            Child = row,
            Padding = new Thickness(8, 3, 8, 3),
            CornerRadius = new CornerRadius(10),
            Background = new SolidColorBrush(Color.FromArgb(31, 152, 152, 157)),
        };
    }

    /// <summary>A thin determinate progress bar (track and accent fill), as the macOS ProgressView in a card.</summary>
    public static Grid Progress(double value, double width)
    {
        var g = new Grid { Width = width, Height = 5, VerticalAlignment = VerticalAlignment.Center };
        g.Children.Add(new Border { CornerRadius = new CornerRadius(2.5), Background = new SolidColorBrush(Color.FromArgb(46, 255, 255, 255)) });
        g.Children.Add(new Border { CornerRadius = new CornerRadius(2.5), Background = new SolidColorBrush(Accent), HorizontalAlignment = HorizontalAlignment.Left, Width = width * Math.Clamp(value, 0, 1) });
        return g;
    }

    /// <summary>Text with **bold** spans, as the service and the Mac copy write them.</summary>
    public static TextBlock Rich(string markdown, double size, Color color)
    {
        var tb = new TextBlock { FontSize = size, Foreground = new SolidColorBrush(color), TextWrapping = TextWrapping.Wrap };
        var parts = markdown.Split("**");
        for (var i = 0; i < parts.Length; i++)
        {
            if (parts[i].Length == 0) continue;
            var run = new Run { Text = parts[i] };
            if (i % 2 == 1) { var b = new Bold(); b.Inlines.Add(run); tb.Inlines.Add(b); }
            else tb.Inlines.Add(run);
        }
        return tb;
    }

    public static string Megabytes(long bytes) => bytes >= 1_000_000_000
        ? $"{bytes / 1e9:0.#} GB" : $"{Math.Max(1, Math.Round(bytes / 1e6))} MB";

    /// <summary>Language names for a model's codes ("zh" -> "中文"); "mul" is many languages.</summary>
    public static string LanguageNames(IEnumerable<string> codes) => string.Join(Loc.T("Voice_ListSeparator"), codes.Select(c =>
    {
        if (c == "mul") return Loc.T("Voice_LangMul");
        try
        {
            var prev = System.Globalization.CultureInfo.CurrentUICulture;
            System.Globalization.CultureInfo.CurrentUICulture = System.Globalization.CultureInfo.GetCultureInfo(Loc.CurrentLanguage);
            try { return System.Globalization.CultureInfo.GetCultureInfo(c).DisplayName; }
            finally { System.Globalization.CultureInfo.CurrentUICulture = prev; }
        }
        catch { return c; }
    }));

    public static Windows.UI.Text.FontWeight Semibold => FontWeights.SemiBold;
}
