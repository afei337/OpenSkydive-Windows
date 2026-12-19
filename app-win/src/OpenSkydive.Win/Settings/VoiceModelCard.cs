using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// One voice model card in Settings &gt; Voice (macOS VoiceLocalSection.card): brand tile, name with a blue badge,
/// a detail line with bold words, a check mark and an accent tint when in use, chips, then on the right the
/// card's own controls (Download, progress and Cancel, …) and Use; under them an error and the card's settings.
/// <see cref="Engine"/> null: the model cannot be used yet (not downloaded or not set up).
/// </summary>
internal sealed class VoiceModelCard
{
    readonly Border root;
    readonly FontIcon check;
    readonly WrapPanel chips = new() { Spacing = 6 };
    readonly Border inUseChip;
    readonly Button useButton;
    readonly TextBlock error;

    public StackPanel Trailing { get; } = new() { Orientation = Orientation.Horizontal, Spacing = 6, VerticalAlignment = VerticalAlignment.Bottom };
    public StackPanel Body { get; } = new() { Spacing = 8 };
    public string? Engine { get; set; }
    public UIElement Element => root;

    public VoiceModelCard(Border icon, string name, string? badge, string detail)
    {
        var title = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        title.Children.Add(new TextBlock { Text = name, FontSize = 14, FontWeight = VoiceParts.Semibold, Foreground = new SolidColorBrush(WindowChrome.TextPrimary), VerticalAlignment = VerticalAlignment.Center });
        if (badge is not null)
            title.Children.Add(new Border
            {
                Padding = new Thickness(6, 1, 6, 1),
                CornerRadius = new CornerRadius(8),
                Background = new SolidColorBrush(VoiceParts.Accent),
                VerticalAlignment = VerticalAlignment.Center,
                Child = new TextBlock { Text = badge, FontSize = 11, FontWeight = VoiceParts.Semibold, Foreground = new SolidColorBrush(Colors.White) },
            });
        var text = new StackPanel { Spacing = 3 };
        text.Children.Add(title);
        text.Children.Add(VoiceParts.Rich(detail, 13, WindowChrome.TextSecondary));

        check = new FontIcon { Glyph = "\uEC61", FontSize = 17, Foreground = new SolidColorBrush(VoiceParts.Accent), VerticalAlignment = VerticalAlignment.Top };
        var top = new Grid { ColumnSpacing = 12 };
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        top.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(text, 1); Grid.SetColumn(check, 2);
        top.Children.Add(icon); top.Children.Add(text); top.Children.Add(check);

        inUseChip = VoiceParts.Chip("\uEC61", Loc.T("Voice_InUse"));
        useButton = WindowChrome.MakeMacButton(Loc.T("Voice_Use"), Use);
        useButton.VerticalAlignment = VerticalAlignment.Bottom;
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(useButton, $"{Loc.T("Voice_Use")} {name}");
        var bottom = new Grid { ColumnSpacing = 8 };
        bottom.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bottom.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        bottom.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        chips.VerticalAlignment = VerticalAlignment.Bottom;
        Grid.SetColumn(Trailing, 1); Grid.SetColumn(useButton, 2);
        bottom.Children.Add(chips); bottom.Children.Add(Trailing); bottom.Children.Add(useButton);

        error = new TextBlock { FontSize = 11, Foreground = new SolidColorBrush(WindowChrome.StatusRed), TextWrapping = TextWrapping.Wrap, MaxLines = 3, Visibility = Visibility.Collapsed };
        var stack = new StackPanel { Spacing = 8 };
        stack.Children.Add(top); stack.Children.Add(bottom); stack.Children.Add(error); stack.Children.Add(Body);
        root = new Border
        {
            Child = stack,
            Padding = new Thickness(12, 12, 12, 12),
            CornerRadius = new CornerRadius(10),
            BorderBrush = new SolidColorBrush(WindowChrome.BorderSubtle),
            BorderThickness = new Thickness(1),
        };
        root.Tapped += (_, e) => { if (!InsideControl(e.OriginalSource as DependencyObject)) Use(); };
    }

    public void SetChips(IEnumerable<Border> items)
    {
        chips.Children.Clear();
        chips.Children.Add(inUseChip);
        foreach (var c in items) chips.Children.Add(c);
    }

    public void SetError(string? message)
    {
        error.Text = message ?? "";
        error.Visibility = string.IsNullOrEmpty(message) ? Visibility.Collapsed : Visibility.Visible;
    }

    /// <summary>Shows whether this card's model is the one in use.</summary>
    public void Sync()
    {
        var inUse = Engine is not null && AppPrefs.Shared.SpeechEngine == Engine;
        check.Visibility = inUse ? Visibility.Visible : Visibility.Collapsed;
        inUseChip.Visibility = inUse ? Visibility.Visible : Visibility.Collapsed;
        useButton.Visibility = Engine is not null && !inUse ? Visibility.Visible : Visibility.Collapsed;
        root.Background = new SolidColorBrush(inUse ? Color.FromArgb(26, 10, 132, 255) : WindowChrome.BgCard);
    }

    /// <summary>A tap on a button, field or menu inside the card is that control's, not a pick.</summary>
    bool InsideControl(DependencyObject? d)
    {
        for (; d is not null && d != root; d = VisualTreeHelper.GetParent(d))
            if (d is Microsoft.UI.Xaml.Controls.Primitives.ButtonBase or TextBox or PasswordBox or ComboBox) return true;
        return false;
    }

    void Use()
    {
        if (Engine is null || AppPrefs.Shared.SpeechEngine == Engine) return;
        AppPrefs.Shared.SpeechEngine = Engine;
        AppPrefs.Shared.Save();
    }
}
