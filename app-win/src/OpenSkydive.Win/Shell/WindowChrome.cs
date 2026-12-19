using System.Runtime.InteropServices;
using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.Graphics;
using Windows.UI;
using WinRT.Interop;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Shared window setup (exact DWM visible frame sizing, custom min/close caption without maximize
/// glyph on fixed windows) and macOS-parity neutral dark controls.
/// </summary>
public static class WindowChrome
{
    public static readonly Color BgWindow = Hex(0x141414);
    public static readonly Color BgSidebar = Hex(0x333332);
    public static readonly Color BgCard = Hex(0x181818);
    public static readonly Color BorderSubtle = Color.FromArgb(22, 255, 255, 255);
    public static readonly Color DividerColor = Color.FromArgb(20, 255, 255, 255);
    public static readonly Color TextPrimary = Color.FromArgb(255, 242, 242, 242);
    public static readonly Color TextSecondary = Color.FromArgb(168, 255, 255, 255);
    public static readonly Color BrandOrange = Hex(0xFF7A2F);
    public static readonly Color StatusGreen = Hex(0x5FD88A);
    public static readonly Color StatusAmber = Hex(0xFFB547);
    public static readonly Color StatusRed = Hex(0xFF6B6B);

    public static void Configure(Window window, string title, int visibleWidth, int visibleHeight, bool resizable = false)
    {
        window.Title = title;
        window.ExtendsContentIntoTitleBar = true;
        var hwnd = WindowNative.GetWindowHandle(window);
        var windowId = Win32Interop.GetWindowIdFromWindow(hwnd);
        var appWindow = AppWindow.GetFromWindowId(windowId);

        int dark = 1;
        DwmSetWindowAttribute(hwnd, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, ref dark, sizeof(int));

        var icoPath = Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.ico");
        if (File.Exists(icoPath)) appWindow.SetIcon(icoPath);

        if (appWindow.Presenter is OverlappedPresenter presenter)
        {
            presenter.IsResizable = resizable;
            presenter.IsMaximizable = resizable;
        }

        if (appWindow.TitleBar != null)
        {
            var tb = appWindow.TitleBar;
            tb.ExtendsContentIntoTitleBar = true;
            // Hide system caption buttons on fixed-size windows so Windows 11 never draws a maximize glyph (W2).
            tb.PreferredHeightOption = resizable ? TitleBarHeightOption.Standard : TitleBarHeightOption.Collapsed;
            tb.BackgroundColor = Colors.Transparent;
            tb.InactiveBackgroundColor = Colors.Transparent;
            tb.ForegroundColor = TextPrimary;
            tb.InactiveForegroundColor = TextSecondary;
            tb.ButtonBackgroundColor = Colors.Transparent;
            tb.ButtonInactiveBackgroundColor = Colors.Transparent;
            tb.ButtonForegroundColor = TextPrimary;
            tb.ButtonHoverBackgroundColor = Color.FromArgb(36, 255, 255, 255);
            tb.ButtonHoverForegroundColor = Colors.White;
        }

        // Sizes are DIPs; AppWindow takes physical pixels, so scale by the window's DPI (150 % display: 1000 -> 1500).
        var display = DisplayArea.GetFromWindowId(windowId, DisplayAreaFallback.Primary);
        var work = display.WorkArea;
        var dpiScale = Math.Max(96u, GetDpiForWindow(hwnd)) / 96.0;
        var targetW = Math.Min((int)Math.Ceiling(visibleWidth * dpiScale), Math.Max(400, work.Width - 20));
        var targetH = Math.Min((int)Math.Ceiling(visibleHeight * dpiScale), Math.Max(320, work.Height - 20));

        appWindow.Resize(new SizeInt32(targetW, targetH));
        var padW = 14;
        var padH = 7;
        if (GetWindowRect(hwnd, out var winRect) && DwmGetWindowAttribute(hwnd, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, out RECT extRect, Marshal.SizeOf<RECT>()) == 0)
        {
            padW = Math.Max(0, (winRect.Right - winRect.Left) - (extRect.Right - extRect.Left));
            padH = Math.Max(0, (winRect.Bottom - winRect.Top) - (extRect.Bottom - extRect.Top));
        }

        var finalW = targetW + padW;
        var finalH = targetH + padH;
        var x = work.X + (work.Width - finalW) / 2;
        var y = work.Y + (work.Height - finalH) / 2;
        appWindow.MoveAndResize(new RectInt32(x, y, finalW, finalH));
    }

    /// <summary>
    /// Adds a 28 DIP drag strip + minimize and close buttons (no maximize glyph) to fixed-size windows (W2).
    /// </summary>
    public static void AttachFixedCaption(Window window, Grid root, double leftInset = 0)
    {
        var bar = new Grid
        {
            Height = 28,
            Margin = new Thickness(leftInset, 0, 0, 0),
            VerticalAlignment = VerticalAlignment.Top,
            HorizontalAlignment = HorizontalAlignment.Stretch
        };
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        bar.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var dragStrip = new Border { Background = new SolidColorBrush(Colors.Transparent) };
        Grid.SetColumn(dragStrip, 0);
        bar.Children.Add(dragStrip);
        window.SetTitleBar(dragStrip);

        var btns = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 0 };
        btns.Children.Add(MakeCaptionBtn("\uE921", () =>
        {
            var id = Win32Interop.GetWindowIdFromWindow(WindowNative.GetWindowHandle(window));
            if (AppWindow.GetFromWindowId(id).Presenter is OverlappedPresenter p) p.Minimize();
        }));
        btns.Children.Add(MakeCaptionBtn("\uE8BB", window.Close));
        Grid.SetColumn(btns, 1);
        bar.Children.Add(btns);

        if (root.ColumnDefinitions.Count > 1) Grid.SetColumnSpan(bar, root.ColumnDefinitions.Count);
        if (root.RowDefinitions.Count > 1) Grid.SetRow(bar, 0);
        root.Children.Add(bar);
    }

    private static Button MakeCaptionBtn(string glyph, Action onClick)
    {
        var b = new Button
        {
            Width = 38,
            Height = 28,
            Padding = new Thickness(0),
            BorderThickness = new Thickness(0),
            CornerRadius = new CornerRadius(0),
            Background = new SolidColorBrush(Colors.Transparent),
            UseSystemFocusVisuals = false,
            IsTabStop = false,
            Content = new FontIcon { Glyph = glyph, FontSize = 10, Foreground = new SolidColorBrush(TextSecondary) }
        };
        b.Click += (_, _) => onClick();
        return b;
    }

    /// <summary>Compact macOS-style neutral switch (34x19 track, 15px white thumb, no blue WinUI chrome; W3).</summary>
    public static Border MakeMacSwitch(bool initial, Action<bool> onChanged)
    {
        var isOn = initial;
        var thumb = new Border
        {
            Width = 15,
            Height = 15,
            CornerRadius = new CornerRadius(7.5),
            Background = new SolidColorBrush(Colors.White),
            VerticalAlignment = VerticalAlignment.Center
        };
        var track = new Border
        {
            Width = 34,
            Height = 19,
            CornerRadius = new CornerRadius(9.5),
            Padding = new Thickness(2),
            Child = thumb
        };
        void Sync()
        {
            track.Background = new SolidColorBrush(isOn ? Hex(0x5E5E62) : Hex(0x363638));
            thumb.HorizontalAlignment = isOn ? HorizontalAlignment.Right : HorizontalAlignment.Left;
        }
        Sync();
        track.PointerPressed += (_, _) => { isOn = !isOn; Sync(); onChanged(isOn); };
        return track;
    }

    /// <summary>Borderless macOS-style popup button (value text + subtle up-down chevron; W3).</summary>
    public static Button MakeMacPopup(string[] items, int selectedIndex, Action<int> onSelected)
    {
        var idx = Math.Clamp(selectedIndex, 0, Math.Max(0, items.Length - 1));
        var label = new TextBlock
        {
            Text = items.Length > 0 ? items[idx] : "",
            FontSize = 13,
            Foreground = new SolidColorBrush(TextPrimary),
            VerticalAlignment = VerticalAlignment.Center
        };
        var chevrons = new StackPanel { Spacing = -3, VerticalAlignment = VerticalAlignment.Center };
        chevrons.Children.Add(new FontIcon { Glyph = "\uE70E", FontSize = 7, Foreground = new SolidColorBrush(TextPrimary) });
        chevrons.Children.Add(new FontIcon { Glyph = "\uE70D", FontSize = 7, Foreground = new SolidColorBrush(TextPrimary) });
        var badge = new Border
        {
            Width = 16,
            Height = 18,
            CornerRadius = new CornerRadius(4),
            Background = new SolidColorBrush(Color.FromArgb(32, 255, 255, 255)),
            Child = chevrons
        };
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        row.Children.Add(label);
        row.Children.Add(badge);

        var flyout = new MenuFlyout();
        for (var i = 0; i < items.Length; i++)
        {
            var choice = i;
            var mi = new MenuFlyoutItem { Text = items[i] };
            mi.Click += (_, _) => { idx = choice; label.Text = items[choice]; onSelected(choice); };
            flyout.Items.Add(mi);
        }

        return new Button
        {
            Content = row,
            Flyout = flyout,
            Padding = new Thickness(6, 3, 4, 3),
            BorderThickness = new Thickness(0),
            Background = new SolidColorBrush(Colors.Transparent),
            UseSystemFocusVisuals = false,
            IsTabStop = false
        };
    }

    /// <summary>Neutral grey ticked slider matching macOS Settings (no blue accent; W3).</summary>
    public static Grid MakeMacSlider(double min, double max, double step, double value, bool enabled, Action<double>? onChanged)
    {
        const double width = 176;
        var grid = new Grid { Width = width, Height = 22, Opacity = enabled ? 1.0 : 0.45 };

        var ticks = new Canvas { Width = width, Height = 22, IsHitTestVisible = false };
        var steps = Math.Max(1, (int)Math.Round((max - min) / step));
        for (var i = 0; i <= steps; i++)
        {
            var tx = 7 + (width - 14) * i / steps;
            var tick = new Border { Width = 1, Height = 5, Background = new SolidColorBrush(Color.FromArgb(72, 255, 255, 255)) };
            Canvas.SetLeft(tick, tx);
            Canvas.SetTop(tick, 14);
            ticks.Children.Add(tick);
        }
        grid.Children.Add(ticks);

        var track = new Border
        {
            Height = 4,
            CornerRadius = new CornerRadius(2),
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(6, -3, 6, 0),
            Background = new SolidColorBrush(Hex(0x454547))
        };
        grid.Children.Add(track);

        var thumbCanvas = new Canvas { Width = width, Height = 22 };
        var thumb = new Border
        {
            Width = 14,
            Height = 14,
            CornerRadius = new CornerRadius(7),
            Background = new SolidColorBrush(Hex(0xD4D4D8)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(90, 0, 0, 0)),
            BorderThickness = new Thickness(1)
        };
        Canvas.SetTop(thumb, 2);
        thumbCanvas.Children.Add(thumb);
        grid.Children.Add(thumbCanvas);

        void PositionThumb(double v)
        {
            var frac = Math.Clamp((v - min) / Math.Max(0.0001, max - min), 0, 1);
            Canvas.SetLeft(thumb, frac * (width - 14));
        }
        PositionThumb(value);

        if (enabled && onChanged != null)
        {
            void UpdateFromX(double x)
            {
                var frac = Math.Clamp((x - 7) / (width - 14), 0, 1);
                var raw = min + frac * (max - min);
                var snapped = Math.Clamp(Math.Round(raw / step) * step, min, max);
                PositionThumb(snapped);
                onChanged(snapped);
            }
            grid.PointerPressed += (_, e) => UpdateFromX(e.GetCurrentPoint(grid).Position.X);
            grid.PointerMoved += (_, e) => { if (e.GetCurrentPoint(grid).Properties.IsLeftButtonPressed) UpdateFromX(e.GetCurrentPoint(grid).Position.X); };
        }
        return grid;
    }

    public static Button MakeMacButton(string text, Action onClick, bool enabled = true)
    {
        var btn = new Button
        {
            Content = new TextBlock { Text = text, FontSize = 12, Foreground = new SolidColorBrush(TextPrimary), VerticalAlignment = VerticalAlignment.Center },
            Height = 22,
            MinHeight = 20,
            Padding = new Thickness(10, 0, 10, 0),
            CornerRadius = new CornerRadius(5),
            BorderThickness = new Thickness(0),
            Background = new SolidColorBrush(Hex(0x3A3A3C)),
            IsEnabled = enabled,
            Opacity = enabled ? 1.0 : 0.42,
            UseSystemFocusVisuals = false,
            IsTabStop = false
        };
        btn.Click += (_, _) => onClick();
        return btn;
    }

    public static TextBox MakeMacTextField(string text, string placeholder = "", double width = 220)
    {
        var tb = new TextBox
        {
            Text = text,
            PlaceholderText = placeholder,
            Width = width,
            FontSize = 13,
            TextAlignment = TextAlignment.Right,
            BorderThickness = new Thickness(0),
            Background = new SolidColorBrush(Colors.Transparent),
            Foreground = new SolidColorBrush(TextPrimary),
            Padding = new Thickness(4, 5, 2, 0),
            MinHeight = 22,
            VerticalAlignment = VerticalAlignment.Center,
            UseSystemFocusVisuals = false
        };
        return tb;
    }

    public static Border MakeCard(UIElement child, Thickness? padding = null, double radius = 10) => new()
    {
        Background = new SolidColorBrush(BgCard),
        BorderBrush = new SolidColorBrush(BorderSubtle),
        BorderThickness = new Thickness(1),
        CornerRadius = new CornerRadius(radius),
        Padding = padding ?? new Thickness(14),
        Child = child
    };

    public static Border MakeGroupedCard(IEnumerable<UIElement> rows, double rowMinHeight = 31)
    {
        var stack = new StackPanel { Spacing = 0 };
        var first = true;
        foreach (var row in rows)
        {
            if (!first)
                stack.Children.Add(new Border { Height = 1, Margin = new Thickness(14, 0, 14, 0), Background = new SolidColorBrush(DividerColor) });
            first = false;
            stack.Children.Add(new Border { MinHeight = rowMinHeight, Padding = new Thickness(14, 4, 14, 4), Child = row });
        }
        return new Border
        {
            Background = new SolidColorBrush(BgCard),
            BorderBrush = new SolidColorBrush(BorderSubtle),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(10),
            Child = stack
        };
    }

    public static TextBlock MakeCaption(string text, double size = 11) => new()
    {
        Text = text, FontSize = size, Foreground = new SolidColorBrush(TextSecondary), TextWrapping = TextWrapping.Wrap
    };

    public static TextBlock MakeGroupFooter(string text) => new()
    {
        Text = text, FontSize = 11, Foreground = new SolidColorBrush(TextSecondary), TextWrapping = TextWrapping.Wrap, Margin = new Thickness(14, 4, 14, 6)
    };

    public static TextBlock MakeSectionLabel(string text) => new()
    {
        Text = text, FontSize = 12, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(TextSecondary), Margin = new Thickness(14, 10, 0, 4)
    };

    public static Border MakePillBadge(string text, Color tint) => new()
    {
        HorizontalAlignment = HorizontalAlignment.Left,
        Background = new SolidColorBrush(Color.FromArgb(46, tint.R, tint.G, tint.B)),
        CornerRadius = new CornerRadius(999),
        Padding = new Thickness(10, 3, 10, 3),
        Child = new TextBlock { Text = text, FontSize = 11, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(tint) }
    };

    public static Border MakeKeycap(string text) => new()
    {
        Width = 113,
        Height = 18,
        Background = new SolidColorBrush(Hex(0x3A3A3C)),
        BorderBrush = new SolidColorBrush(Color.FromArgb(30, 255, 255, 255)),
        BorderThickness = new Thickness(1),
        CornerRadius = new CornerRadius(5),
        Child = new TextBlock
        {
            Text = text,
            FontSize = 12,
            FontWeight = Microsoft.UI.Text.FontWeights.Medium,
            Foreground = new SolidColorBrush(TextPrimary),
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center
        }
    };

    public static Grid MakeLabeledRow(string label, FrameworkElement control, string? subtitle = null)
    {
        var grid = new Grid { ColumnSpacing = 12 };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var left = new StackPanel { Spacing = 2, VerticalAlignment = VerticalAlignment.Center };
        left.Children.Add(new TextBlock { Text = label, FontSize = 13, Foreground = new SolidColorBrush(TextPrimary), TextWrapping = TextWrapping.Wrap });
        if (!string.IsNullOrEmpty(subtitle)) left.Children.Add(MakeCaption(subtitle, 11));
        Grid.SetColumn(left, 0);
        grid.Children.Add(left);

        control.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(control, 1);
        grid.Children.Add(control);
        return grid;
    }

    public static Color Hex(uint rgb) =>
        Color.FromArgb(255, (byte)((rgb >> 16) & 0xFF), (byte)((rgb >> 8) & 0xFF), (byte)(rgb & 0xFF));

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] private static extern bool GetWindowRect(nint hwnd, out RECT rect);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(nint hwnd);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(nint hwnd, int attr, out RECT rect, int size);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(nint hwnd, int attr, ref int val, int size);
}
