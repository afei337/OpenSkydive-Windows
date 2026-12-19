using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Compact running indicator matching macOS <c>RunBadge.swift</c>: while the command bar's run goes on and the
/// bar is put away, only our brand mark and a small dark-glass status capsule (activity text + stop control) stay
/// at the top of the screen. A click on the mark brings the bar back to steer; the window never takes keyboard focus.
/// </summary>
internal sealed class RunBadge : IDisposable
{
    const double BaseWidth = 340;
    const double BaseHeight = 96;

    readonly HudModel model;
    readonly Func<bool> barVisible;
    readonly Func<(int X, int Y, int W, int H)> barFrame;
    readonly Window window;
    readonly HudBackdrop backdrop = new();
    readonly nint hwnd;
    readonly Canvas scaleHost;
    readonly ScaleTransform scaleTransform = new();
    readonly TextBlock activityText;
    double scale = 1.0;
    bool visible;

    public RunBadge(HudModel model, Action openBar, Func<bool> barVisible, Func<(int X, int Y, int W, int H)> barFrame)
    {
        this.model = model;
        this.barVisible = barVisible;
        this.barFrame = barFrame;

        window = new Window { Title = "OpenSkydive Running", SystemBackdrop = backdrop };
        hwnd = WinRT.Interop.WindowNative.GetWindowHandle(window);
        HudWin32.ConfigureFloatingWindow(window, hwnd, noActivate: true);

        var root = new StackPanel
        {
            Width = BaseWidth,
            Spacing = 6,
            Padding = new Thickness(0, 10, 0, 0),
            HorizontalAlignment = HorizontalAlignment.Center,
            RequestedTheme = ElementTheme.Dark,
        };

        var markBtn = ControlPalette.CreateBareButton();
        markBtn.Width = markBtn.MinWidth = 34;
        markBtn.Height = markBtn.MinHeight = 34;
        markBtn.HorizontalAlignment = HorizontalAlignment.Center;
        markBtn.Content = BuildMarkVisual();
        markBtn.Click += (_, _) => openBar();
        HoverTip.Attach(markBtn, Loc.T("Badge_OpenBar"));

        activityText = new TextBlock
        {
            FontFamily = new FontFamily("Segoe UI Variable Small"),
            FontSize = 11,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            MaxWidth = 264,
            VerticalAlignment = VerticalAlignment.Center,
        };

        var stopVisual = new Grid
        {
            Width = 16,
            Height = 16,
            CornerRadius = new CornerRadius(8),
            Background = new SolidColorBrush(Colors.White),
        };
        stopVisual.Children.Add(new Border
        {
            Width = 6,
            Height = 6,
            CornerRadius = new CornerRadius(1.5),
            Background = new SolidColorBrush(Color.FromArgb(217, 0, 0, 0)),
        });

        var stopBtn = ControlPalette.CreateBareButton();
        stopBtn.Width = stopBtn.MinWidth = 16;
        stopBtn.Height = stopBtn.MinHeight = 16;
        stopBtn.VerticalAlignment = VerticalAlignment.Center;
        stopBtn.Content = stopVisual;
        stopBtn.Click += (_, _) => model.Stop();
        HoverTip.Attach(stopBtn, Loc.T("Badge_Stop"));

        var capsuleRow = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 6,
            Padding = new Thickness(10, 0, 4, 0),
            VerticalAlignment = VerticalAlignment.Center,
        };
        capsuleRow.Children.Add(activityText);
        capsuleRow.Children.Add(stopBtn);

        var capsuleHost = new Grid
        {
            Height = 24,
            MaxWidth = 300,
            CornerRadius = new CornerRadius(12),
            HorizontalAlignment = HorizontalAlignment.Center,
        };
        HudGlass.Dress(capsuleHost, 12);
        capsuleHost.Children.Add(capsuleRow);

        root.Children.Add(markBtn);
        root.Children.Add(capsuleHost);
        root.RenderTransform = scaleTransform;
        root.RenderTransformOrigin = new Windows.Foundation.Point(0, 0);

        scaleHost = new Canvas { Background = new SolidColorBrush(Colors.Transparent) };
        scaleHost.Children.Add(root);
        window.Content = scaleHost;
        scaleHost.LayoutUpdated += (_, _) => UpdateBackdropShapes();

        model.StateChanged += OnModelChanged;
        OnModelChanged();
    }

    public void SetScale(double value)
    {
        scale = HudScale.Clamp(value);
        scaleTransform.ScaleX = scaleTransform.ScaleY = scale;
        if (visible) Place();
    }

    /// <summary>Shows the badge while the bar's run goes on and the bar is away; call whenever the bar shows or hides.</summary>
    public void Sync(bool? running = null)
    {
        var shouldShow = (running ?? model.Phase == HudPhase.Running) && !barVisible();
        if (!shouldShow)
        {
            if (visible)
            {
                visible = false;
                HudWin32.ShowWindow(hwnd, HudWin32.SW_HIDE);
            }
            return;
        }

        activityText.Text = string.IsNullOrEmpty(model.Activity) ? Loc.T("Bar_Planning") : model.Activity;
        if (!visible) Place();
        visible = true;
        window.AppWindow.Show(activateWindow: false);
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, 0, 0, 0, 0,
            HudWin32.SWP_NOMOVE | HudWin32.SWP_NOSIZE | HudWin32.SWP_NOACTIVATE | HudWin32.SWP_SHOWWINDOW);
        UpdateBackdropShapes();
    }

    void OnModelChanged()
    {
        activityText.Text = string.IsNullOrEmpty(model.Activity) ? Loc.T("Bar_Planning") : model.Activity;
        Sync();
    }

    void Place()
    {
        var bar = barFrame();
        var dpi = HudWin32.MonitorDpiAt(bar.X + bar.W / 2, bar.Y);
        var (wPx, hPx) = TargetPixelSize(dpi);
        var x = bar.X + (bar.W - wPx) / 2;
        var y = bar.Y;
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, x, y, wPx, hPx, HudWin32.SWP_NOACTIVATE);
        UpdateBackdropShapes();
    }

    (int W, int H) TargetPixelSize(uint dpi) =>
        ((int)Math.Ceiling(BaseWidth * scale * dpi / 96.0), (int)Math.Ceiling(BaseHeight * scale * dpi / 96.0));

    void UpdateBackdropShapes()
    {
        if (!visible || scaleHost.XamlRoot is not { } root) return;
        var dpi = Math.Max(96u, HudWin32.GetDpiForWindow(hwnd));
        var (wPx, hPx) = TargetPixelSize(dpi);
        backdrop.SetShapes(HudGlass.Shapes(scaleHost, root.RasterizationScale), new System.Numerics.Vector2(wPx, hPx));
    }

    static UIElement BuildMarkVisual()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "Assets", "companion-256.png");
        if (!File.Exists(path)) path = Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.png");
        var host = new Grid { Width = 34, Height = 34, Background = new SolidColorBrush(Color.FromArgb(3, 0, 0, 0)), CornerRadius = new CornerRadius(17) };
        if (File.Exists(path))
            host.Children.Add(new Image { Source = new BitmapImage(new Uri(path)), Width = 34, Height = 34 });
        return host;
    }

    public void Dispose()
    {
        model.StateChanged -= OnModelChanged;
        window.Close();
    }
}
