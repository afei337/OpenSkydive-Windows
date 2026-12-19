using System;
using System.Diagnostics;
using Microsoft.Graphics.Canvas;
using Microsoft.UI;
using Microsoft.Graphics.Canvas.UI;
using Microsoft.Graphics.Canvas.UI.Xaml;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.CommandBar.VoiceGlowKit;
using Windows.Foundation;
using Windows.Graphics.DirectX;
using Windows.UI;
using Windows.UI.ViewManagement;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The listening glow along the bottom of the command bar: a port of VoiceGlowKit's standard type on
/// the dark theme (see CommandBar/VoiceGlowKit/README.md). It animates from CompositionTarget.Rendering
/// only while it is loaded and visible, and draws into a Win2D CanvasControl.
/// </summary>
public sealed partial class VoiceGlow : Grid
{
    readonly CanvasControl canvas;
    readonly GlowEngine engine = new();
    readonly GlowFrame frame = new();
    readonly GlowRenderer renderer = new();
    readonly Stopwatch clock = Stopwatch.StartNew();
    CanvasBitmap? bitmap;
    double inputLevel;
    bool reducedMotion;
    bool hooked;

    public VoiceGlow()
    {
        IsHitTestVisible = false;
        canvas = new CanvasControl { IsHitTestVisible = false, ClearColor = Colors.Transparent };
        canvas.CreateResources += OnCreateResources;
        canvas.Draw += OnDraw;
        Children.Add(canvas);

        Loaded += (_, _) => SetAnimating(IsShown);
        Unloaded += (_, _) => SetAnimating(false);
        RegisterPropertyChangedCallback(VisibilityProperty, (_, _) => SetAnimating(IsShown));
    }

    /// <summary>True while the glow is in the tree and shown.</summary>
    bool IsShown => IsLoaded && Visibility == Visibility.Visible;

    /// <summary>
    /// Sets the loudness, 0-1 after the floor (the host's level bar value). Applies the same mapping as the
    /// Mac host (HUDEffects.swift glowLevel): silence below 0.121, then gain 15.5 / 12, capped at 1.
    /// </summary>
    public void UpdateLevel(double level)
    {
        inputLevel = level > 0.121 ? Math.Min(1.0, level * 15.5 / 12.0) : 0.0;
    }

    void SetAnimating(bool active)
    {
        if (active && !hooked)
        {
            reducedMotion = !new UISettings().AnimationsEnabled;
            engine.Restart();
            CompositionTarget.Rendering += OnRender;
            hooked = true;
        }
        else if (!active && hooked)
        {
            CompositionTarget.Rendering -= OnRender;
            hooked = false;
        }
    }

    void OnRender(object? sender, object e)
    {
        if (!IsShown)
        {
            SetAnimating(false);
            return;
        }
        engine.Step(clock.Elapsed.TotalSeconds, inputLevel, reducedMotion, frame);
        if (frame.Presence > 0.002) canvas.Invalidate();
    }

    void OnCreateResources(CanvasControl sender, CanvasCreateResourcesEventArgs args)
    {
        // A new device invalidates the bitmap; it is recreated on the next draw.
        bitmap?.Dispose();
        bitmap = null;
    }

    void OnDraw(CanvasControl sender, CanvasDrawEventArgs args)
    {
        double w = sender.ActualWidth, h = sender.ActualHeight;
        if (w <= 0 || h <= 0 || frame.Presence <= 0.002) return;

        renderer.Render(frame, w, h);
        CanvasBitmap? image = bitmap;
        if (image == null || renderer.Resized)
        {
            image?.Dispose();
            image = CanvasBitmap.CreateFromBytes(sender, renderer.Bytes, renderer.BufferWidth, renderer.BufferHeight,
                DirectXPixelFormat.B8G8R8A8UIntNormalized, 96f, CanvasAlphaMode.Premultiplied);
            bitmap = image;
        }
        else
        {
            image.SetPixelBytes(renderer.Bytes);
        }

        args.DrawingSession.DrawImage(image, new Rect(0, 0, w, h),
            new Rect(0, 0, renderer.BufferWidth, renderer.BufferHeight), 1f, CanvasImageInterpolation.Linear);
    }
}
