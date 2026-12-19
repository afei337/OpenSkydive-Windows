using System.Numerics;
using System.Runtime.CompilerServices;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using OpenSkydive.Design.Motion;
using Windows.Foundation;

namespace OpenSkydive.Design.Controls;

public enum HoverTipSide { Bottom, Right }

/// <summary>
/// Desktop hover tooltip capsule with optional shortcut keycap, warm-open window, and overshoot enter.
/// </summary>
public static class HoverTip
{
    const int OpenDelayMs = 450, WarmWindowMs = 400;
    const double Gap = 8, Margin = 8;

    sealed class TipEntry { public string Label = ""; public string? Keys; public HoverTipSide Side; }

    static readonly ConditionalWeakTable<FrameworkElement, TipEntry> Entries = new();
    static Popup? activePopup;
    static FrameworkElement? activeAnchor, pendingAnchor;
    static DispatcherTimer? openTimer;
    static long lastClosedTicks = long.MinValue;
    static bool isShowing;

    public static void Attach(FrameworkElement target, string label, string? keys = null, HoverTipSide side = HoverTipSide.Bottom)
    {
        if (Entries.TryGetValue(target, out var existing))
        {
            existing.Label = label ?? "";
            existing.Keys = keys;
            existing.Side = side;
            if (string.IsNullOrWhiteSpace(existing.Label)) CancelOrHide(target);
            else if (activeAnchor == target) ShowNow(target, existing.Label, existing.Keys, existing.Side);
            return;
        }
        if (string.IsNullOrWhiteSpace(label)) return;
        var entry = new TipEntry { Label = label, Keys = keys, Side = side };
        Entries.Add(target, entry);
        target.PointerEntered += (_, e) =>
        {
            if (e.Pointer.PointerDeviceType == Microsoft.UI.Input.PointerDeviceType.Touch) return;
            if (!string.IsNullOrWhiteSpace(entry.Label)) Schedule(target, entry.Label, entry.Keys, entry.Side);
        };
        target.PointerExited += (_, _) => CancelOrHide(target);
        target.PointerPressed += (_, _) => Hide();
        target.Unloaded += (_, _) => CancelOrHide(target);
    }

    public static void Hide()
    {
        openTimer?.Stop();
        pendingAnchor = null;
        if (activePopup is null) return;
        activePopup.IsOpen = false;
        activePopup = null;
        activeAnchor = null;
        if (isShowing) { isShowing = false; lastClosedTicks = Environment.TickCount64; }
    }

    public static Point ComputePosition(Rect anchor, Size tip, HoverTipSide side, Size viewport)
    {
        static double Clamp(double v, double min, double max) => Math.Max(min, Math.Min(v, Math.Max(min, max)));
        if (side == HoverTipSide.Right)
            return new Point(
                Clamp(anchor.X + anchor.Width + Gap, Margin, viewport.Width - tip.Width - Margin),
                Clamp(anchor.Y + (anchor.Height - tip.Height) / 2, Margin, viewport.Height - tip.Height - Margin));
        var below = anchor.Y + anchor.Height + Gap;
        var top = below + tip.Height <= viewport.Height - Margin ? below : anchor.Y - Gap - tip.Height;
        return new Point(
            Clamp(anchor.X + (anchor.Width - tip.Width) / 2, Margin, viewport.Width - tip.Width - Margin),
            Clamp(top, Margin, viewport.Height - tip.Height - Margin));
    }

    static void CancelOrHide(FrameworkElement anchor)
    {
        if (pendingAnchor == anchor) { openTimer?.Stop(); pendingAnchor = null; }
        if (activeAnchor == anchor) Hide();
    }

