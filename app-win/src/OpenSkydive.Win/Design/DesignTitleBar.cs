using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Windows.UI;

namespace OpenSkydive.Design;

/// <summary>
/// Full-size content view title bar helper: extends content under the caption band and styles
/// the top-right window caption buttons for light and dark backdrops.
/// </summary>
public static class DesignTitleBar
{
    public const double CaptionHeight = 32;
    public const double ChromeGap = 16;
    public const double ChromeTop = CaptionHeight + ChromeGap;
    public const double ControlLineCenterY = ChromeTop + 16;
    public const double CaptionButtonsWidth = 138;

    public static Thickness CaptionInset => new(0, CaptionHeight, 0, 0);
    public static double TopFor(double height) => ControlLineCenterY - height / 2;

    public static AppWindow? WindowOf(UIElement element) =>
        element.XamlRoot?.ContentIslandEnvironment?.AppWindowId is { } id && id.Value != 0 ? AppWindow.GetFromWindowId(id) : null;

    public static void Extend(UIElement element, bool overDarkBackdrop)
    {
        if (WindowOf(element) is not { } window || !AppWindowTitleBar.IsCustomizationSupported()) return;
        Apply(window.TitleBar, overDarkBackdrop, extend: true);
    }

    public static void ExtendWindow(AppWindow appWindow, bool overDarkBackdrop)
    {
        if (!AppWindowTitleBar.IsCustomizationSupported()) return;
        Apply(appWindow.TitleBar, overDarkBackdrop, extend: true);
    }

    public static void ApplyTheme(AppWindow appWindow, bool dark)
    {
        if (!AppWindowTitleBar.IsCustomizationSupported()) return;
        Apply(appWindow.TitleBar, dark, extend: appWindow.TitleBar.ExtendsContentIntoTitleBar);
    }

    public static void Restore(UIElement element)
    {
        if (WindowOf(element) is not { } window || !AppWindowTitleBar.IsCustomizationSupported()) return;
        window.TitleBar.ResetToDefault();
    }

    static void Apply(AppWindowTitleBar bar, bool overDarkBackdrop, bool extend)
    {
        bar.ExtendsContentIntoTitleBar = extend;
        bar.PreferredHeightOption = TitleBarHeightOption.Standard;
        var glyph = overDarkBackdrop ? Color.FromArgb(255, 0xF2, 0xF2, 0xF7) : Color.FromArgb(255, 0x17, 0x17, 0x19);
        bar.BackgroundColor = Colors.Transparent;
        bar.InactiveBackgroundColor = Colors.Transparent;
        bar.ButtonBackgroundColor = Colors.Transparent;
        bar.ButtonInactiveBackgroundColor = Colors.Transparent;
        bar.ButtonForegroundColor = glyph;
        bar.ButtonInactiveForegroundColor = glyph with { A = 0x99 };
        bar.ButtonHoverBackgroundColor = glyph with { A = 0x18 };
        bar.ButtonHoverForegroundColor = glyph;
        bar.ButtonPressedBackgroundColor = glyph with { A = 0x2C };
        bar.ButtonPressedForegroundColor = glyph;
    }
}
