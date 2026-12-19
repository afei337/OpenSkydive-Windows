using System.Numerics;
using System.Runtime.InteropServices.WindowsRuntime;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Effects;
using Microsoft.Graphics.Canvas.UI.Composition;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Microsoft.UI.Xaml.Media.Imaging;
using Windows.Graphics.DirectX;

namespace OpenSkydive.Design.Motion;

/// <summary>
/// Plays a blur-replace track (<see cref="BlurReplaceKeyframes"/>) on a XAML panel using a one-shot
/// <see cref="RenderTargetBitmap"/> capture and a Win2D animated Gaussian blur sprite.
/// </summary>
public static class BlurReplace
{
    const int CaptureTimeoutMs = 200;
    static CompositionGraphicsDevice? graphics;
    static readonly System.Runtime.CompilerServices.ConditionalWeakTable<Panel, object> Current = new();

    public static async Task PlayAsync(Panel host, BlurReplaceTrack track)
    {
        var visual = SkydiveMotion.VisualOf(host);
        var last = track.Frames[^1];
        if (!SkydiveMotion.Enabled || host.ActualWidth < 1 || host.ActualHeight < 1)
        {
            visual.Opacity = last.Opacity;
            visual.Scale = new Vector3(last.Scale, last.Scale, 1);
            return;
        }

        var token = new object();
        Current.AddOrUpdate(host, token);
        var first = track.Frames[0];
        var w = (float)host.ActualWidth;
        var h = (float)host.ActualHeight;
        visual.CenterPoint = new Vector3(w / 2, h / 2, 0);
        visual.Opacity = first.Opacity;
        visual.Scale = new Vector3(first.Scale, first.Scale, 1);

        SpriteVisual? sprite = null;
        try { sprite = await BuildBlurSpriteAsync(host, visual.Compositor, w, h, first.Blur); }
        catch (Exception) { sprite = null; }

        var hidden = new List<Visual>();
        if (sprite is not null)
        {
            foreach (var child in host.Children)
            {
                var cv = SkydiveMotion.VisualOf(child);
                cv.Opacity = 0;
                hidden.Add(cv);
            }
            ElementCompositionPreview.SetElementChildVisual(host, sprite);
        }
        else
        {
            ElementCompositionPreview.SetElementChildVisual(host, null);
            foreach (var child in host.Children) SkydiveMotion.VisualOf(child).Opacity = 1;
        }

        var compositor = visual.Compositor;
        try
        {
            var ease = compositor.CreateCubicBezierEasingFunction(new Vector2(track.X1, track.Y1), new Vector2(track.X2, track.Y2));
            var duration = TimeSpan.FromSeconds(track.Duration);
            var opacity = compositor.CreateScalarKeyFrameAnimation();
            var scale = compositor.CreateVector3KeyFrameAnimation();
            var blur = compositor.CreateScalarKeyFrameAnimation();
            foreach (var f in track.Frames)
            {
                opacity.InsertKeyFrame(f.Progress, f.Opacity, ease);
                scale.InsertKeyFrame(f.Progress, new Vector3(f.Scale, f.Scale, 1), ease);
                blur.InsertKeyFrame(f.Progress, f.Blur, ease);
            }
            opacity.Duration = scale.Duration = blur.Duration = duration;

            var batch = compositor.CreateScopedBatch(CompositionBatchTypes.Animation);
            visual.StartAnimation("Opacity", opacity);
            visual.StartAnimation("Scale", scale);
            sprite?.Brush.Properties.StartAnimation("Blur.BlurAmount", blur);
            batch.End();

            var done = new TaskCompletionSource();
            batch.Completed += (_, _) => done.TrySetResult();
            await done.Task;
        }
        catch (Exception) { }

        if (Current.TryGetValue(host, out var live) && !ReferenceEquals(live, token))
        {
            foreach (var cv in hidden) cv.Opacity = 1;
            sprite?.Brush.Dispose();
            sprite?.Dispose();
            return;
        }

        visual.Opacity = last.Opacity;
        visual.Scale = new Vector3(last.Scale, last.Scale, 1);
        foreach (var cv in hidden) cv.Opacity = 1;
        if (sprite is not null)
        {
            ElementCompositionPreview.SetElementChildVisual(host, null);
            sprite.Brush.Dispose();
            sprite.Dispose();
        }
    }

    static async Task<SpriteVisual?> BuildBlurSpriteAsync(Panel host, Compositor compositor, float w, float h, float startBlur)
    {
        var rtb = new RenderTargetBitmap();
        var render = rtb.RenderAsync(host).AsTask();
        if (await Task.WhenAny(render, Task.Delay(CaptureTimeoutMs)) != render) return null;
        await render;
        if (rtb.PixelWidth == 0 || rtb.PixelHeight == 0) return null;
        var pixels = rtb.GetPixelsAsync().AsTask();
        if (await Task.WhenAny(pixels, Task.Delay(CaptureTimeoutMs)) != pixels) return null;
        var bytes = (await pixels).ToArray();

        var device = CanvasDevice.GetSharedDevice();
        graphics ??= CanvasComposition.CreateCompositionGraphicsDevice(compositor, device);
        var pad = BlurReplaceKeyframes.Blur * 3;
        var scaleX = rtb.PixelWidth / w;
        var surface = graphics.CreateDrawingSurface(
            new Windows.Foundation.Size(rtb.PixelWidth + 2 * pad * scaleX, rtb.PixelHeight + 2 * pad * scaleX),
            Microsoft.Graphics.DirectX.DirectXPixelFormat.B8G8R8A8UIntNormalized, Microsoft.Graphics.DirectX.DirectXAlphaMode.Premultiplied);
        using (var bitmap = CanvasBitmap.CreateFromBytes(device, bytes, rtb.PixelWidth, rtb.PixelHeight, DirectXPixelFormat.B8G8R8A8UIntNormalized, 96))
        using (var ds = CanvasComposition.CreateDrawingSession(surface))
        {
            ds.Clear(Windows.UI.Color.FromArgb(0, 0, 0, 0));
            ds.DrawImage(bitmap, pad * scaleX, pad * scaleX);
        }

        var effect = new GaussianBlurEffect
        {
            Name = "Blur",
            Source = new CompositionEffectSourceParameter("capture"),
            BlurAmount = startBlur,
            BorderMode = EffectBorderMode.Soft,
            Optimization = EffectOptimization.Balanced,
        };
        var factory = compositor.CreateEffectFactory(effect, ["Blur.BlurAmount"]);
        var brush = factory.CreateBrush();
        var surfaceBrush = compositor.CreateSurfaceBrush(surface);
        surfaceBrush.Stretch = CompositionStretch.Fill;
        brush.SetSourceParameter("capture", surfaceBrush);

        var sprite = compositor.CreateSpriteVisual();
        sprite.Brush = brush;
        sprite.Size = new Vector2(w + 2 * pad, h + 2 * pad);
        sprite.Offset = new Vector3(-pad, -pad, 0);
        return sprite;
    }
}