    static void Schedule(FrameworkElement anchor, string label, string? keys, HoverTipSide side)
    {
        if (anchor.XamlRoot is null || !anchor.IsLoaded || activeAnchor == anchor) return;
        openTimer?.Stop();
        pendingAnchor = anchor;
        var warm = isShowing || (lastClosedTicks != long.MinValue && Environment.TickCount64 - lastClosedTicks < WarmWindowMs);
        if (warm) { ShowNow(anchor, label, keys, side); return; }
        openTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(OpenDelayMs) };
        openTimer.Tick += (_, _) => { openTimer?.Stop(); if (pendingAnchor == anchor && anchor.IsLoaded) ShowNow(anchor, label, keys, side); };
        openTimer.Start();
    }

    static void ShowNow(FrameworkElement anchor, string label, string? keys, HoverTipSide side)
    {
        if (anchor.XamlRoot is null) return;
        Hide();
        var dark = anchor.ActualTheme == ElementTheme.Dark;
        var pill = BuildPill(label, keys, dark);
        pill.Measure(new Size(420, 64));
        var tipSize = new Size(Math.Ceiling(pill.DesiredSize.Width), 32);

        var origin = anchor.TransformToVisual(null).TransformPoint(new Point(0, 0));
        var pos = ComputePosition(new Rect(origin.X, origin.Y, anchor.ActualWidth, anchor.ActualHeight), tipSize, side, anchor.XamlRoot.Size);

        var popup = new Popup
        {
            XamlRoot = anchor.XamlRoot,
            IsHitTestVisible = false,
            IsLightDismissEnabled = false,
            ShouldConstrainToRootBounds = true,
            HorizontalOffset = pos.X,
            VerticalOffset = pos.Y,
            Child = pill,
        };
        activePopup = popup;
        activeAnchor = anchor;
        pendingAnchor = null;
        isShowing = true;
        popup.IsOpen = true;

        var visual = SkydiveMotion.VisualOf(pill);
        visual.CenterPoint = new Vector3((float)(tipSize.Width / 2), side == HoverTipSide.Right ? 16f : 0f, 0);
        if (SkydiveMotion.Enabled)
        {
            visual.Opacity = 0;
            visual.Scale = new Vector3(0.92f, 0.92f, 1);
            SkydiveMotion.Place(pill, side == HoverTipSide.Right ? new Vector3(-4, 0, 0) : new Vector3(0, -4, 0));
            SkydiveMotion.Animate(pill, "Opacity", 1, MotionSpec.EaseOut(0.14f));
            SkydiveMotion.Animate(pill, "Scale.X", 1, SkydiveMotion.TipOpen);
            SkydiveMotion.Animate(pill, "Scale.Y", 1, SkydiveMotion.TipOpen);
            SkydiveMotion.Translate(pill, Vector3.Zero, SkydiveMotion.TipOpen);
        }
    }

    public static Border BuildPill(string label, string? keys, bool dark)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, VerticalAlignment = VerticalAlignment.Center };
        row.Children.Add(new TextBlock
        {
            Text = label,
            FontSize = 13,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = ControlPalette.Brush(ControlPalette.HoverTipInk(dark)),
            VerticalAlignment = VerticalAlignment.Center,
        });
        if (!string.IsNullOrWhiteSpace(keys))
        {
            row.Children.Add(new Border
            {
                Height = 22,
                Padding = new Thickness(7, 0, 7, 0),
                CornerRadius = new CornerRadius(11),
                Background = ControlPalette.Brush(ControlPalette.HoverTipKeycap(dark)),
                VerticalAlignment = VerticalAlignment.Center,
                Child = new TextBlock
                {
                    Text = keys,
                    FontSize = 12,
                    FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                    Foreground = ControlPalette.Brush(ControlPalette.HoverTipInk(dark)),
                    VerticalAlignment = VerticalAlignment.Center,
                },
            });
        }
        return new Border
        {
            Height = 32,
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Top,
            Padding = string.IsNullOrWhiteSpace(keys) ? new Thickness(12, 0, 12, 0) : new Thickness(12, 0, 5, 0),
            CornerRadius = new CornerRadius(16),
            Background = ControlPalette.Brush(ControlPalette.HoverTipBg(dark)),
            BorderThickness = dark ? new Thickness(1) : new Thickness(0),
            BorderBrush = dark ? ControlPalette.Brush(ControlPalette.Rgba(255, 255, 255, 0.14)) : null,
            IsHitTestVisible = false,
            Child = row,
        };
    }
}
