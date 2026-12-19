using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Companion;
using OpenSkydive.Win.Shell;
using WinRT.Interop;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Borderless, topmost, transparent command bar window: summoned by the Settings shortcut (Ctrl+Space, or
/// Ctrl+Alt+Space where an input method owns it), stopped by Esc / the stop shortcut, voiced by Left Ctrl, scaled
/// 70–160 %, and non-activating unless typing.
/// </summary>
public sealed class HudWindow : IDisposable
{
    const double BaseWidth = 600;
    const double BaseHeight = 136;
    const double ExpandedExtra = 340;

    readonly Window window;
    readonly HudBackdrop backdrop = new();
    readonly nint hwnd;
    readonly HudView view;
    readonly Canvas scaleHost;
    readonly ScaleTransform scaleTransform = new();
    readonly PanelFlight flight = new();
    readonly HotkeyCenter hotkeys;
    readonly VoiceKeyMonitor voiceKey;
    readonly CursorCompanion companion;
    readonly RunBadge runBadge;
    readonly OutputFloat outputFloat;
    readonly TaskBoard board = new();
    nint previousForeground;
    double scale = 1.0;
    bool visible;
    int placedX, placedY, placedW;
    bool hasPlaced;
    bool hasUserDragged;
    bool hasCliScale;
    bool focusPending;
    (bool WasVisible, string Draft)? beforeHold;

    public HudModel Model { get; }
    public bool IsVisible => visible;

    public HudWindow(string serviceUrl = "http://127.0.0.1:18790", Action? onOpenSettings = null)
    {
        window = new Window { Title = "OpenSkydive Command Bar", SystemBackdrop = backdrop };
        hwnd = WindowNative.GetWindowHandle(window);
        HudWin32.ConfigureFloatingWindow(window, hwnd, noActivate: false);

        Model = new HudModel(window.DispatcherQueue, serviceUrl);
        companion = new CursorCompanion(window.DispatcherQueue);
        runBadge = new RunBadge(Model, () => Show(takeKey: true), () => visible, BarFramePx);
        outputFloat = new OutputFloat(Model, BarFramePx);
        view = new HudView(Model, board, onOpenSettings ?? (() => { }), ResizeForContent);
        view.DragStarted += BeginWindowDrag;
        view.ScaleRequested += StepScale;
        view.EscapeRequested += HandleEscape;
        view.InputPressed += () => { if (visible) TakeKeyboard(); };
        view.RenderTransform = scaleTransform;
        view.RenderTransformOrigin = new Windows.Foundation.Point(0, 0);

        scaleHost = new Canvas { Background = new SolidColorBrush(Colors.Transparent) };
        scaleHost.Children.Add(view);
        window.Content = scaleHost;
        scaleHost.LayoutUpdated += (_, _) => UpdateBackdropShapes();

        var cli = Environment.GetCommandLineArgs();
        for (var i = 0; i < cli.Length - 1; i++)
            if (cli[i].Equals("-hudScale", StringComparison.OrdinalIgnoreCase) && double.TryParse(cli[i + 1], out var s))
            {
                scale = HudScale.Clamp(s);
                scaleTransform.ScaleX = scaleTransform.ScaleY = scale;
                runBadge.SetScale(scale);
                outputFloat.SetScale(scale);
                hasCliScale = true;
            }

        hotkeys = new HotkeyCenter(hwnd);
        hotkeys.RegisterFromPrefs(summon: Toggle, stop: () => Model.Stop());
        view.Refresh();

        voiceKey = new VoiceKeyMonitor(window.DispatcherQueue);
        voiceKey.Tapped += () => { if (Model.IsListening) Model.ToggleListening(); else { Show(takeKey: true); Model.StartVoice(continuous: true); } };
        voiceKey.HoldStarted += () => { if (Model.IsListening) return; beforeHold = (visible, Model.Text); Show(takeKey: true); Model.StartVoice(continuous: false); };
        voiceKey.HoldEnded += () => { if (Model.IsListening) Model.ToggleListening(); };
        voiceKey.HoldAborted += () =>
        {
            if (beforeHold is not { } b) return;
            beforeHold = null;
            if (Model.IsListening) Model.Stop();
            Model.Text = b.Draft;
            if (!b.WasVisible && !Model.IsBusy) Hide();
        };
        voiceKey.Watch(VoiceKeyChoice.LeftControl);

        Model.StepReceived += (id, agent, pt, line) =>
        {
            companion.Follow(id, agent, pt, line);
            // Any agent's step, the bar's own or another client's: the result card must not cover where it acts.
            if (pt is { } at) outputFloat.Dodge(at);
            if (Model.Phase == HudPhase.Running && !id.StartsWith("mcp:", StringComparison.Ordinal))
            {
                board.Remove(id);
                if (pt is { } p) outputFloat.Follow(p);
            }
            else board.Step(id, agent, line);
        };
        Model.RunStarted += () => { if (!Model.IsListening) { HideForRun(); runBadge.Sync(running: true); } };
        Model.RunEnded += id => { if (id is not null) companion.Dismiss(id, 1.8); };
        window.Activated += (_, e) =>
        {
            if (e.WindowActivationState != WindowActivationState.Deactivated && visible && focusPending)
                window.DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, FocusInputNow);
            if (e.WindowActivationState == WindowActivationState.Deactivated && visible && !Model.IsBusy && string.IsNullOrEmpty(Model.Text))
                Hide();
        };
    }

    public void Toggle() { if (visible) Hide(); else Show(takeKey: true); }

    public void Show(bool takeKey = true)
    {
        var fg = HudWin32.GetForegroundWindow();
        if (fg != 0 && fg != hwnd) previousForeground = fg;

        HudWin32.SetNoActivate(hwnd, !takeKey);
        PositionAndResize();
        if (takeKey)
        {
            window.Activate();
            TakeKeyboard();
            // Summoning the bar starts listening when Settings > Voice asks for it (macOS HUDController listenOnOpen).
            if (AppPrefs.Shared.ListenOnOpen && !Model.IsListening) Model.ToggleListening();
        }
        else
        {
            window.AppWindow.Show(activateWindow: false);
        }
        if (window.AppWindow.Presenter is OverlappedPresenter p) p.IsAlwaysOnTop = true;
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, 0, 0, 0, 0,
            HudWin32.SWP_NOMOVE | HudWin32.SWP_NOSIZE | HudWin32.SWP_NOACTIVATE | HudWin32.SWP_SHOWWINDOW);
        visible = true;
        runBadge.Sync();
        var cli = Environment.GetCommandLineArgs();
        if (cli.Any(a => a.Equals("--agent-menu-open", StringComparison.OrdinalIgnoreCase)))
            view.SetAgentMenuOpen(true);
        if (cli.Any(a => a.Equals("--voice-menu-open", StringComparison.OrdinalIgnoreCase)))
            view.SetVoiceMenuOpen(true);
        window.DispatcherQueue.TryEnqueue(() => { view.Refresh(); ResizeForContent(); });
    }

    public void Hide()
    {
        if (!visible) return;
        visible = false;
        focusPending = false;
        flight.Land(view, () =>
        {
            HudWin32.ShowWindow(hwnd, HudWin32.SW_HIDE);
            RestorePreviousForeground();
            runBadge.Sync();
        });
    }

    void HideForRun()
    {
        visible = false;
        focusPending = false;
        HudWin32.ShowWindow(hwnd, HudWin32.SW_HIDE);
        RestorePreviousForeground();
    }

    public void StepScale(int steps) { hasCliScale = false; SetScale(HudScale.Stepped(scale, steps)); }

    public void SetScale(double value)
    {
        if (hasCliScale) return;
        scale = HudScale.Clamp(value);
        scaleTransform.ScaleX = scaleTransform.ScaleY = scale;
        runBadge.SetScale(scale);
        outputFloat.SetScale(scale);
        if (!visible) return;
        if (!hasUserDragged) PositionAndResize();
        else ResizeForContent();
    }

    public void PreviewCompanions() => companion.Preview();

    public void ApplyPreviewState(string state)
    {
        Model.ApplyPreview(state, board);
        view.Refresh();
        ResizeForContent();
    }

    /// <summary>
    /// Gives the bar the keyboard: drop the no-activate style, win the foreground from whatever app had it, and
    /// focus the text box once the window is active (a Focus call before activation is dropped).
    /// </summary>
    void TakeKeyboard()
    {
        HudWin32.SetNoActivate(hwnd, false);
        focusPending = true;
        HudFocus.TakeForeground(hwnd);
        FocusInputNow();
        window.DispatcherQueue.TryEnqueue(Microsoft.UI.Dispatching.DispatcherQueuePriority.Low, FocusInputNow);
    }

    void FocusInputNow()
    {
        if (!visible && !focusPending) return;
        if (view.FocusInput() && HudWin32.GetForegroundWindow() == hwnd) focusPending = false;
    }

    // The blurred desktop shows only inside the glass shapes.
    void UpdateBackdropShapes()
    {
        if (!visible || scaleHost.XamlRoot is not { } root) return;
        var (wPx, hPx) = TargetPixelSize();
        backdrop.SetShapes(HudGlass.Shapes(scaleHost, root.RasterizationScale), new System.Numerics.Vector2(wPx, hPx));
    }

    void HandleEscape() { if (Model.IsBusy) Model.Stop(); else Hide(); }

    (int X, int Y, int W, int H) BarFramePx()
    {
        var (wPx, hPx) = TargetPixelSize();
        if (hasPlaced) return (placedX, placedY, placedW, hPx);
        var (x, y, _) = HudPlacement.ComputePosition(wPx, hPx);
        return (x, y, wPx, hPx);
    }

    void PositionAndResize()
    {
        var (wPx, hPx) = TargetPixelSize();
        var (x, y, _) = HudPlacement.ComputePosition(wPx, hPx);
        placedX = x;
        placedY = y;
        placedW = wPx;
        hasPlaced = true;
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, x, y, wPx, hPx, HudWin32.SWP_NOACTIVATE);
        UpdateBackdropShapes();
    }

    void ResizeForContent()
    {
        if (!visible) return;
        var (wPx, hPx) = TargetPixelSize();
        if (!hasPlaced) { PositionAndResize(); return; }
        var newX = placedX + (placedW - wPx) / 2;
        placedX = newX;
        placedW = wPx;
        HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, placedX, placedY, wPx, hPx, HudWin32.SWP_NOACTIVATE);
        UpdateBackdropShapes();
    }

    (int W, int H) TargetPixelSize()
    {
        var dpi = Math.Max(96u, HudWin32.GetDpiForWindow(hwnd));
        var dipH = BaseHeight + (Model.Expanded ? ExpandedExtra : 0) + board.HeightForItems();
        return ((int)Math.Ceiling(BaseWidth * scale * dpi / 96.0), (int)Math.Ceiling(dipH * scale * dpi / 96.0));
    }

    void BeginWindowDrag()
    {
        HudWin32.ReleaseCapture();
        HudWin32.SendMessage(hwnd, 0x00A1 /* WM_NCLBUTTONDOWN */, 2 /* HTCAPTION */, 0);
        var pos = window.AppWindow.Position;
        placedX = pos.X;
        placedY = pos.Y;
        hasPlaced = true;
        hasUserDragged = true;
        HudPlacement.Save(pos.X, pos.Y);
    }

    void RestorePreviousForeground()
    {
        if (previousForeground != 0 && previousForeground != hwnd)
            HudWin32.SetForegroundWindow(previousForeground);
    }

    public void Dispose()
    {
        hotkeys.Dispose();
        voiceKey.Dispose();
        runBadge.Dispose();
        outputFloat.Dispose();
        companion.Dispose();
        Model.Dispose();
        window.Close();
    }
}
