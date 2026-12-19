using Windows.UI;

namespace OpenSkydive.Design.Glass;

/// <summary>Liquid glass material families for light and dark appearances.</summary>
public enum GlassFamily
{
    /// <summary>Small controls: round buttons, header capsules, fields (6 px frost, 160 % saturation).</summary>
    Control,
    /// <summary>Medium and large glass cards (16 px frost, 150 % saturation).</summary>
    Panel,
    /// <summary>Composer and search fields: panel frost with softer shadow.</summary>
    Composer,
    /// <summary>Popovers and menus over content.</summary>
    Popup,
    /// <summary>Context and dropdown menus.</summary>
    Menu,
    /// <summary>Modal sheets: opaque unfrosted fill with elevation shadow.</summary>
    Sheet,
    /// <summary>Confirmation alerts: denser frost and deeper shadow.</summary>
    Alert,
    /// <summary>Accent liquid-glass action capsules and selected discs.</summary>
    Capsule,
    /// <summary>Full-height sidebar: right-only rim, no shadow.</summary>
    Sidebar,
    /// <summary>Inline draft backing: pale frost, no shadow.</summary>
    Draft,
    /// <summary>Command bar and its status pills: dark grey liquid glass in either system appearance.</summary>
    CommandBar,
}

/// <summary>A drop shadow definition: offset, blur radius (DIPs), and colour.</summary>
public readonly record struct GlassShadow(float OffsetX, float OffsetY, float Blur, Color Color)
{
    public GlassShadow(float offsetY, float blur, Color color) : this(0, offsetY, blur, color) { }
    public static readonly GlassShadow None = new(0, 0, 0, Color.FromArgb(0, 0, 0, 0));
    public bool HasShadow => Blur > 0 && Color.A > 0;
}

/// <summary>Shared elevation shadow tokens.</summary>
public static class GlassShadows
{
    static Color Rgba(byte r, byte g, byte b, double a) => Color.FromArgb((byte)Math.Round(a * 255), r, g, b);

    public static readonly GlassShadow Dialog = new(0, 12, 36, Rgba(0, 0, 0, 0.18));
    public static readonly GlassShadow FloatingControl = new(0, 4, 14, Rgba(0, 0, 0, 0.10));
    public static readonly GlassShadow CommandBar = new(0, 8, 24, Rgba(0, 0, 0, 0.34));
    public static readonly GlassShadow Menu = new(0, 12, 32, Rgba(16, 18, 23, 0.18));
    public static readonly GlassShadow Notice = new(0, 8, 24, Rgba(0, 0, 0, 0.12));
}

/// <summary>Rim rendering style for a glass surface.</summary>
public enum GlassRimStyle
{
    LightHead,
    DarkEdge,
    AccentCapsule,
    RightBorderOnly,
    None,
}

