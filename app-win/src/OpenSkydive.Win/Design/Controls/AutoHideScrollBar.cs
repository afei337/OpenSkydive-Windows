using System.Runtime.CompilerServices;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Windows.System;

namespace OpenSkydive.Design.Controls;

/// <summary>
/// Auto-hiding scrollbar chrome for WinUI 3 <see cref="ScrollViewer"/>s: hides bars at rest,
/// reveals on scroll or direct bar hover, and fades out after an idle delay.
/// </summary>
public static class AutoHideScrollBar
{
    static readonly TimeSpan IdleHideDelay = TimeSpan.FromMilliseconds(850);
    static readonly TimeSpan UserInputWindow = TimeSpan.FromMilliseconds(1200);
    static readonly TimeSpan InitialSettleWindow = TimeSpan.FromMilliseconds(1500);
    static readonly TimeSpan FadeDuration = TimeSpan.FromMilliseconds(180);
    static readonly ConditionalWeakTable<ScrollViewer, Controller> Controllers = new();

    public static void Attach(ScrollViewer scroller) =>
        Controllers.GetValue(scroller, static s => new Controller(s)).EnableAutoHide();

    public static void SetTopInset(ScrollViewer scroller, double top, double bottom = 0) =>
        Controllers.GetValue(scroller, static s => new Controller(s)).SetInsets(top, bottom);

