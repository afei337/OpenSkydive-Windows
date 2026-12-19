using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Markup;
using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace OpenSkydive.Design.Controls;

/// <summary>
/// Semantic light and dark colors for shared controls, evaluated per element <see cref="FrameworkElement.ActualTheme"/>.
/// </summary>
public static class ControlPalette
{
    static readonly ControlTemplate BareButtonTemplate = (ControlTemplate)XamlReader.Load(
        """
        <ControlTemplate xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
                         xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
                         TargetType="Button">
            <ContentPresenter x:Name="ContentPresenter"
                              Background="Transparent"
                              BorderThickness="0"
                              Padding="{TemplateBinding Padding}"
                              Content="{TemplateBinding Content}"
                              ContentTemplate="{TemplateBinding ContentTemplate}"
                              HorizontalContentAlignment="{TemplateBinding HorizontalContentAlignment}"
                              VerticalContentAlignment="{TemplateBinding VerticalContentAlignment}" />
        </ControlTemplate>
        """);

    public static Button CreateBareButton() => new()
    {
        Template = BareButtonTemplate,
        Background = new SolidColorBrush(Colors.Transparent),
        BorderThickness = new Thickness(0),
        Padding = new Thickness(0),
        MinWidth = 0,
        MinHeight = 0,
        HorizontalContentAlignment = HorizontalAlignment.Stretch,
        VerticalContentAlignment = VerticalAlignment.Stretch,
        UseSystemFocusVisuals = false,
    };

    public static Color Rgba(byte r, byte g, byte b, double a) =>
        Color.FromArgb((byte)Math.Round(Math.Clamp(a, 0, 1) * 255), r, g, b);

    public static SolidColorBrush Brush(Color color) => new(color);

    public static Color AccentBlue => Color.FromArgb(255, 0x00, 0x7A, 0xFF);
    public static Color AccentBlueHover => Color.FromArgb(255, 0x00, 0x6A, 0xE6);
    public static Color AccentBluePressed => Color.FromArgb(255, 0x00, 0x5B, 0xCC);
    public static Color DangerRed(bool dark) => dark ? Color.FromArgb(255, 0xFF, 0x45, 0x3A) : Color.FromArgb(255, 0xFF, 0x38, 0x3C);
    public static Color FocusRingColor => AccentBlue;

    public static Color TextPrimaryColor(bool dark) => dark ? Color.FromArgb(255, 0xF2, 0xF2, 0xF7) : Color.FromArgb(255, 0x17, 0x17, 0x19);
    public static Color TextSecondaryColor(bool dark) => dark ? Color.FromArgb(255, 0xAE, 0xAE, 0xB2) : Color.FromArgb(255, 0x6E, 0x6E, 0x73);
    public static Color TextTertiaryColor(bool dark) => dark ? Color.FromArgb(255, 0x8E, 0x8E, 0x93) : Color.FromArgb(255, 0xAE, 0xAE, 0xB2);
    public static SolidColorBrush TextPrimary(bool dark) => Brush(TextPrimaryColor(dark));
    public static SolidColorBrush TextSecondary(bool dark) => Brush(TextSecondaryColor(dark));
    public static SolidColorBrush TextTertiary(bool dark) => Brush(TextTertiaryColor(dark));

    public static Color CanvasColor(bool dark) => dark ? Color.FromArgb(255, 0x12, 0x12, 0x12) : Color.FromArgb(255, 0xFF, 0xFF, 0xFF);
    public static Color SurfaceColor(bool dark) => dark ? Color.FromArgb(255, 0x1C, 0x1C, 0x1E) : Color.FromArgb(255, 0xFF, 0xFF, 0xFF);
    public static Color BorderDefault(bool dark) => dark ? Color.FromArgb(255, 0x38, 0x38, 0x3A) : Color.FromArgb(255, 0xE5, 0xE5, 0xEA);
    public static Color PopupActionFill(bool dark) => dark ? Rgba(120, 120, 128, 0.32) : Rgba(120, 120, 128, 0.16);

    public static Color MenuHoverFill(bool dark) => dark ? Rgba(255, 255, 255, 0.08) : Rgba(0, 0, 0, 0.06);
    public static Color MenuPressedFill(bool dark) => dark ? Rgba(255, 255, 255, 0.14) : Rgba(0, 0, 0, 0.10);

    public static Color HoverTipBg(bool dark) => dark ? Color.FromArgb(255, 0x2C, 0x2C, 0x2E) : Color.FromArgb(255, 0x11, 0x11, 0x13);
    public static Color HoverTipInk(bool dark) => dark ? Color.FromArgb(255, 0xF2, 0xF2, 0xF7) : Colors.White;
    public static Color HoverTipKeycap(bool dark) => dark ? Rgba(255, 255, 255, 0.14) : Rgba(255, 255, 255, 0.18);

    public static Color SwitchTrackOff(bool dark) => dark ? Color.FromArgb(255, 0x29, 0x29, 0x29) : Color.FromArgb(255, 0xE5, 0xE5, 0xE5);
    public static Color SwitchTrackOn => AccentBlue;

    public static Color SegmentTrack(bool dark) => dark ? Rgba(118, 118, 128, 0.24) : Rgba(118, 118, 128, 0.12);
    public static Color SegmentThumb(bool dark) => dark ? Color.FromArgb(255, 0x2C, 0x2C, 0x2E) : Colors.White;
}
