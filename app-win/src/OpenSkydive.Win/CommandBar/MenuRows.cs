using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Rows of the dark glass dropdown cards under the status row (Voice, Agent), as the macOS GlassMenuRow:
/// a section header, a hairline separator and a row with a checkmark slot, a title and an optional detail.
/// </summary>
internal static class MenuRows
{
    public static TextBlock Header(string title) => new()
    {
        Text = title,
        FontFamily = new FontFamily("Segoe UI Variable Text"),
        FontSize = 12,
        FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
        Foreground = new SolidColorBrush(Color.FromArgb(165, 255, 255, 255)),
        Margin = new Thickness(10, 6, 10, 3),
    };

    public static Border Separator() => new()
    {
        Height = 1,
        Background = new SolidColorBrush(Color.FromArgb(36, 255, 255, 255)),
        Margin = new Thickness(10, 5, 10, 5),
    };

    public static Button Row(string title, bool isChecked, Action onClick, string? detail = null)
    {
        var hoverBg = new Border { CornerRadius = new CornerRadius(9), Background = new SolidColorBrush(Colors.Transparent) };
        var row = new Grid { ColumnSpacing = 7, Padding = new Thickness(8, 5, 10, 5), VerticalAlignment = VerticalAlignment.Center };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var check = new FontIcon
        {
            Glyph = "\uE73E",
            FontSize = 12,
            FontWeight = Microsoft.UI.Text.FontWeights.Bold,
            Foreground = new SolidColorBrush(Colors.White),
            Opacity = isChecked ? 1.0 : 0.0,
            Width = 14,
            VerticalAlignment = VerticalAlignment.Center,
        };
        var label = new TextBlock
        {
            Text = title,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 13.5,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            VerticalAlignment = VerticalAlignment.Center,
        };
        Grid.SetColumn(label, 1);
        row.Children.Add(check);
        row.Children.Add(label);
        if (detail is not null)
        {
            var d = new TextBlock
            {
                Text = detail,
                FontFamily = new FontFamily("Segoe UI Variable Text"),
                FontSize = 12.5,
                Foreground = new SolidColorBrush(Color.FromArgb(150, 255, 255, 255)),
                Margin = new Thickness(14, 0, 0, 0),
                VerticalAlignment = VerticalAlignment.Center,
            };
            Grid.SetColumn(d, 2);
            row.Children.Add(d);
        }

        var host = new Grid { HorizontalAlignment = HorizontalAlignment.Stretch };
        host.Children.Add(hoverBg);
        host.Children.Add(row);

        var btn = ControlPalette.CreateBareButton();
        btn.HorizontalAlignment = HorizontalAlignment.Stretch;
        btn.HorizontalContentAlignment = HorizontalAlignment.Stretch;
        btn.Content = host;
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(btn, title);
        btn.PointerEntered += (_, _) => hoverBg.Background = new SolidColorBrush(Color.FromArgb(41, 255, 255, 255));
        btn.PointerExited += (_, _) => hoverBg.Background = new SolidColorBrush(Colors.Transparent);
        btn.Click += (_, _) => onClick();
        return btn;
    }
}