    public static void AttachWindow(Window window)
    {
        var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(200) };
        timer.Tick += (_, _) =>
        {
            timer.Stop();
            if (window.Content is not FrameworkElement root) return;
            ScanTree(root);
            if (root.XamlRoot is { } xamlRoot)
                foreach (var popup in VisualTreeHelper.GetOpenPopupsForXamlRoot(xamlRoot))
                    if (popup.Child is not null) ScanTree(popup.Child);
        };
        void Schedule(object? s, object e) { if (!timer.IsEnabled) timer.Start(); }
        if (window.Content is FrameworkElement fe) { fe.LayoutUpdated += Schedule; timer.Start(); }
        window.Activated += Schedule;
    }

    static void ScanTree(DependencyObject node)
    {
        if (node is ScrollViewer sv && !Controllers.TryGetValue(sv, out _)) Attach(sv);
        var count = VisualTreeHelper.GetChildrenCount(node);
        for (var i = 0; i < count; i++) ScanTree(VisualTreeHelper.GetChild(node, i));
    }

    sealed class Controller
    {
        readonly ScrollViewer sv;
        readonly DispatcherTimer hideTimer = new() { Interval = IdleHideDelay };
        ScrollBar? vBar, hBar;
        FrameworkElement? separator;
        bool partsBound, waitingLayout, autoHide, pointerOverV, pointerOverH, directManipulating;
        double topInset, bottomInset, lastV, lastH;
        DateTime loadedUtc, lastUserInputUtc;

        public Controller(ScrollViewer scroller)
        {
            sv = scroller;
            lastV = sv.VerticalOffset;
            lastH = sv.HorizontalOffset;
            hideTimer.Tick += (_, _) => { hideTimer.Stop(); HideIfIdle(); };
            sv.Loaded += OnLoaded;
            sv.Unloaded += (_, _) => { hideTimer.Stop(); pointerOverV = pointerOverH = directManipulating = false; };
            sv.ViewChanged += OnViewChanged;
            sv.DirectManipulationStarted += (_, _) => { directManipulating = true; lastUserInputUtc = DateTime.UtcNow; };
            sv.DirectManipulationCompleted += (_, _) => { directManipulating = false; ScheduleHide(); };
            sv.AddHandler(UIElement.PointerWheelChangedEvent, new PointerEventHandler((_, _) => lastUserInputUtc = DateTime.UtcNow), true);
            sv.AddHandler(UIElement.KeyDownEvent, new KeyEventHandler(OnKeyDown), true);
        }

        public void EnableAutoHide() { autoHide = true; if (sv.IsLoaded) { EnsureParts(); ApplyIdleState(); } }

        public void SetInsets(double top, double bottom)
        {
            topInset = Math.Max(0, top);
            bottomInset = Math.Max(0, bottom);
            autoHide = true;
            if (sv.IsLoaded) { EnsureParts(); ApplyInsets(); ApplyIdleState(); }
        }

        void OnLoaded(object sender, RoutedEventArgs e)
        {
            loadedUtc = DateTime.UtcNow;
            lastV = sv.VerticalOffset;
            lastH = sv.HorizontalOffset;
            EnsureParts();
            ApplyInsets();
            ApplyIdleState();
        }

        void EnsureParts()
        {
            if (partsBound) return;
            sv.ApplyTemplate();
            FindTemplateParts(sv, ref vBar, ref hBar, ref separator);
            if (vBar is null && hBar is null)
            {
                if (!waitingLayout) { waitingLayout = true; sv.LayoutUpdated += OnLayoutUpdated; }
                return;
            }
            BindParts();
        }

        void OnLayoutUpdated(object? sender, object e)
        {
            FindTemplateParts(sv, ref vBar, ref hBar, ref separator);
            if (vBar is null && hBar is null) return;
            BindParts();
            ApplyInsets();
            ApplyIdleState();
        }

        void BindParts()
        {
            partsBound = true;
            if (waitingLayout) { waitingLayout = false; sv.LayoutUpdated -= OnLayoutUpdated; }
            WireBar(vBar, true);
            WireBar(hBar, false);
            if (separator is not null) separator.Opacity = 0;
        }

        void WireBar(ScrollBar? bar, bool isVertical)
        {
            if (bar is null) return;
            if (autoHide) bar.Opacity = 0;
            bar.OpacityTransition = new ScalarTransition { Duration = FadeDuration };
            bar.PointerEntered += (_, _) =>
            {
                if (isVertical) pointerOverV = true; else pointerOverH = true;
                if (autoHide && ((isVertical && sv.ScrollableHeight > 0.5) || (!isVertical && sv.ScrollableWidth > 0.5)))
                {
                    hideTimer.Stop();
                    bar.Opacity = 1;
                }
            };
            bar.PointerExited += (_, _) =>
            {
                if (isVertical) pointerOverV = false; else pointerOverH = false;
                if (autoHide && bar.PointerCaptures is not { Count: > 0 }) ScheduleHide();
            };
            bar.PointerCaptureLost += (_, _) =>
            {
                if (autoHide && !(isVertical ? pointerOverV : pointerOverH)) ScheduleHide();
            };
        }

        void ApplyInsets()
        {
            if (vBar is null) return;
            var margin = new Thickness(0, topInset, 0, bottomInset);
            if (vBar.Margin != margin) vBar.Margin = margin;
        }

        void ApplyIdleState()
        {
            if (!autoHide) { if (vBar is not null) vBar.Opacity = 1; if (hBar is not null) hBar.Opacity = 1; return; }
            HideIfIdle();
        }

        void OnKeyDown(object sender, KeyRoutedEventArgs e)
        {
            if (e.Key is VirtualKey.Up or VirtualKey.Down or VirtualKey.Left or VirtualKey.Right
                or VirtualKey.PageUp or VirtualKey.PageDown or VirtualKey.Home or VirtualKey.End or VirtualKey.Space)
                lastUserInputUtc = DateTime.UtcNow;
        }

        void OnViewChanged(object? sender, ScrollViewerViewChangedEventArgs e)
        {
            var dv = Math.Abs(sv.VerticalOffset - lastV);
            var dh = Math.Abs(sv.HorizontalOffset - lastH);
            lastV = sv.VerticalOffset;
            lastH = sv.HorizontalOffset;
            if (!autoHide || sv.ActualHeight <= 0) return;

            var now = DateTime.UtcNow;
            var allow = directManipulating || pointerOverV || pointerOverH
                || (now - lastUserInputUtc) <= UserInputWindow
                || (loadedUtc != default && (now - loadedUtc) > InitialSettleWindow);
            if (!allow) return;

            EnsureParts();
            var revealed = false;
            if (dv > 0.5 && sv.ScrollableHeight > 0.5 && vBar is not null) { vBar.Opacity = 1; revealed = true; }
            if (dh > 0.5 && sv.ScrollableWidth > 0.5 && hBar is not null) { hBar.Opacity = 1; revealed = true; }
            if (revealed) ScheduleHide();
        }

        void ScheduleHide() { if (autoHide) { hideTimer.Stop(); hideTimer.Start(); } }

        void HideIfIdle()
        {
            if (!autoHide || directManipulating) return;
            if (vBar is not null && !pointerOverV && vBar.PointerCaptures is not { Count: > 0 }) vBar.Opacity = 0;
            if (hBar is not null && !pointerOverH && hBar.PointerCaptures is not { Count: > 0 }) hBar.Opacity = 0;
            if (separator is not null) separator.Opacity = 0;
        }

        static void FindTemplateParts(DependencyObject root, ref ScrollBar? vertical, ref ScrollBar? horizontal, ref FrameworkElement? sep)
        {
            var count = VisualTreeHelper.GetChildrenCount(root);
            for (var i = 0; i < count; i++)
            {
                var child = VisualTreeHelper.GetChild(root, i);
                if (child is ScrollContentPresenter or ScrollViewer) continue;
                if (child is ScrollBar sb)
                {
                    if (sb.Name == "VerticalScrollBar" || sb.Orientation == Orientation.Vertical) vertical ??= sb;
                    else if (sb.Name == "HorizontalScrollBar" || sb.Orientation == Orientation.Horizontal) horizontal ??= sb;
                    continue;
                }
                if (child is FrameworkElement fe && fe.Name == "ScrollBarSeparator") { sep ??= fe; continue; }
                FindTemplateParts(child, ref vertical, ref horizontal, ref sep);
            }
        }
    }
}