/// <summary>One glass family's material specification in one appearance.</summary>
public sealed record GlassSpec(
    float Blur,
    float Saturation,
    Color Fill,
    GlassShadow Shadow,
    GlassRimStyle RimStyle,
    Color? SheenTop,
    Color? SheenMid,
    Color? SheenBottom,
    Color Hairline,
    Color SideRim,
    Color Reflection,
    Color? InsetTop,
    Color? InsetBottom,
    bool HasTopShade = false)
{
    public bool UsesBackdrop => Blur > 0;

    static Color Rgba(byte r, byte g, byte b, double a) => Color.FromArgb((byte)Math.Round(a * 255), r, g, b);
    static Color Hex(uint rgb, byte a = 255) => Color.FromArgb(a, (byte)((rgb >> 16) & 0xFF), (byte)((rgb >> 8) & 0xFF), (byte)(rgb & 0xFF));

    public static GlassSpec For(GlassFamily family, bool dark) => (family, dark) switch
    {
        (GlassFamily.Control, false) => Light(6, 1.6f, Rgba(248, 248, 248, 0.60), new(8, 15, Rgba(0, 0, 0, 0.02))),
        (GlassFamily.Control, true) => Dark(6, 1.6f, Rgba(153, 153, 153, 0.17), new(8, 15, Rgba(0, 0, 0, 0.04)), sheen: true),

        (GlassFamily.Panel, false) => Light(16, 1.5f, Rgba(255, 255, 255, 0.70), new(8, 48, Rgba(0, 0, 0, 0.25))),
        (GlassFamily.Panel, true) => Dark(16, 1.5f, Rgba(26, 26, 26, 0.90), new(8, 48, Rgba(0, 0, 0, 0.45)), sheen: true),

        (GlassFamily.Composer, false) => Light(16, 1.5f, Rgba(255, 255, 255, 0.70), new(8, 48, Rgba(0, 0, 0, 0.08))),
        (GlassFamily.Composer, true) => Dark(16, 1.5f, Rgba(26, 26, 26, 0.70), new(8, 48, Rgba(0, 0, 0, 0.45)), sheen: true, composerSheen: true),

        (GlassFamily.Popup, false) => Light(16, 1.5f, Rgba(255, 255, 255, 0.70), new(8, 48, Rgba(0, 0, 0, 0.25))),
        (GlassFamily.Popup, true) => Dark(16, 1.5f, Rgba(26, 26, 26, 0.90), new(8, 48, Rgba(0, 0, 0, 0.45)), sheen: true),

        (GlassFamily.Menu, false) => Light(16, 1.5f, Rgba(248, 248, 248, 0.20), new(8, 15, Rgba(0, 0, 0, 0.02))),
        (GlassFamily.Menu, true) => Dark(16, 1.5f, Rgba(26, 26, 26, 0.90), new(8, 48, Rgba(0, 0, 0, 0.45)), sheen: true),

        (GlassFamily.Sheet, false) => Light(0, 1.0f, Hex(0xF2F2F7), new(8, 48, Rgba(0, 0, 0, 0.25)), topShade: false),
        (GlassFamily.Sheet, true) => Dark(0, 1.0f, Hex(0x2C2C2E), new(8, 48, Rgba(0, 0, 0, 0.45)), sheen: false),

        (GlassFamily.Alert, false) => Light(16, 1.5f, Rgba(255, 255, 255, 0.78), new(28, 56, Rgba(0, 0, 0, 0.18))),
        (GlassFamily.Alert, true) => Dark(16, 1.5f, Rgba(32, 32, 34, 0.88), new(28, 56, Rgba(0, 0, 0, 0.44)), sheen: true),

        (GlassFamily.Capsule, _) => AccentCapsule(),

        (GlassFamily.Sidebar, false) => new(6, 1.6f, Hex(0xF4F4F6), GlassShadow.None, GlassRimStyle.RightBorderOnly,
            null, null, null, Hairline: Hex(0xD0D0D0), SideRim: default, Reflection: default, InsetTop: null, InsetBottom: null),
        (GlassFamily.Sidebar, true) => new(6, 1.6f, Hex(0x1C1C1E), GlassShadow.None, GlassRimStyle.RightBorderOnly,
            null, null, null, Hairline: Hex(0x38383A), SideRim: default, Reflection: default, InsetTop: null, InsetBottom: null),

        (GlassFamily.Draft, false) => Light(6, 1.6f, Hex(0xF3F4F6), GlassShadow.None, topShade: false),
        (GlassFamily.Draft, true) => Dark(6, 1.6f, Hex(0x2C2C2E), GlassShadow.None, sheen: false),

        // OpenSkydive command bar: macOS darkGlass tint (white 0.16 at 0.78) over the window's blurred desktop
        // backdrop (CommandBar/HudBackdrop), with the Mars composer's dark rim and sheen. Blur 0 here: the blur
        // comes from the window backdrop, which XAML's in-window backdrop brush cannot see.
        (GlassFamily.CommandBar, _) => Dark(0, 1.0f, Rgba(41, 41, 41, 0.78), GlassShadows.CommandBar, sheen: true, composerSheen: true),

        _ => throw new ArgumentOutOfRangeException(nameof(family)),
    };

    static GlassSpec Light(float blur, float saturation, Color fill, GlassShadow shadow, bool topShade = true) => new(
        blur, saturation, fill, shadow, GlassRimStyle.LightHead,
        SheenTop: null, SheenMid: null, SheenBottom: null,
        Hairline: Rgba(0, 0, 0, 0.0902),
        SideRim: Rgba(0, 0, 0, 0.1843),
        Reflection: Rgba(255, 255, 255, 0.70),
        InsetTop: Rgba(255, 255, 255, 0.1569),
        InsetBottom: Rgba(255, 255, 255, 0.1569),
        HasTopShade: topShade);

    static GlassSpec Dark(float blur, float saturation, Color fill, GlassShadow shadow, bool sheen, bool composerSheen = false) => new(
        blur, saturation, fill, shadow, GlassRimStyle.DarkEdge,
        SheenTop: sheen ? Rgba(26, 26, 26, 0.17) : null,
        SheenMid: sheen ? (composerSheen ? Rgba(100, 100, 100, 0.025) : Color.FromArgb(0, 0, 0, 0)) : null,
        SheenBottom: sheen ? Rgba(153, 153, 153, composerSheen ? 0.07 : 0.10) : null,
        Hairline: Rgba(255, 255, 255, 0.25),
        SideRim: Rgba(166, 166, 166, 0.10),
        Reflection: Rgba(255, 255, 255, 0.17),
        InsetTop: Rgba(255, 255, 255, 0.17),
        InsetBottom: Rgba(255, 255, 255, 0.10));

    static GlassSpec AccentCapsule() => new(
        Blur: 0, Saturation: 1.0f, Fill: Hex(0x007AFF),
        Shadow: new(2, 6, Rgba(0, 122, 255, 0.24)),
        RimStyle: GlassRimStyle.AccentCapsule,
        SheenTop: Rgba(255, 255, 255, 0.24),
        SheenMid: null,
        SheenBottom: Rgba(160, 210, 255, 0.28),
        Hairline: Rgba(0, 0, 0, 0.09),
        SideRim: Rgba(110, 110, 110, 0.32),
        Reflection: Rgba(210, 235, 255, 0.85),
        InsetTop: Rgba(210, 235, 255, 0.85),
        InsetBottom: Rgba(140, 195, 255, 0.80));
}
