using System.Text.Json;
using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace OpenSkydive.Design;

/// <summary>
/// Single source of truth for the active window appearance and <c>DesignTokens.xaml</c> brushes.
/// </summary>
public static class DesignTheme
{
    static readonly Dictionary<string, SolidColorBrush> liveBrushes = new(StringComparer.Ordinal);
    static Window? attachedWindow;
    static FrameworkElement? attachedRoot;
    static ElementTheme startupRequestedTheme = ElementTheme.Default;

    public static string CurrentAppearance { get; private set; } = "system";
    public static ElementTheme EffectiveTheme { get; private set; } = ElementTheme.Light;
    public static bool IsDark => EffectiveTheme == ElementTheme.Dark;
    public static event Action<ElementTheme>? ThemeChanged;

    public static void ApplyStartupTheme(Application app)
    {
        var pref = ReadStartupAppearance();
        CurrentAppearance = pref;
        startupRequestedTheme = pref switch
        {
            "dark" => ElementTheme.Dark,
            "light" => ElementTheme.Light,
            _ => ElementTheme.Default,
        };
        if (startupRequestedTheme == ElementTheme.Dark)
        {
            app.RequestedTheme = ApplicationTheme.Dark;
            EffectiveTheme = ElementTheme.Dark;
        }
        else if (startupRequestedTheme == ElementTheme.Light)
        {
            app.RequestedTheme = ApplicationTheme.Light;
            EffectiveTheme = ElementTheme.Light;
        }
        else
        {
            EffectiveTheme = app.RequestedTheme == ApplicationTheme.Dark ? ElementTheme.Dark : ElementTheme.Light;
        }
    }

    public static void AttachWindow(Window window)
    {
        attachedWindow = window;
        window.SystemBackdrop = null;
        if (window.Content is not FrameworkElement root) return;
        attachedRoot = root;
        if (startupRequestedTheme != ElementTheme.Default) root.RequestedTheme = startupRequestedTheme;
        if (root is Panel panel) panel.Background = LiveBrush("SkydiveCanvasBrush");
        root.ActualThemeChanged += (_, _) => SyncFromRoot(root);
        SyncFromRoot(root);
    }

    public static void SetAppearance(string? appearance)
    {
        CurrentAppearance = NormalizeAppearance(appearance);
        var theme = CurrentAppearance switch
        {
            "light" => ElementTheme.Light,
            "dark" => ElementTheme.Dark,
            _ => ElementTheme.Default,
        };
        SetWindowTheme(theme);
    }

    public static void SetWindowTheme(ElementTheme theme)
    {
        if (attachedRoot is null)
        {
            EffectiveTheme = theme == ElementTheme.Dark ? ElementTheme.Dark : ElementTheme.Light;
            RefreshLiveBrushes();
            ThemeChanged?.Invoke(EffectiveTheme);
            return;
        }
        attachedRoot.RequestedTheme = theme;
        SyncFromRoot(attachedRoot);
    }

    public static bool IsDarkFor(FrameworkElement? element)
    {
        if (HasPinnedTheme(element, out var pinnedDark)) return pinnedDark;
        if (element is { IsLoaded: true }) return element.ActualTheme == ElementTheme.Dark;
        return IsDark;
    }

    public static Brush Brush(string key, FrameworkElement? element = null) =>
        HasPinnedTheme(element, out var pinnedDark) ? ResolveStaticBrush(key, pinnedDark) : LiveBrush(key);

    public static SolidColorBrush LiveBrush(string key)
    {
        if (!liveBrushes.TryGetValue(key, out var brush))
        {
            brush = new SolidColorBrush(Color(key, IsDark));
            liveBrushes[key] = brush;
        }
        return brush;
    }

    public static Color Color(string key, bool dark) =>
        ResolveStaticBrush(key, dark) is SolidColorBrush solid ? solid.Color : Colors.Transparent;

    public static Color Color(string key, FrameworkElement? element = null) => Color(key, IsDarkFor(element));

    static void SyncFromRoot(FrameworkElement root)
    {
        var next = root.ActualTheme == ElementTheme.Dark ? ElementTheme.Dark : ElementTheme.Light;
        var changed = EffectiveTheme != next;
        EffectiveTheme = next;
        RefreshLiveBrushes();
        SyncTitleBar(next == ElementTheme.Dark);
        if (changed) ThemeChanged?.Invoke(next);
    }

