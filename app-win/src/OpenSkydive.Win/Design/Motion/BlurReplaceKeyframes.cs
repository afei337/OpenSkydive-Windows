namespace OpenSkydive.Design.Motion;

/// <summary>One keyframe of a blur-replace transition: opacity, blur radius, and scale.</summary>
public readonly record struct BlurReplaceFrame(float Progress, float Opacity, float Blur, float Scale);

/// <summary>A blur-replace keyframe track with duration and cubic-bezier easing.</summary>
public sealed record BlurReplaceTrack(string Name, float Duration, float X1, float Y1, float X2, float Y2, BlurReplaceFrame[] Frames);

/// <summary>Reusable keyframe tracks for blur-replace transitions.</summary>
public static class BlurReplaceKeyframes
{
    public const float Blur = 7f;
    public const float Scale = 0.9f;

    public static readonly BlurReplaceTrack PickerEnter = new("picker-enter", 0.38f, 0.2f, 0.8f, 0.2f, 1f,
    [
        new(0f, 0f, Blur, 1.08f),
        new(0.7f, 1f, 0f, 0.995f),
        new(1f, 1f, 0f, 1f),
    ]);

    public static readonly BlurReplaceTrack PickerExit = new("picker-exit", 0.2f, 0f, 0f, 0.58f, 1f,
    [
        new(0f, 1f, 0f, 1f),
        new(1f, 0f, Blur, Scale),
    ]);

    public static readonly BlurReplaceTrack PreviewBlurIn = new("preview-blur-in", 0.26f, 0.2f, 0.8f, 0.2f, 1f,
    [
        new(0f, 0f, Blur, Scale),
        new(1f, 1f, 0f, 1f),
    ]);

    public static readonly BlurReplaceTrack ActivityBlurIn = new("activity-blur-in", 0.42f, 0f, 0f, 0.58f, 1f,
    [
        new(0f, 0f, Blur, Scale),
        new(1f, 1f, 0f, 1f),
    ]);

    public static readonly BlurReplaceTrack ActivityBlurOut = new("activity-blur-out", 0.42f, 0f, 0f, 0.58f, 1f,
    [
        new(0f, 1f, 0f, 1f),
        new(1f, 0f, Blur, Scale),
    ]);
}
