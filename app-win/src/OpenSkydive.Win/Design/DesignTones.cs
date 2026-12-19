using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace OpenSkydive.Design;

/// <summary>Semantic tones for badges, agent cursors, and status accents.</summary>
public enum SemanticTone
{
    Yellow, Green, Blue, Purple, Orange, Gray, Indigo, Teal,
    Pink, Cyan, Bronze, Lime, Rose, Jade, Frost, Red,
}

/// <summary>Lookup for solid, light, deep, adaptive ink, wash, and diagonal gradient brushes per <see cref="SemanticTone"/>.</summary>
public static class DesignTones
{
    static Color Hex(uint rgb, byte alpha = 255) =>
        Color.FromArgb(alpha, (byte)((rgb >> 16) & 0xFF), (byte)((rgb >> 8) & 0xFF), (byte)(rgb & 0xFF));

    public static (uint Light, uint Solid, uint Deep) Stops(SemanticTone tone) => tone switch
    {
        SemanticTone.Yellow => (0xFFDB6Eu, 0xF7B900u, 0x9B7300u),
        SemanticTone.Green => (0x0AC992u, 0x00AE6Du, 0x007346u),
        SemanticTone.Blue => (0x70A8FFu, 0x0890FFu, 0x005EABu),
        SemanticTone.Purple => (0xCE69FFu, 0xA854EEu, 0x750DB4u),
        SemanticTone.Orange => (0xFF954Fu, 0xF96800u, 0xAB4500u),
        SemanticTone.Gray => (0xA5A5B0u, 0x8B8D98u, 0x5A5C65u),
        SemanticTone.Indigo => (0x798CFFu, 0x4771FFu, 0x1E37C4u),
        SemanticTone.Teal => (0x30C2BAu, 0x00A998u, 0x007064u),
        SemanticTone.Pink => (0xFF63AFu, 0xE43DA8u, 0xA00072u),
        SemanticTone.Cyan => (0x48C0F0u, 0x00A9CFu, 0x00718Du),
        SemanticTone.Bronze => (0xB99987u, 0xA18072u, 0x6D4F42u),
        SemanticTone.Lime => (0x9AE352u, 0x96C400u, 0x678800u),
        SemanticTone.Rose => (0xFF939Fu, 0xEA7290u, 0xAF3D5Eu),
        SemanticTone.Jade => (0x56E6C9u, 0x43CBA4u, 0x009070u),
        SemanticTone.Frost => (0x97BDDBu, 0x7AA5BFu, 0x49718Au),
        SemanticTone.Red => (0xFF6C58u, 0xF33342u, 0xA70020u),
        _ => (0xA5A5B0u, 0x8B8D98u, 0x5A5C65u),
    };

    public static Color Solid(SemanticTone tone) => Hex(Stops(tone).Solid);
    public static Color Light(SemanticTone tone) => Hex(Stops(tone).Light);
    public static Color Deep(SemanticTone tone) => Hex(Stops(tone).Deep);
    public static Color Ink(SemanticTone tone, bool dark) => dark ? Light(tone) : Deep(tone);
    public static Color Wash(SemanticTone tone, bool dark) => Hex(Stops(tone).Solid, dark ? (byte)46 : (byte)26);
    public static SolidColorBrush SolidBrush(SemanticTone tone) => new(Solid(tone));
    public static SolidColorBrush InkBrush(SemanticTone tone, bool dark) => new(Ink(tone, dark));
    public static SolidColorBrush WashBrush(SemanticTone tone, bool dark) => new(Wash(tone, dark));
}