    static void RefreshLiveBrushes()
    {
        foreach (var (key, brush) in liveBrushes)
        {
            if (TryResolveStaticBrush(key, IsDark, out var resolved) && resolved is SolidColorBrush solid)
                brush.Color = solid.Color;
        }
    }

    static void SyncTitleBar(bool dark)
    {
        if (attachedWindow is null || !AppWindowTitleBar.IsCustomizationSupported()) return;
        var bar = attachedWindow.AppWindow.TitleBar;
        if (bar.ExtendsContentIntoTitleBar) return;
        var bg = dark ? Windows.UI.Color.FromArgb(255, 0x1C, 0x1C, 0x1E) : Windows.UI.Color.FromArgb(255, 0xF4, 0xF4, 0xF6);
        var fg = dark ? Windows.UI.Color.FromArgb(255, 0xF2, 0xF2, 0xF7) : Windows.UI.Color.FromArgb(255, 0x17, 0x17, 0x19);
        bar.BackgroundColor = bar.InactiveBackgroundColor = bar.ButtonBackgroundColor = bar.ButtonInactiveBackgroundColor = bg;
        bar.ForegroundColor = bar.ButtonForegroundColor = bar.ButtonHoverForegroundColor = bar.ButtonPressedForegroundColor = fg;
        bar.InactiveForegroundColor = bar.ButtonInactiveForegroundColor = fg with { A = 0x99 };
        bar.ButtonHoverBackgroundColor = dark ? Windows.UI.Color.FromArgb(24, 255, 255, 255) : Windows.UI.Color.FromArgb(18, 0, 0, 0);
        bar.ButtonPressedBackgroundColor = dark ? Windows.UI.Color.FromArgb(40, 255, 255, 255) : Windows.UI.Color.FromArgb(32, 0, 0, 0);
    }

    static bool HasPinnedTheme(FrameworkElement? element, out bool dark)
    {
        dark = false;
        DependencyObject? cur = element;
        while (cur is not null)
        {
            if (cur is FrameworkElement fe)
            {
                if (ReferenceEquals(fe, attachedRoot)) return false;
                if (fe.RequestedTheme != ElementTheme.Default)
                {
                    dark = fe.RequestedTheme == ElementTheme.Dark;
                    return true;
                }
            }
            cur = VisualTreeHelper.GetParent(cur);
        }
        return false;
    }

    static Brush ResolveStaticBrush(string key, bool dark) =>
        TryResolveStaticBrush(key, dark, out var brush) ? brush : throw new KeyNotFoundException($"Design theme brush {key}");

    static bool TryResolveStaticBrush(string key, bool dark, out Brush brush)
    {
        var theme = dark ? "Dark" : "Light";
        var appResources = Application.Current.Resources;
        foreach (var dict in appResources.MergedDictionaries)
        {
            if (dict.ThemeDictionaries.TryGetValue(theme, out var themed) && themed is ResourceDictionary res
                && res.TryGetValue(key, out var val) && val is Brush themedBrush)
            {
                brush = themedBrush;
                return true;
            }
        }
        foreach (var dict in appResources.MergedDictionaries)
        {
            if (dict.TryGetValue(key, out var val) && val is Brush directBrush) { brush = directBrush; return true; }
        }
        if (appResources.TryGetValue(key, out var rootVal) && rootVal is Brush rootBrush) { brush = rootBrush; return true; }
        brush = null!;
        return false;
    }

    static string ReadStartupAppearance()
    {
        if (Environment.GetEnvironmentVariable("OPENSKYDIVE_DEBUG_THEME") is { Length: > 0 } dbg)
            return NormalizeAppearance(dbg);
        try
        {
            var path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenSkydive", "preferences.json");
            if (!File.Exists(path)) return "system";
            using var doc = JsonDocument.Parse(File.ReadAllText(path));
            if (doc.RootElement.TryGetProperty("appearance", out var prop) && prop.ValueKind == JsonValueKind.String)
                return NormalizeAppearance(prop.GetString());
        }
        catch (Exception ex) when (ex is IOException or JsonException) { }
        return "system";
    }

    static string NormalizeAppearance(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        "light" => "light",
        "dark" => "dark",
        _ => "system",
    };
}
