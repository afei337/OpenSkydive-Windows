using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The output card's own floating window, matching macOS <c>OutputFloat.swift</c>. While a run goes on, only
/// <see cref="RunBadge"/> shows at the top; the result (finished, failed, or queued) then appears where the run
/// acted (just under the agent's last cursor, on any monitor), or under the command bar when no step had a point.
/// Width hugs the text when collapsed; a dragged card stays put; it takes focus only when clicked.
/// </summary>
internal sealed class OutputFloat : IDisposable
{
    const double MarginDip = 14;
    const double FullPanelWidth = 560 + 2 * MarginDip;
    const double UnderTipDip = 60;
    const double OverTipDip = 18;
    const double PillHeight = 40;
    const double TranscriptHeight = 230;
    const double PillInset = 16;

    readonly HudModel model;
    readonly Func<(int X, int Y, int W, int H)> barFrame;
    readonly Window window;
    readonly HudBackdrop backdrop = new();
    readonly nint hwnd;
    readonly OutputCard card;
    readonly Grid contentHost;
    readonly Canvas scaleHost;
    readonly ScaleTransform scaleTransform = new();
    ScreenPoint? lastTip;
    HudPhase lastPhase = HudPhase.Idle;
    bool lastOutputOpen;
    double scale = 1.0;
    bool visible;
    bool pinned;
    int placedX, placedY, placedW, placedH;

    public OutputFloat(HudModel model, Func<(int X, int Y, int W, int H)> barFrame)
    {
        this.model = model;
        this.barFrame = barFrame;

        window = new Window { Title = "OpenSkydive Output", SystemBackdrop = backdrop };
        hwnd = WinRT.Interop.WindowNative.GetWindowHandle(window);
        HudWin32.ConfigureFloatingWindow(window, hwnd, noActivate: true);

        card = new OutputCard(
            onToggleExpand: () =>
            {
                model.SetOutputOpen(!model.OutputOpen);
            },
            onDismiss: () => model.DismissOutput(),
            onDragStarted: BeginDrag,
            onRequestFocus: TakeFocusForCopy);
        card.SizeChanged += (_, _) => { if (visible) ResizeForContent(); };

        contentHost = new Grid
        {
            Padding = new Thickness(MarginDip),
            RequestedTheme = ElementTheme.Dark,
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Top,
        };
        contentHost.Children.Add(card);
        contentHost.RenderTransform = scaleTransform;
        contentHost.RenderTransformOrigin = new Point(0, 0);

        scaleHost = new Canvas { Background = new SolidColorBrush(Colors.Transparent) };
        scaleHost.Children.Add(contentHost);
        window.Content = scaleHost;
        scaleHost.LayoutUpdated += (_, _) => UpdateBackdropShapes();

        model.StateChanged += OnModelChanged;
    }

