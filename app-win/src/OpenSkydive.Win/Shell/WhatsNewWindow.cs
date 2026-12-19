using System.Diagnostics;
using System.Globalization;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Displays release updates from app/WhatsNew/whats-new.json matching macOS WhatsNewView
/// (680x788 incl. 28 DIP caption, neutral #141414/#181818 surfaces, long localized date, screenshots).
/// </summary>
public sealed class WhatsNewWindow : Window
{
    public WhatsNewWindow(WhatsNewFeed feed)
    {
        WindowChrome.Configure(this, Loc.T("WhatsNew_Title"), 680, 788, resizable: false);

        var root = new Grid
        {
            RequestedTheme = ElementTheme.Dark,
            Background = new SolidColorBrush(WindowChrome.BgWindow)
        };

        var muted = Windows.UI.Color.FromArgb(136, 255, 255, 255);
        var stack = new StackPanel { Spacing = 20, Padding = new Thickness(32, 63, 32, 32) };

        var header = new StackPanel { Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.png");
        if (File.Exists(iconPath))
            header.Children.Add(new Image { Source = new BitmapImage(new Uri(iconPath)), Width = 64, Height = 64, HorizontalAlignment = HorizontalAlignment.Center });
        header.Children.Add(new TextBlock
        {
            Text = Loc.T("WhatsNew_Title"),
            FontSize = 24,
            FontWeight = Microsoft.UI.Text.FontWeights.Bold,
            HorizontalAlignment = HorizontalAlignment.Center,
            Foreground = new SolidColorBrush(WindowChrome.TextPrimary)
        });
        header.Children.Add(new TextBlock
        {
            Text = Loc.T("WhatsNew_Subtitle"),
            FontSize = 13,
            HorizontalAlignment = HorizontalAlignment.Center,
            Foreground = new SolidColorBrush(muted)
        });
        stack.Children.Add(header);

        foreach (var release in feed.Releases)
        {
            var relGroup = new StackPanel { Spacing = 8 };
            relGroup.Children.Add(new TextBlock
            {
                Text = $"{FormatLongDate(release.Date)} • v{release.Version}",
                FontSize = 13,
                FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                Foreground = new SolidColorBrush(muted),
                Margin = new Thickness(4, 0, 0, 0)
            });

            foreach (var item in release.Items)
            {
                var cardBody = new StackPanel { Spacing = 12 };
                var (tagText, tagColor) = item.Tag.ToLowerInvariant() switch
                {
                    "improved" => (Loc.T("WhatsNew_Improved"), WindowChrome.Hex(0x007AFF)),
                    "fixed" => (Loc.T("WhatsNew_Fixed"), WindowChrome.Hex(0x8E8E93)),
                    _ => (Loc.T("WhatsNew_New"), WindowChrome.Hex(0xFF9500))
                };
                var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
                row.Children.Add(new Border
                {
                    Background = new SolidColorBrush(tagColor),
                    CornerRadius = new CornerRadius(999),
                    Padding = new Thickness(8, 3, 8, 3),
                    VerticalAlignment = VerticalAlignment.Center,
                    Child = new TextBlock
                    {
                        Text = tagText,
                        FontSize = 11,
                        FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                        Foreground = new SolidColorBrush(Colors.White)
                    }
                });
                row.Children.Add(new TextBlock
                {
                    Text = item.Pick(item.Heading),
                    FontSize = 17,
                    FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                    Foreground = new SolidColorBrush(WindowChrome.TextPrimary),
                    TextWrapping = TextWrapping.Wrap,
                    VerticalAlignment = VerticalAlignment.Center
                });
                cardBody.Children.Add(row);

                cardBody.Children.Add(new TextBlock
                {
                    Text = item.Pick(item.Lead),
                    FontSize = 14,
                    FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                    Foreground = new SolidColorBrush(WindowChrome.TextPrimary),
                    TextWrapping = TextWrapping.Wrap
                });

                var body = item.Pick(item.Body);
                if (!string.IsNullOrWhiteSpace(body))
                    cardBody.Children.Add(new TextBlock
                    {
                        Text = body,
                        FontSize = 13,
                        Foreground = new SolidColorBrush(muted),
                        TextWrapping = TextWrapping.Wrap,
                        Margin = new Thickness(0, 0, 24, 0)
                    });

                var shotPath = ResolveShotPath(feed.SourceDir, item.Slug);
                if (shotPath != null)
                {
                    var img = new Image
                    {
                        Source = new BitmapImage(new Uri(shotPath)),
                        MaxHeight = 360,
                        Stretch = Stretch.Uniform,
                        HorizontalAlignment = HorizontalAlignment.Center
                    };
                    var shotWrap = new Border
                    {
                        CornerRadius = new CornerRadius(8),
                        HorizontalAlignment = HorizontalAlignment.Center,
                        Child = img
                    };
                    var fullPath = shotPath;
                    shotWrap.PointerPressed += (_, _) =>
                    {
                        try { Process.Start(new ProcessStartInfo(fullPath) { UseShellExecute = true }); } catch { }
                    };
                    cardBody.Children.Add(shotWrap);
                }

                relGroup.Children.Add(new Border
                {
                    Background = new SolidColorBrush(WindowChrome.BgCard),
                    BorderBrush = new SolidColorBrush(WindowChrome.BorderSubtle),
                    BorderThickness = new Thickness(1),
                    CornerRadius = new CornerRadius(16),
                    Padding = new Thickness(16),
                    Child = cardBody
                });
            }
            stack.Children.Add(relGroup);
        }

        root.Children.Add(new ScrollViewer { Content = stack });
        WindowChrome.AttachFixedCaption(this, root);
        Content = root;
    }

    private static string FormatLongDate(string raw)
    {
        if (!DateOnly.TryParse(raw, CultureInfo.InvariantCulture, out var d)) return raw;
        var culture = Loc.CurrentLanguage switch
        {
            "zh-Hans" => CultureInfo.GetCultureInfo("zh-CN"),
            "zh-Hant" => CultureInfo.GetCultureInfo("zh-TW"),
            _ => CultureInfo.GetCultureInfo("en-US")
        };
        return d.ToString(Loc.CurrentLanguage.StartsWith("zh") ? "yyyy年M月d日" : "MMMM d, yyyy", culture);
    }

    private static string? ResolveShotPath(string sourceDir, string slug)
    {
        if (string.IsNullOrEmpty(sourceDir) || string.IsNullOrEmpty(slug)) return null;
        var lang = Loc.CurrentLanguage switch { "zh-Hans" => "zh-Hans", "zh-Hant" => "zh-Hant", _ => "en" };
        string[] candidates =
        [
            Path.Combine(sourceDir, $"{slug}.{lang}.webp"),
            Path.Combine(sourceDir, $"{slug}.en.webp"),
            Path.Combine(sourceDir, $"{slug}.{lang}.png"),
            Path.Combine(sourceDir, $"{slug}.en.png")
        ];
        return candidates.FirstOrDefault(File.Exists);
    }
}
