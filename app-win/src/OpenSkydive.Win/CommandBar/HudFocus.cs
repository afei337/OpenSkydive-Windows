using System.Runtime.InteropServices;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Win32 helpers for the two things a Chinese Windows desktop gets in the way of: an input method that owns a
/// shortcut (its IMM hotkey table), and a summoned command bar that must win the keyboard from another app.
/// </summary>
internal static class HudFocus
{
    [DllImport("imm32.dll")] static extern bool ImmGetHotKey(uint id, out uint modifiers, out uint vk, out nint hkl);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint hWnd, out uint pid);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint attach, uint attachTo, bool on);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(nint hWnd);
    [DllImport("user32.dll")] static extern nint SetFocus(nint hWnd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(nint hWnd);
    [DllImport("user32.dll")] static extern nint GetForegroundWindow();

    /// <summary>
    /// True when an installed Chinese, Japanese or Korean input method lists this chord among its IME hotkeys
    /// (Microsoft Pinyin: Ctrl+Space toggles Chinese/English). RegisterHotKey still succeeds for such a chord, but
    /// the user's input-method switch then stops working, so the command bar treats it as refused.
    /// </summary>
    public static bool ImeOwns(uint modifiers, uint vk)
    {
        foreach (var (first, last) in ImeHotkeyRanges())
            for (var id = first; id <= last; id++)
            {
                if (!ImmGetHotKey(id, out var mods, out var key, out _) || key == 0) continue;
                if (key == vk && (mods & 0x7) == (modifiers & 0x7)) return true;
            }
        return false;
    }

    static IEnumerable<(uint First, uint Last)> ImeHotkeyRanges()
    {
        var count = HudWin32.GetKeyboardLayoutList(0, null);
        if (count <= 0) yield break;
        var list = new nint[count];
        count = HudWin32.GetKeyboardLayoutList(count, list);
        var seen = new HashSet<uint>();
        for (var i = 0; i < count; i++)
        {
            var lang = (int)(list[i] & 0xFFFF);
            (uint, uint)? range = lang switch
            {
                0x0804 or 0x1004 => (0x10, 0x1F),          // IME_CHOTKEY_*: Simplified Chinese
                0x0404 or 0x0C04 or 0x1404 => (0x70, 0x7F), // IME_THOTKEY_*: Traditional Chinese
                0x0411 => (0x30, 0x3F),                     // IME_JHOTKEY_*: Japanese
                0x0412 => (0x50, 0x5F),                     // IME_KHOTKEY_*: Korean
                _ => null
            };
            if (range is { } r && seen.Add(r.Item1)) yield return r;
        }
    }

    /// <summary>
    /// Brings <paramref name="hwnd"/> to the foreground with keyboard focus even when another app holds it: the
    /// foreground lock refuses a bare SetForegroundWindow from a background process, so join the foreground
    /// thread's input queue for the call (no synthetic key press, which would open menus in the other app).
    /// </summary>
    public static void TakeForeground(nint hwnd)
    {
        var fg = GetForegroundWindow();
        if (fg == hwnd) { SetFocus(hwnd); return; }
        var me = GetCurrentThreadId();
        var other = fg == 0 ? 0 : GetWindowThreadProcessId(fg, out _);
        var attached = other != 0 && other != me && AttachThreadInput(me, other, true);
        try
        {
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            SetFocus(hwnd);
        }
        finally
        {
            if (attached) AttachThreadInput(me, other, false);
        }
    }
}
