using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using OpenSkydive.Design.Motion;
using Windows.UI;

namespace OpenSkydive.Design.Glass;

/// <summary>
/// Debug gallery page reachable via <c>--design-gallery</c> that renders glass families,
/// motion primitives, and controls side by side in light and dark appearances.
/// </summary>
public sealed partial class DesignGalleryPage : UserControl
{
    public DesignGalleryPage()
    {
        var scroller = new ScrollViewer();
        AutoHideScrollBar.Attach(scroller);
        var columns = new Grid { ColumnSpacing = 16, Padding = new Thickness(20) };
        columns.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        columns.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var light = BuildColumn(dark: false);
        var dark = BuildColumn(dark: true);
        Grid.SetColumn(light, 0);
        Grid.SetColumn(dark, 1);
        columns.Children.Add(light);
        columns.Children.Add(dark);
        scroller.Content = columns;
        Content = scroller;
    }

    static Border BuildColumn(bool dark)
    {
        var stack = new StackPanel { Spacing = 16, Padding = new Thickness(20) };
        stack.Children.Add(new TextBlock
        {
            Text = dark ? "Dark Appearance" : "Light Appearance",
            FontSize = 20,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = ControlPalette.TextPrimary(dark),
        });

        // Backdrop stripe so frosted glass families clearly show blur and saturation.
        var glassStage = new Grid { Height = 210, CornerRadius = new CornerRadius(16) };
        glassStage.Background = GlassBrushes.Gradient(false,
            (Color.FromArgb(255, 0x3B, 0x82, 0xF6), 0.0),
            (Color.FromArgb(255, 0x8B, 0x5C, 0xF6), 0.5),
            (Color.FromArgb(255, 0x10, 0xB9, 0x81), 1.0));

        var glassRows = new StackPanel { Spacing = 12, Padding = new Thickness(16), VerticalAlignment = VerticalAlignment.Center };
        var topRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 12 };
        topRow.Children.Add(SampleGlass(GlassFamily.Control, "Control", 140, 40, 20, dark));
        topRow.Children.Add(SampleGlass(GlassFamily.Panel, "Panel", 140, 40, 14, dark));
        topRow.Children.Add(SampleGlass(GlassFamily.Capsule, "Capsule", 120, 40, 20, true));
        glassRows.Children.Add(topRow);
        glassRows.Children.Add(SampleGlass(GlassFamily.CommandBar, "CommandBar · Dark Liquid Glass", 424, 56, 28, true));
        glassStage.Children.Add(glassRows);
        stack.Children.Add(glassStage);

        var btnRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
        var primary = new PillButton("Primary", variant: PillVariant.Primary, size: PillSize.Medium);
        var glassBtn = new PillButton("Glass", variant: PillVariant.Glass, size: PillSize.Medium);
        var secondary = new PillButton("Secondary", variant: PillVariant.Secondary, size: PillSize.Medium);
        var danger = new PillButton("Stop", variant: PillVariant.Danger, size: PillSize.Medium);
        HoverTip.Attach(primary, "Primary action", "Enter");
        HoverTip.Attach(danger, "Stop task", "Esc");
        btnRow.Children.Add(primary);
        btnRow.Children.Add(glassBtn);
        btnRow.Children.Add(secondary);
        btnRow.Children.Add(danger);
        stack.Children.Add(btnRow);

        var controlsRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 16, VerticalAlignment = VerticalAlignment.Center };
        controlsRow.Children.Add(new TogglePillSwitch(isOn: true, accessibleName: "Sample toggle"));
        var tabs = new SegmentedTabs([
            new SegmentOption("auto", "Auto"),
            new SegmentOption("mcp", "MCP"),
            new SegmentOption("local", "Local"),
        ], selectedId: "auto") { Width = 240 };
        controlsRow.Children.Add(tabs);
        stack.Children.Add(controlsRow);

        var blurTarget = new Grid { Height = 44 };
        var blurSurface = new GlassSurface { Family = GlassFamily.Control, CornerRadius = new CornerRadius(12) };
        blurTarget.Children.Add(blurSurface);
        blurTarget.Children.Add(new TextBlock
        {
            Text = "Click to replay BlurReplace",
            VerticalAlignment = VerticalAlignment.Center,
            HorizontalAlignment = HorizontalAlignment.Center,
            Foreground = ControlPalette.TextPrimary(dark),
        });
        blurTarget.PointerPressed += async (_, _) => await BlurReplace.PlayAsync(blurTarget, BlurReplaceKeyframes.PreviewBlurIn);
        stack.Children.Add(blurTarget);

        return new Border
        {
            RequestedTheme = dark ? ElementTheme.Dark : ElementTheme.Light,
            Background = ControlPalette.Brush(ControlPalette.CanvasColor(dark)),
            BorderBrush = ControlPalette.Brush(ControlPalette.BorderDefault(dark)),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(18),
            Child = stack,
        };
    }

    static Grid SampleGlass(GlassFamily family, string title, double width, double height, double radius, bool lightText)
    {
        var host = new Grid { Width = width, Height = height };
        host.Children.Add(new GlassSurface { Family = family, CornerRadius = new CornerRadius(radius), Interactive = true });
        host.Children.Add(new TextBlock
        {
            Text = title,
            FontSize = 14,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = ControlPalette.Brush(lightText ? Colors.White : Color.FromArgb(255, 0x17, 0x17, 0x19)),
            VerticalAlignment = VerticalAlignment.Center,
            HorizontalAlignment = HorizontalAlignment.Center,
        });
        return host;
    }
}
