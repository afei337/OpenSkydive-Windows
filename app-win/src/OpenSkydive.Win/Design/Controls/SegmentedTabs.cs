using System.Numerics;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using OpenSkydive.Design.Motion;

namespace OpenSkydive.Design.Controls;

public sealed record SegmentOption(string Id, string Label, string? Glyph = null, bool IsDisabled = false);

/// <summary>Segmented tab strip with a spring-animated active pill thumb.</summary>
public sealed partial class SegmentedTabs : UserControl
{
    readonly Border track, indicator;
    readonly Grid container, itemsGrid;
    readonly List<SegmentOption> options = new();
    readonly List<(Button Button, Border HoverBg, TextBlock Label, FontIcon? Icon)> cells = new();
    int selectedIndex;

    public event Action<string>? SelectionChanged;
    public string? SelectedId => selectedIndex >= 0 && selectedIndex < options.Count ? options[selectedIndex].Id : null;

    public SegmentedTabs(IEnumerable<SegmentOption>? initialOptions = null, string? selectedId = null, Action<string>? onSelectionChanged = null)
    {
        IsTabStop = false;
        Height = 36;

        indicator = new Border
        {
            CornerRadius = new CornerRadius(15),
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Stretch,
            IsHitTestVisible = false,
        };
        itemsGrid = new Grid { ColumnSpacing = 2 };
        container = new Grid();
        container.Children.Add(indicator);
        container.Children.Add(itemsGrid);

        track = new Border { CornerRadius = new CornerRadius(18), Padding = new Thickness(3), Child = container };
        Content = track;

        if (onSelectionChanged is not null) SelectionChanged += onSelectionChanged;
        if (initialOptions is not null) SetOptions(initialOptions, selectedId);

        SizeChanged += (_, _) => PositionIndicator(animate: false);
        ActualThemeChanged += (_, _) => ApplyTheme();
        Loaded += (_, _) => { ApplyTheme(); PositionIndicator(animate: false); };
    }

    public void SetOptions(IEnumerable<SegmentOption> items, string? selectedId = null)
    {
        options.Clear();
        options.AddRange(items);
        cells.Clear();
        itemsGrid.Children.Clear();
        itemsGrid.ColumnDefinitions.Clear();
        selectedIndex = selectedId is null ? 0 : Math.Max(0, options.FindIndex(o => o.Id == selectedId));

        for (var i = 0; i < options.Count; i++)
        {
            var idx = i;
            var opt = options[i];
            itemsGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var hoverBg = new Border { CornerRadius = new CornerRadius(15), Background = ControlPalette.Brush(Colors.Transparent) };
            FontIcon? icon = string.IsNullOrEmpty(opt.Glyph) ? null : new FontIcon { Glyph = opt.Glyph, FontSize = 14 };
            var label = new TextBlock
            {
                Text = opt.Label,
                FontSize = 13,
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Center,
                TextTrimming = TextTrimming.CharacterEllipsis,
                MaxLines = 1,
            };
            var row = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                Spacing = 5,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                Padding = new Thickness(12, 0, 12, 0),
            };
            if (icon is not null) row.Children.Add(icon);
            row.Children.Add(label);

            var cell = new Grid { Opacity = opt.IsDisabled ? 0.4 : 1.0 };
            cell.Children.Add(hoverBg);
            cell.Children.Add(row);

            var btn = ControlPalette.CreateBareButton();
            btn.IsEnabled = !opt.IsDisabled;
            btn.Content = cell;
            FocusRing.Attach(btn, 15);
            AutomationProperties.SetName(btn, opt.Label);
            btn.PointerEntered += (_, _) =>
            {
                if (idx != selectedIndex && btn.IsEnabled)
                    hoverBg.Background = ControlPalette.Brush(ControlPalette.MenuHoverFill(ActualTheme == ElementTheme.Dark));
            };
            btn.PointerExited += (_, _) => hoverBg.Background = ControlPalette.Brush(Colors.Transparent);
            btn.Click += (_, _) => SelectIndex(idx, animate: true, notify: true);

            Grid.SetColumn(btn, idx);
            itemsGrid.Children.Add(btn);
            cells.Add((btn, hoverBg, label, icon));
        }

        ApplyTheme();
        PositionIndicator(animate: false);
    }

    public void Select(string id)
    {
        var idx = options.FindIndex(o => o.Id == id);
        if (idx >= 0) SelectIndex(idx, animate: IsLoaded, notify: false);
    }

    void SelectIndex(int idx, bool animate, bool notify)
    {
        if (idx < 0 || idx >= options.Count || idx == selectedIndex) return;
        selectedIndex = idx;
        ApplyTheme();
        PositionIndicator(animate);
        if (notify) SelectionChanged?.Invoke(options[idx].Id);
    }

    void ApplyTheme()
    {
        var dark = ActualTheme == ElementTheme.Dark;
        track.Background = ControlPalette.Brush(ControlPalette.SegmentTrack(dark));
        indicator.Background = ControlPalette.Brush(ControlPalette.SegmentThumb(dark));

        for (var i = 0; i < cells.Count; i++)
        {
            var active = i == selectedIndex;
            var fg = active ? ControlPalette.TextPrimary(dark) : ControlPalette.TextSecondary(dark);
            cells[i].Label.Foreground = fg;
            cells[i].Label.FontWeight = active ? Microsoft.UI.Text.FontWeights.SemiBold : Microsoft.UI.Text.FontWeights.Medium;
            if (cells[i].Icon is { } ic) ic.Foreground = fg;
            if (active) cells[i].HoverBg.Background = ControlPalette.Brush(Colors.Transparent);
        }
    }

    void PositionIndicator(bool animate)
    {
        if (options.Count == 0) { indicator.Visibility = Visibility.Collapsed; return; }
        var totalWidth = container.ActualWidth;
        if (totalWidth <= 0) return;
        indicator.Visibility = Visibility.Visible;
        var spacing = 2.0 * (options.Count - 1);
        var cellWidth = Math.Max(1, (totalWidth - spacing) / options.Count);
        indicator.Width = cellWidth;
        var x = (float)(selectedIndex * (cellWidth + 2.0));
        if (animate) SkydiveMotion.Translate(indicator, new Vector3(x, 0, 0), SkydiveMotion.TabIndicator);
        else SkydiveMotion.Place(indicator, new Vector3(x, 0, 0));
    }
}