    /// <summary>Records where the bar's run acted (physical screen pixels) so the result appears under the cursor there.</summary>
    public void Follow(ScreenPoint pointPx)
    {
        lastTip = pointPx;
        if (!visible || pinned) return;
        var (wPx, hPx) = MeasurePixelSize(HudWin32.MonitorDpiAt((int)Math.Round(pointPx.X), (int)Math.Round(pointPx.Y)));
        var (x, y) = FrameNear(pointPx, wPx, hPx);
        if (Math.Abs(x - placedX) <= 4 && Math.Abs(y - placedY) <= 4) return;
        placedX = x; placedY = y; placedW = wPx; placedH = hPx;
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, x, y, wPx, hPx, HudWin32.SWP_NOACTIVATE);
        UpdateBackdropShapes();
    }

    /// <summary>
    /// An agent's step lands at <paramref name="pointPx"/> (physical screen pixels). When the card lies over that
    /// point it gives way: a background click there must reach the app below, and some controls (a WinForms button)
    /// ignore a click while another window covers them; the helper waits for the card before it clicks. The card
    /// moves under the command bar, or is dismissed when it would cover the point there too.
    /// </summary>
    public void Dodge(ScreenPoint pointPx)
    {
        if (!visible || !Covers(placedX, placedY, placedW, placedH, pointPx)) return;
        var (x, y) = FrameUnderBar(placedW, placedH, Math.Max(96u, HudWin32.GetDpiForWindow(hwnd)));
        if (Covers(x, y, placedW, placedH, pointPx))
        {
            // A queued task waits on the card; dismissing would drop it.
            if (model.Phase != HudPhase.Queued) model.DismissOutput();
            return;
        }
        placedX = x; placedY = y; pinned = true;
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, x, y, placedW, placedH, HudWin32.SWP_NOACTIVATE);
        UpdateBackdropShapes();
    }

    /// <summary>Whether the window rect, with a little slack for the edge of a control beside it, holds the point.</summary>
    static bool Covers(int x, int y, int w, int h, ScreenPoint p)
    {
        const int Slack = 12;
        return p.X >= x - Slack && p.X < x + w + Slack && p.Y >= y - Slack && p.Y < y + h + Slack;
    }

    public void SetScale(double value)
    {
        scale = HudScale.Clamp(value);
        scaleTransform.ScaleX = scaleTransform.ScaleY = scale;
        if (visible) ResizeForContent();
    }

    void OnModelChanged()
    {
        var phase = model.Phase;
        if (phase == HudPhase.Running && lastPhase != HudPhase.Running) lastTip = null;
        var openChanged = model.OutputOpen != lastOutputOpen;
        lastPhase = phase;
        lastOutputOpen = model.OutputOpen;

        if (phase is HudPhase.Idle or HudPhase.Running)
        {
            Vanish();
            return;
        }

        card.Update(model);
        if (!visible) Appear();
        else if (openChanged) ResizeForContent();
        else window.DispatcherQueue.TryEnqueue(ResizeForContent);
    }

    void Appear()
    {
        pinned = false;
        HudWin32.SetNoActivate(hwnd, true);
        var anchor = lastTip is { } t ? ((int)Math.Round(t.X), (int)Math.Round(t.Y)) : BarAnchor();
        var dpi = HudWin32.MonitorDpiAt(anchor.Item1, anchor.Item2);
        var (wPx, hPx) = MeasurePixelSize(dpi);
        var (x, y) = lastTip is { } tip ? FrameNear(tip, wPx, hPx) : FrameUnderBar(wPx, hPx, dpi);
        placedX = x; placedY = y; placedW = wPx; placedH = hPx;
        visible = true;
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, x, y, wPx, hPx, HudWin32.SWP_NOACTIVATE);
        window.AppWindow.Show(activateWindow: false);
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, x, y, wPx, hPx,
            HudWin32.SWP_NOACTIVATE | HudWin32.SWP_SHOWWINDOW);
        window.DispatcherQueue.TryEnqueue(() => { ResizeForContent(); UpdateBackdropShapes(); });
    }

    void Vanish()
    {
        if (!visible) return;
        visible = false;
        pinned = false;
        HudWin32.SetNoActivate(hwnd, true);
        HudWin32.ShowWindow(hwnd, HudWin32.SW_HIDE);
    }

    void ResizeForContent()
    {
        if (!visible) return;
        var dpi = Math.Max(96u, HudWin32.GetDpiForWindow(hwnd));
        var (wPx, hPx) = MeasurePixelSize(dpi);
        if (Math.Abs(wPx - placedW) <= 1 && Math.Abs(hPx - placedH) <= 1)
        {
            UpdateBackdropShapes();
            return;
        }
        var (x, y) = ClampToMonitor(placedX, placedY, wPx, hPx, placedX + wPx / 2, placedY);
        placedX = x; placedY = y; placedW = wPx; placedH = hPx;
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, x, y, wPx, hPx, HudWin32.SWP_NOACTIVATE);
        UpdateBackdropShapes();
    }

    (int W, int H) MeasurePixelSize(uint dpi)
    {
        // Unbounded height: a wrapped result makes the collapsed card taller than one 40 DIP row.
        card.Measure(new Size(560, double.PositiveInfinity));
        var cardW = model.OutputOpen
            ? 560.0
            : (card.ActualWidth > 1 ? card.ActualWidth : card.DesiredSize.Width);
        if (cardW < 40) cardW = 560;
        var dipW = Math.Clamp(cardW, 80, 560) + 2 * MarginDip;
        var dipH = 2 * MarginDip + (model.OutputOpen
            ? PillHeight + TranscriptHeight + PillInset
            : Math.Max(PillHeight, Math.Ceiling(card.DesiredSize.Height)));
        var pxScale = scale * dpi / 96.0;
        return ((int)Math.Ceiling(dipW * pxScale), (int)Math.Ceiling(dipH * pxScale));
    }

    (int X, int Y) FrameNear(ScreenPoint tip, int wPx, int hPx)
    {
        var dpi = HudWin32.MonitorDpiAt((int)Math.Round(tip.X), (int)Math.Round(tip.Y));
        var pxScale = scale * dpi / 96.0;
        var m = MarginDip * pxScale;
        var x = (int)Math.Round(tip.X - m - 8 * pxScale);
        var y = (int)Math.Round(tip.Y + UnderTipDip * pxScale - m);
        var work = HudPlacement.WorkAreaAt((int)Math.Round(tip.X), (int)Math.Round(tip.Y));
        if (y + hPx > work.Bottom)
            y = (int)Math.Round(tip.Y - OverTipDip * pxScale - hPx + m);
        return ClampToMonitor(x, y, wPx, hPx, (int)Math.Round(tip.X), (int)Math.Round(tip.Y));
    }

    (int X, int Y) FrameUnderBar(int wPx, int hPx, uint dpi)
    {
        var bar = barFrame();
        var pxScale = scale * dpi / 96.0;
        var fullW = (int)Math.Round(FullPanelWidth * pxScale);
        var x = bar.X + (bar.W - fullW) / 2;
        var y = bar.Y + bar.H - (int)Math.Round(MarginDip * pxScale);
        return ClampToMonitor(x, y, wPx, hPx, bar.X + bar.W / 2, bar.Y + bar.H);
    }

    (int X, int Y) BarAnchor()
    {
        var bar = barFrame();
        return (bar.X + bar.W / 2, bar.Y + bar.H);
    }

    static (int X, int Y) ClampToMonitor(int x, int y, int wPx, int hPx, int refX, int refY)
    {
        var work = HudPlacement.WorkAreaAt(refX, refY);
        var cx = Math.Clamp(x, work.Left, Math.Max(work.Left, work.Right - wPx));
        var cy = Math.Clamp(y, work.Top, Math.Max(work.Top, work.Bottom - hPx));
        return (cx, cy);
    }

    void BeginDrag()
    {
        HudWin32.ReleaseCapture();
        HudWin32.SendMessage(hwnd, 0x00A1 /* WM_NCLBUTTONDOWN */, 2 /* HTCAPTION */, 0);
        var pos = window.AppWindow.Position;
        placedX = pos.X;
        placedY = pos.Y;
        pinned = true;
    }

    void TakeFocusForCopy()
    {
        HudWin32.SetNoActivate(hwnd, false);
        HudFocus.TakeForeground(hwnd);
    }

    void UpdateBackdropShapes()
    {
        if (!visible || scaleHost.XamlRoot is not { } root) return;
        backdrop.SetShapes(HudGlass.Shapes(scaleHost, root.RasterizationScale), new System.Numerics.Vector2(placedW, placedH));
    }

    public void Dispose()
    {
        model.StateChanged -= OnModelChanged;
        window.Close();
    }
}
