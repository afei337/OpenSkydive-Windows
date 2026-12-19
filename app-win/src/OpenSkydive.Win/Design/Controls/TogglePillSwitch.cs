using System.Numerics;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using OpenSkydive.Design.Motion;

namespace OpenSkydive.Design.Controls;

/// <summary>
/// Compact desktop toggle switch (54 x 24 track, 32 x 20 white pill thumb, 18 px travel over 160 ms).
/// </summary>
public sealed partial class TogglePillSwitch : UserControl
{
    const double TrackWidth = 54, TrackHeight = 24, ThumbWidth = 32, ThumbHeight = 20;
    const float ThumbTravel = 18f;

    readonly Button button;
    readonly Grid root;
    readonly Border track, thumb, focusRing;
    bool isOn, hovered, pressed, focused;

    public event Action<bool>? Toggled;

    public bool IsOn
    {
        get => isOn;
        set { if (isOn != value) { isOn = value; Apply(animate: IsLoaded); } }
    }

    public string? AccessibleName
    {
        get => AutomationProperties.GetName(button);
        set { if (value is not null) AutomationProperties.SetName(button, value); }
    }

    public TogglePillSwitch(bool isOn = false, Action<bool>? onToggled = null, string? accessibleName = null)
    {
        this.isOn = isOn;
        IsTabStop = false;
        Width = TrackWidth;
        Height = TrackHeight;

        track = new Border { Width = TrackWidth, Height = TrackHeight, CornerRadius = new CornerRadius(TrackHeight / 2) };
        thumb = new Border
        {
            Width = ThumbWidth,
            Height = ThumbHeight,
            CornerRadius = new CornerRadius(ThumbHeight / 2),
            Background = ControlPalette.Brush(Colors.White),
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(2, 0, 0, 0),
        };
        focusRing = new Border
        {
            IsHitTestVisible = false,
            CornerRadius = new CornerRadius(TrackHeight / 2 + 3),
            BorderThickness = new Thickness(2),
            Margin = new Thickness(-3),
            Opacity = 0,
        };

        root = new Grid { Width = TrackWidth, Height = TrackHeight };
        root.Children.Add(focusRing);
        root.Children.Add(track);
        root.Children.Add(thumb);

        button = ControlPalette.CreateBareButton();
        button.Width = TrackWidth;
        button.Height = TrackHeight;
        button.Content = root;
        button.Click += (_, _) =>
        {
            if (!IsEnabled) return;
            this.isOn = !this.isOn;
            Apply(animate: true);
            Toggled?.Invoke(this.isOn);
        };
        button.PointerEntered += (_, _) => { hovered = true; Apply(animate: false); };
        button.PointerExited += (_, _) => { hovered = false; pressed = false; Apply(animate: false); };
        button.PointerPressed += (_, _) => { pressed = true; Apply(animate: false); };
        button.PointerReleased += (_, _) => { pressed = false; Apply(animate: false); };
        button.PointerCanceled += (_, _) => { pressed = false; Apply(animate: false); };
        button.GotFocus += (_, _) => { focused = button.FocusState == FocusState.Keyboard; Apply(animate: false); };
        button.LostFocus += (_, _) => { focused = false; Apply(animate: false); };

        if (onToggled is not null) Toggled += onToggled;
        if (!string.IsNullOrWhiteSpace(accessibleName)) AccessibleName = accessibleName;
        Content = button;

        RegisterPropertyChangedCallback(IsEnabledProperty, (_, _) => { button.IsEnabled = IsEnabled; Apply(animate: false); });
        ActualThemeChanged += (_, _) => Apply(animate: false);
        Loaded += (_, _) => Apply(animate: false);
    }

    void Apply(bool animate)
    {
        var dark = ActualTheme == ElementTheme.Dark;
        track.Background = ControlPalette.Brush(isOn ? ControlPalette.SwitchTrackOn : ControlPalette.SwitchTrackOff(dark));
        track.Opacity = hovered && IsEnabled ? 0.92 : 1.0;

        var target = new Vector3(isOn ? ThumbTravel : 0f, 0, 0);
        if (animate) SkydiveMotion.Translate(thumb, target, SkydiveMotion.SwitchThumb);
        else SkydiveMotion.Place(thumb, target);

        thumb.Width = pressed && IsEnabled ? ThumbWidth + 3 : ThumbWidth;
        focusRing.BorderBrush = ControlPalette.Brush(ControlPalette.FocusRingColor);
        focusRing.Opacity = focused && IsEnabled ? 1 : 0;
        root.Opacity = IsEnabled ? 1.0 : 0.45;
    }
}
