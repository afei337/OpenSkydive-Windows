using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace OpenSkydive.Design.Controls;

/// <summary>
/// Keyboard-only focus ring for chrome-less controls: a 2 px outline 3 px outside the control
/// that appears for keyboard focus and never for pointer focus.
/// </summary>
public static class FocusRing
{
    public const double Thickness = 2;
    public const double DefaultOffset = 3;
    public static readonly Color RingColor = ControlPalette.FocusRingColor;

    public static void Attach(Control target, CornerRadius radius, double offset = DefaultOffset)
    {
        target.UseSystemFocusVisuals = true;
        target.CornerRadius = radius;
        target.FocusVisualPrimaryBrush = new SolidColorBrush(RingColor);
        target.FocusVisualPrimaryThickness = new Thickness(Thickness);
        target.FocusVisualSecondaryBrush = new SolidColorBrush(Color.FromArgb(0, 0, 0, 0));
        target.FocusVisualSecondaryThickness = new Thickness(0);
        target.FocusVisualMargin = new Thickness(-(Thickness + offset));
    }

    public static void Attach(Control target, double radius, double offset = DefaultOffset) =>
        Attach(target, new CornerRadius(radius), offset);
}
