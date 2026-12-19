namespace OpenSkydive.Win.Shell;

/// <summary>A global shortcut as RegisterHotKey takes it, parsed from and printed as "Ctrl+Alt+Space".</summary>
public readonly record struct HotkeyChord(uint Modifiers, uint Vk)
{
    public const uint Alt = 0x1, Ctrl = 0x2, Shift = 0x4, Win = 0x8;

    static readonly (string Name, uint Vk)[] Named =
    [
        ("Space", 0x20), ("Esc", 0x1B), ("Enter", 0x0D), ("Tab", 0x09), ("Backspace", 0x08), ("Delete", 0x2E),
        ("Insert", 0x2D), ("Home", 0x24), ("End", 0x23), ("PageUp", 0x21), ("PageDown", 0x22),
        ("Left", 0x25), ("Up", 0x26), ("Right", 0x27), ("Down", 0x28),
        (";", 0xBA), ("=", 0xBB), (",", 0xBC), ("-", 0xBD), (".", 0xBE), ("/", 0xBF), ("`", 0xC0),
        ("[", 0xDB), ("\\", 0xDC), ("]", 0xDD), ("'", 0xDE),
    ];

    public static bool TryParse(string? text, out HotkeyChord chord)
    {
        chord = default;
        if (string.IsNullOrWhiteSpace(text)) return false;
        uint mods = 0, vk = 0;
        foreach (var raw in text.Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            switch (raw.ToLowerInvariant())
            {
                case "ctrl" or "control": mods |= Ctrl; continue;
                case "alt": mods |= Alt; continue;
                case "shift": mods |= Shift; continue;
                case "win": mods |= Win; continue;
                case "escape": vk = 0x1B; continue;
            }
            if (vk != 0) return false;
            vk = KeyCode(raw);
            if (vk == 0) return false;
        }
        if (vk == 0) return false;
        chord = new HotkeyChord(mods, vk);
        return true;
    }

    public static uint KeyCode(string name)
    {
        foreach (var (n, v) in Named)
            if (string.Equals(n, name, StringComparison.OrdinalIgnoreCase)) return v;
        if (name.Length == 1 && char.IsAsciiLetterOrDigit(name[0])) return char.ToUpperInvariant(name[0]);
        if (name.Length is 2 or 3 && (name[0] is 'F' or 'f') && int.TryParse(name[1..], out var f) && f is >= 1 and <= 24)
            return (uint)(0x70 + f - 1);
        return 0;
    }

    public static string KeyName(uint vk)
    {
        foreach (var (n, v) in Named)
            if (v == vk) return n;
        if (vk is >= 0x30 and <= 0x39 or >= 0x41 and <= 0x5A) return ((char)vk).ToString();
        if (vk is >= 0x70 and <= 0x87) return $"F{vk - 0x70 + 1}";
        return "";
    }

    public override string ToString()
    {
        var parts = new List<string>();
        if ((Modifiers & Ctrl) != 0) parts.Add("Ctrl");
        if ((Modifiers & Alt) != 0) parts.Add("Alt");
        if ((Modifiers & Shift) != 0) parts.Add("Shift");
        if ((Modifiers & Win) != 0) parts.Add("Win");
        parts.Add(KeyName(Vk));
        return string.Join("+", parts);
    }
}

/// <summary>
/// The shortcuts actually registered with Windows. The default command bar key is Ctrl+Space; when Windows or a
/// Chinese, Japanese or Korean input method owns it, Ctrl+Alt+Space is registered instead (founder 2026-12-17), and
/// onboarding, the tray menu and Settings show what this class holds, never the bare preference.
/// </summary>
public static class ActiveHotkeys
{
    public const string DefaultLauncher = "Ctrl+Space";
    public const string DefaultStop = "Ctrl+Alt+Esc";

    static bool suspended;

    /// <summary>Registered command bar key, or null when neither the chosen key nor its fallback could be registered.</summary>
    public static string? Launcher { get; private set; }
    public static string? Stop { get; private set; }

    /// <summary>Raised on the UI thread after the registered keys change or recording starts or ends.</summary>
    public static event Action? Changed;

    /// <summary>True while Settings records a new shortcut: the global keys are released so the keys reach it.</summary>
    public static bool Suspended
    {
        get => suspended;
        set { if (suspended == value) return; suspended = value; Changed?.Invoke(); }
    }

    public static string LauncherDisplay => Launcher ?? AppPrefs.Shared.LauncherHotkey;
    public static string StopDisplay => Stop ?? AppPrefs.Shared.StopHotkey;

    /// <summary>The key to try when <paramref name="chosen"/> is refused: only the defaults have one.</summary>
    public static string? FallbackFor(string chosen) => chosen switch
    {
        DefaultLauncher => "Ctrl+Alt+Space",
        DefaultStop => "Ctrl+Alt+Shift+Esc",
        _ => null
    };

    /// <summary>"LeftCtrl" -> "Left Ctrl" in the app language (macOS "Left ⌃" with the platform-word swap).</summary>
    public static string VoiceKeyLabel(string code) => code switch
    {
        "LeftCtrl" => Loc.T("Key_LeftCtrl"),
        "RightAlt" => Loc.T("Key_RightAlt"),
        "Off" => Loc.T("Key_Off"),
        _ => code
    };

    public static void Set(string? launcher, string? stop)
    {
        if (Launcher == launcher && Stop == stop) return;
        Launcher = launcher;
        Stop = stop;
        Changed?.Invoke();
    }
}
