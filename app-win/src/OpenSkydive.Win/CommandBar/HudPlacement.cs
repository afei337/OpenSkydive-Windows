using System.Runtime.InteropServices;
using System.Text.Json;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Persists and computes the command bar's physical-pixel window position (top centre of the monitor under
/// the cursor by default, or the last user-dragged top-left clamped onto the nearest monitor work area).
/// </summary>
public static class HudPlacement
{
    static readonly string FilePath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "OpenSkydive", "hud-placement.json");

    sealed record SavedPos(int X, int Y);

    public static (int X, int Y)? LoadSaved()
    {
        try
        {
            if (!File.Exists(FilePath)) return null;
            var pos = JsonSerializer.Deserialize<SavedPos>(File.ReadAllText(FilePath));
            return pos is null ? null : (pos.X, pos.Y);
        }
        catch { return null; }
    }

    public static void Save(int x, int y)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(FilePath)!);
            File.WriteAllText(FilePath, JsonSerializer.Serialize(new SavedPos(x, y)));
        }
        catch { }
    }

    public static (int X, int Y, uint Dpi) ComputePosition(int widthPx, int heightPx)
    {
        var saved = LoadSaved();
        if (saved is { } s)
        {
            var mon = HudWin32.MonitorFromPoint(new HudWin32.POINT { X = s.X + widthPx / 2, Y = s.Y + heightPx / 2 }, HudWin32.MONITOR_DEFAULTTONEAREST);
            var work = WorkArea(mon);
            var x = Math.Clamp(s.X, work.Left, Math.Max(work.Left, work.Right - widthPx));
            var y = Math.Clamp(s.Y, work.Top, Math.Max(work.Top, work.Bottom - heightPx));
            return (x, y, HudWin32.MonitorDpiAt(x + widthPx / 2, y));
        }

        HudWin32.GetCursorPos(out var cursor);
        var curMon = HudWin32.MonitorFromPoint(cursor, HudWin32.MONITOR_DEFAULTTONEAREST);
        var wa = WorkArea(curMon);
        var dpi = HudWin32.MonitorDpiAt(cursor.X, cursor.Y);
        var topGap = (int)Math.Round(24 * dpi / 96.0);
        var cx = wa.Left + (wa.Right - wa.Left - widthPx) / 2;
        var cy = wa.Top + topGap;
        return (cx, cy, dpi);
    }

    internal static HudWin32.RECT WorkAreaAt(int x, int y)
    {
        var mon = HudWin32.MonitorFromPoint(new HudWin32.POINT { X = x, Y = y }, HudWin32.MONITOR_DEFAULTTONEAREST);
        return WorkArea(mon);
    }

    static HudWin32.RECT WorkArea(nint monitor)
    {
        var info = new HudWin32.MONITORINFO { cbSize = Marshal.SizeOf<HudWin32.MONITORINFO>() };
        if (monitor != 0 && HudWin32.GetMonitorInfo(monitor, ref info)) return info.rcWork;
        return new HudWin32.RECT { Left = 0, Top = 0, Right = 1920, Bottom = 1080 };
    }
}
