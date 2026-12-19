using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Glass;
using OpenSkydive.Design.Motion;

namespace OpenSkydive.Design.Controls;

public enum PillVariant { Primary, Secondary, Glass, Danger, Outline }
public enum PillSize { Compact, Medium, Regular, Large, Bar }

/// <summary>
/// Shared pill button replacing stock WinUI button chrome with Primary, Secondary, Glass, Danger, and Outline variants.
/// </summary>
public sealed partial class PillButton : UserControl
{
    readonly Button button;
    readonly Grid visualRoot;
    readonly GlassSurface glass;
    readonly GlassDropShadow glassShadow;
    readonly Border surface, overlay, focusRing;
    readonly StackPanel contentRow;
    readonly FontIcon leadingIcon, trailingIcon;
    readonly TextBlock labelBlock;
    PillVariant variant = PillVariant.Primary;
    PillSize size = PillSize.Medium;
    string label = string.Empty;
    string? leadingGlyph, trailingGlyph;
    bool hovered, pressed, focused;

    public event RoutedEventHandler? Click;

    public string Label { get => label; set { label = value; ApplyVisuals(); } }
    public string? LeadingGlyph { get => leadingGlyph; set { leadingGlyph = value; ApplyVisuals(); } }
    public string? TrailingGlyph { get => trailingGlyph; set { trailingGlyph = value; ApplyVisuals(); } }
    public PillVariant Variant { get => variant; set { variant = value; ApplyVisuals(); } }
    public PillSize ButtonSize { get => size; set { size = value; ApplyVisuals(); } }

    public PillButton()
    {
        IsTabStop = false;
        glass = new GlassSurface { Family = GlassFamily.Control, IsHitTestVisible = false };
        glassShadow = new GlassDropShadow(GlassShadows.FloatingControl);
        surface = new Border { IsHitTestVisible = false };
        overlay = new Border { IsHitTestVisible = false };
        focusRing = new Border { IsHitTestVisible = false, BorderThickness = new Thickness(2), Margin = new Thickness(-3), Opacity = 0 };

        leadingIcon = new FontIcon { FontSize = 15, Visibility = Visibility.Collapsed };
        trailingIcon = new FontIcon { FontSize = 14, Visibility = Visibility.Collapsed };
        labelBlock = new TextBlock
        {
            VerticalAlignment = VerticalAlignment.Center,
            HorizontalAlignment = HorizontalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
        };

        contentRow = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 6,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
        };
        contentRow.Children.Add(leadingIcon);
        contentRow.Children.Add(labelBlock);
        contentRow.Children.Add(trailingIcon);

        visualRoot = new Grid();
        foreach (UIElement layer in new UIElement[] { focusRing, glassShadow, glass, surface, overlay, contentRow })
            visualRoot.Children.Add(layer);

        button = ControlPalette.CreateBareButton();
        button.HorizontalAlignment = HorizontalAlignment.Stretch;
        button.Content = visualRoot;
        button.Click += (s, e) => Click?.Invoke(this, e);
        button.PointerEntered += (_, _) => { hovered = true; ApplyState(); };
        button.PointerExited += (_, _) => { hovered = false; pressed = false; ApplyState(); };
        button.PointerPressed += (_, _) => { pressed = true; ApplyState(); };
        button.PointerReleased += (_, _) => { pressed = false; ApplyState(); };
        button.PointerCanceled += (_, _) => { pressed = false; ApplyState(); };
        button.GotFocus += (_, _) => { focused = button.FocusState == FocusState.Keyboard; ApplyState(); };
        button.LostFocus += (_, _) => { focused = false; ApplyState(); };

        SkydiveMotion.AttachInteractivePress(visualRoot, null, scale: 0.97f);
        Content = button;

