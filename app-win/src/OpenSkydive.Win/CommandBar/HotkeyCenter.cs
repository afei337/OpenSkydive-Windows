using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Global hotkeys through Win32 <c>RegisterHotKey</c> + <c>SetWindowSubclass</c>. The keys come from Settings
/// (<see cref="AppPrefs.LauncherHotkey"/>, <see cref="AppPrefs.StopHotkey"/>); a default key that Windows refuses or
/// an input method owns falls back to <see cref="ActiveHotkeys.FallbackFor"/>, and what was registered is published
/// in <see cref="ActiveHotkeys"/> for onboarding, the tray menu and Settings.
/// </summary>
public sealed class HotkeyCenter : IDisposable
{
    public const int SummonId = 1;
    public const int StopId = 2;
    const nuint SubclassId = 0x4F534B44; // 'OSKD'

    readonly nint hwnd;
    readonly HudWin32.SubclassProc subclassProc;
    readonly Dictionary<int, Action> actions = new();
    Action? onSummon, onStop;
    (string Launcher, string Stop)? registeredFor;
    bool disposed;

    public HotkeyCenter(nint hwnd)
    {
        this.hwnd = hwnd;
        subclassProc = WndProc;
        HudWin32.SetWindowSubclass(hwnd, subclassProc, SubclassId, 0);
    }

    /// <summary>Registers the Settings keys now and again whenever they change or recording ends.</summary>
    public void RegisterFromPrefs(Action summon, Action stop)
    {
        onSummon = summon;
        onStop = stop;
        Apply();
        AppPrefs.Shared.Changed += Apply;
        ActiveHotkeys.Changed += OnActiveChanged;
    }

    void OnActiveChanged()
    {
        if (ActiveHotkeys.Suspended && actions.Count > 0) { UnregisterAll(); registeredFor = null; }
        else if (!ActiveHotkeys.Suspended && actions.Count == 0) Apply();
    }

    void Apply()
    {
        if (disposed || onSummon is null || onStop is null || ActiveHotkeys.Suspended) return;
        var prefs = AppPrefs.Shared;
        var wanted = (prefs.LauncherHotkey, prefs.StopHotkey);
        if (registeredFor == wanted && actions.Count > 0) return;
        UnregisterAll();
        var launcher = RegisterChoice(SummonId, prefs.LauncherHotkey, onSummon);
        var stop = RegisterChoice(StopId, prefs.StopHotkey, onStop);
        registeredFor = wanted;
        ActiveHotkeys.Set(launcher, stop);
    }

    /// <summary>Registers <paramref name="chosen"/>, else its fallback; returns the key registered, or null.</summary>
    string? RegisterChoice(int id, string chosen, Action action)
    {
        foreach (var candidate in new[] { chosen, ActiveHotkeys.FallbackFor(chosen) })
        {
            if (candidate is null || !HotkeyChord.TryParse(candidate, out var chord)) continue;
            if (HudFocus.ImeOwns(chord.Modifiers, chord.Vk)) continue;
            if (Register(id, chord.Modifiers | HudWin32.MOD_NOREPEAT, chord.Vk, action)) return chord.ToString();
        }
        return null;
    }

    public bool Register(int id, uint modifiers, uint vk, Action action)
    {
        if (!HudWin32.RegisterHotKey(hwnd, id, modifiers, vk)) return false;
        actions[id] = action;
        return true;
    }

    public void UnregisterAll()
    {
        foreach (var id in actions.Keys) HudWin32.UnregisterHotKey(hwnd, id);
        actions.Clear();
    }

    nint WndProc(nint hWnd, uint uMsg, nint wParam, nint lParam, nuint uIdSubclass, nuint dwRefData)
    {
        if (uMsg == HudWin32.WM_HOTKEY && actions.TryGetValue((int)wParam, out var action))
        {
            action();
            return 0;
        }
        return HudWin32.DefSubclassProc(hWnd, uMsg, wParam, lParam);
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        AppPrefs.Shared.Changed -= Apply;
        ActiveHotkeys.Changed -= OnActiveChanged;
        UnregisterAll();
        HudWin32.RemoveWindowSubclass(hwnd, subclassProc, SubclassId);
    }
}