        RegisterPropertyChangedCallback(IsEnabledProperty, (_, _) => { button.IsEnabled = IsEnabled; ApplyState(); });
        ActualThemeChanged += (_, _) => ApplyVisuals();
        Loaded += (_, _) => ApplyVisuals();
    }

    public PillButton(string label, Action? onClick = null, PillVariant variant = PillVariant.Primary, PillSize size = PillSize.Medium,
        string? leadingGlyph = null, string? trailingGlyph = null) : this()
    {
        this.label = label;
        this.variant = variant;
        this.size = size;
        this.leadingGlyph = leadingGlyph;
        this.trailingGlyph = trailingGlyph;
        if (onClick is not null) Click += (_, _) => onClick();
        ApplyVisuals();
    }

    void ApplyVisuals()
    {
        var (height, radius, padX, fontSize, minW) = size switch
        {
            PillSize.Compact => (28.0, 8.0, 12.0, 13.0, 64.0),
            PillSize.Medium => (34.0, 17.0, 14.0, 14.0, 72.0),
            PillSize.Regular => (40.0, 20.0, 18.0, 14.0, 80.0),
            PillSize.Bar => (32.0, 16.0, 12.0, 14.0, 56.0),
            _ => (48.0, 24.0, 20.0, 15.0, 96.0),
        };
        if (variant == PillVariant.Glass) radius = height / 2;
        MinHeight = Height = button.MinHeight = height;
        MinWidth = button.MinWidth = minW;
        contentRow.Padding = new Thickness(padX, 0, padX, 0);

        var cr = new CornerRadius(radius);
        glass.CornerRadius = surface.CornerRadius = overlay.CornerRadius = cr;
        glassShadow.Radius = (float)radius;
        focusRing.CornerRadius = new CornerRadius(radius + 3);
        focusRing.BorderBrush = ControlPalette.Brush(ControlPalette.FocusRingColor);

        labelBlock.Text = label;
        labelBlock.FontSize = fontSize;
        labelBlock.FontWeight = variant is PillVariant.Primary or PillVariant.Danger
            ? Microsoft.UI.Text.FontWeights.SemiBold : Microsoft.UI.Text.FontWeights.Medium;
        AutomationProperties.SetName(button, label);

        var iconSize = size == PillSize.Compact ? 13.0 : 15.0;
        leadingIcon.Visibility = string.IsNullOrEmpty(leadingGlyph) ? Visibility.Collapsed : Visibility.Visible;
        if (!string.IsNullOrEmpty(leadingGlyph)) { leadingIcon.Glyph = leadingGlyph; leadingIcon.FontSize = iconSize; }
        trailingIcon.Visibility = string.IsNullOrEmpty(trailingGlyph) ? Visibility.Collapsed : Visibility.Visible;
        if (!string.IsNullOrEmpty(trailingGlyph)) { trailingIcon.Glyph = trailingGlyph; trailingIcon.FontSize = iconSize; }

        ApplyState();
    }

    void ApplyState()
    {
        var dark = ActualTheme == ElementTheme.Dark;
        var useCapsuleGlass = variant == PillVariant.Primary && size != PillSize.Compact;
        var showGlass = variant == PillVariant.Glass || useCapsuleGlass;
        if (showGlass) glass.Family = useCapsuleGlass ? GlassFamily.Capsule : GlassFamily.Control;
        glass.Visibility = showGlass ? Visibility.Visible : Visibility.Collapsed;
        glassShadow.Visibility = variant == PillVariant.Glass ? Visibility.Visible : Visibility.Collapsed;
        surface.Visibility = showGlass ? Visibility.Collapsed : Visibility.Visible;

        Brush fg;
        switch (variant)
        {
            case PillVariant.Primary:
                if (!useCapsuleGlass)
                {
                    surface.Background = ControlPalette.Brush(
                        pressed ? ControlPalette.AccentBluePressed
                        : hovered ? ControlPalette.AccentBlueHover : ControlPalette.AccentBlue);
                    surface.BorderThickness = new Thickness(0.5);
                    surface.BorderBrush = ControlPalette.Brush(ControlPalette.Rgba(200, 230, 255, 0.50));
                }
                fg = ControlPalette.Brush(Colors.White);
                break;
            case PillVariant.Danger:
                surface.Background = ControlPalette.Brush(ControlPalette.DangerRed(dark));
                surface.BorderThickness = new Thickness(0);
                fg = ControlPalette.Brush(Colors.White);
                break;
            case PillVariant.Outline:
                surface.Background = ControlPalette.Brush(Colors.Transparent);
                surface.BorderThickness = new Thickness(1);
                surface.BorderBrush = ControlPalette.Brush(ControlPalette.BorderDefault(dark));
                fg = ControlPalette.TextPrimary(dark);
                break;
            case PillVariant.Glass:
                fg = ControlPalette.TextPrimary(dark);
                break;
            default:
                surface.Background = ControlPalette.Brush(ControlPalette.PopupActionFill(dark));
                surface.BorderThickness = new Thickness(0);
                fg = ControlPalette.TextPrimary(dark);
                break;
        }

        labelBlock.Foreground = leadingIcon.Foreground = trailingIcon.Foreground = fg;
        overlay.Background = useCapsuleGlass
            ? ControlPalette.Brush(pressed ? ControlPalette.Rgba(0, 0, 0, 0.14) : hovered ? ControlPalette.Rgba(255, 255, 255, 0.08) : Colors.Transparent)
            : variant is PillVariant.Secondary or PillVariant.Glass or PillVariant.Outline
                ? ControlPalette.Brush(pressed ? ControlPalette.MenuPressedFill(dark) : hovered ? ControlPalette.MenuHoverFill(dark) : Colors.Transparent)
                : ControlPalette.Brush(Colors.Transparent);

        focusRing.Opacity = focused && IsEnabled ? 1 : 0;
        visualRoot.Opacity = IsEnabled ? 1.0 : variant == PillVariant.Primary ? 0.35 : 0.45;
    }
}
