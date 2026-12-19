using System.Runtime.InteropServices;
using Microsoft.UI.Dispatching;
using OpenSkydive.CommandBar;
using OpenSkydive.Design;
using Windows.UI;

namespace OpenSkydive.Companion;

/// <summary>
/// A single click-through, non-activating, per-monitor DPI aware layered Win32 window for one agent cursor.
/// Glides smoothly in virtual-screen physical pixels without moving the real cursor.
/// </summary>
internal sealed class AgentCursorWindow : IDisposable
{
    const string ClassName = "OpenSkydiveAgentCursorWnd";
    const uint WS_POPUP = 0x80000000;
    const uint WS_EX_LAYERED = 0x00080000;
    const uint WS_EX_TRANSPARENT = 0x00000020;
    const uint WS_EX_TOPMOST = 0x00000008;
    const uint WS_EX_TOOLWINDOW = 0x00000080;
    const uint WS_EX_NOACTIVATE = 0x08000000;
    const uint ULW_ALPHA = 0x00000002;
    const byte AC_SRC_OVER = 0x00;
    const byte AC_SRC_ALPHA = 0x01;
    const double GlideDurationSec = 0.28;

    static bool classRegistered;
    static readonly WndProcDelegate SharedWndProc = DefWindowProc;

    delegate nint WndProcDelegate(nint hWnd, uint msg, nint wParam, nint lParam);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WNDCLASSEX
    {
        public uint cbSize, style;
        public WndProcDelegate lpfnWndProc;
        public int cbClsExtra, cbWndExtra;
        public nint hInstance, hIcon, hCursor, hbrBackground;
        public string? lpszMenuName;
        public string lpszClassName;
        public nint hIconSm;
    }

    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
    [StructLayout(LayoutKind.Sequential)] struct BLENDFUNCTION { public byte BlendOp, BlendFlags, SourceConstantAlpha, AlphaFormat; }
    [StructLayout(LayoutKind.Sequential)]
    struct BITMAPINFOHEADER
    {
        public uint biSize;
        public int biWidth, biHeight;
        public ushort biPlanes, biBitCount;
        public uint biCompression, biSizeImage;
        public int biXPelsPerMeter, biYPelsPerMeter;
        public uint biClrUsed, biClrImportant;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClassEx(ref WNDCLASSEX lpwcx);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern nint CreateWindowEx(uint exStyle, string lpClassName, string lpWindowName, uint style,
        int x, int y, int nWidth, int nHeight, nint hWndParent, nint hMenu, nint hInstance, nint lpParam);
    [DllImport("user32.dll")] static extern bool DestroyWindow(nint hWnd);
    [DllImport("user32.dll")] static extern nint DefWindowProc(nint hWnd, uint msg, nint wParam, nint lParam);
    [DllImport("user32.dll")] static extern nint GetDC(nint hWnd);
    [DllImport("user32.dll")] static extern int ReleaseDC(nint hWnd, nint hDC);
    [DllImport("user32.dll")]
    static extern bool UpdateLayeredWindow(nint hWnd, nint hdcDst, ref HudWin32.POINT pptDst, ref SIZE psize,
        nint hdcSrc, ref HudWin32.POINT pptSrc, uint crKey, ref BLENDFUNCTION pblend, uint dwFlags);
    [DllImport("gdi32.dll")] static extern nint CreateCompatibleDC(nint hdc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(nint hdc);
    [DllImport("gdi32.dll")] static extern nint SelectObject(nint hdc, nint h);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(nint ho);
    [DllImport("gdi32.dll")] static extern nint CreateDIBSection(nint hdc, ref BITMAPINFOHEADER pbmi, uint usage, out nint ppvBits, nint hSection, uint offset);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern nint GetModuleHandle(string? lpModuleName);

    readonly DispatcherQueue dispatcher;
    readonly CursorTint tint;
    readonly int slot;
    readonly Action onDismiss;
    nint hwnd;
    string currentAgent = "";
    string? currentCaption;
    uint currentDpi;
    int widthPx, heightPx;
    double curX, curY, startX, startY, targetX, targetY;
    DateTime glideStart;
    bool visible;
    DispatcherQueueTimer? glideTimer, hideTimer;

    public CursorTint Tint => tint;

    public AgentCursorWindow(DispatcherQueue dispatcher, string agent, CursorTint tint, int slot, Action onDismiss)
    {
        this.dispatcher = dispatcher;
        this.tint = tint;
        this.slot = slot;
        this.onDismiss = onDismiss;
        EnsureClass();
        hwnd = CreateWindowEx(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            ClassName, "OpenSkydive Cursor", WS_POPUP, 0, 0, 1, 1, 0, 0, GetModuleHandle(null), 0);
    }

    public void Follow(string agent, ScreenPoint? pointPx, string? caption, double idleTimeoutSec)
    {
        if (hwnd == 0) return;
        double px, py;
        if (pointPx is { } p) { px = p.X; py = p.Y; }
        else if (!visible)
        {
            HudWin32.GetCursorPos(out var m);
            var step = slot % 4;
            px = m.X + 36 + step * 24;
            py = m.Y + 36 + step * 28;
        }
        else { px = targetX + TipPxX(); py = targetY + TipPxY(); }

        var dpi = HudWin32.MonitorDpiAt((int)Math.Round(px), (int)Math.Round(py));
        var scale = Math.Max(1.0, dpi / 96.0);
        var destX = px - AgentCursorRenderer.TipDipX * scale;
        var destY = py - AgentCursorRenderer.TipDipY * scale;
        if (!visible)
        {
            curX = targetX = destX;
            curY = targetY = destY;
        }
        if (agent != currentAgent || caption != currentCaption || dpi != currentDpi)
        {
            currentAgent = agent;
            currentCaption = caption;
            currentDpi = dpi;
            RenderBitmap(dpi);
        }

        if (!visible)
        {
            visible = true;
            HudWin32.ShowWindow(hwnd, HudWin32.SW_SHOWNOACTIVATE);
            HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, (int)Math.Round(curX), (int)Math.Round(curY), widthPx, heightPx,
                HudWin32.SWP_NOACTIVATE | HudWin32.SWP_SHOWWINDOW);
        }
        else
        {
            startX = curX; startY = curY;
            targetX = destX; targetY = destY;
            glideStart = DateTime.UtcNow;
            StartGlide();
        }
        DismissAfter(idleTimeoutSec);
    }

    public void DismissAfter(double seconds)
    {
        hideTimer?.Stop();
        hideTimer = dispatcher.CreateTimer();
        hideTimer.Interval = TimeSpan.FromSeconds(Math.Max(0.1, seconds));
        hideTimer.IsRepeating = false;
        hideTimer.Tick += (_, _) => { Dispose(); onDismiss(); };
        hideTimer.Start();
    }

    double TipPxX() => AgentCursorRenderer.TipDipX * Math.Max(1.0, currentDpi / 96.0);
    double TipPxY() => AgentCursorRenderer.TipDipY * Math.Max(1.0, currentDpi / 96.0);

    void StartGlide()
    {
        if (glideTimer is not null) return;
        glideTimer = dispatcher.CreateTimer();
        glideTimer.Interval = TimeSpan.FromMilliseconds(16);
        glideTimer.Tick += (_, _) =>
        {
            var t = Math.Min(1.0, (DateTime.UtcNow - glideStart).TotalSeconds / GlideDurationSec);
            var e = t < 0.5 ? 4 * t * t * t : 1 - Math.Pow(-2 * t + 2, 3) / 2;
            curX = startX + (targetX - startX) * e;
            curY = startY + (targetY - startY) * e;
            if (hwnd != 0)
                HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, (int)Math.Round(curX), (int)Math.Round(curY), 0, 0,
                    HudWin32.SWP_NOSIZE | HudWin32.SWP_NOACTIVATE);
            if (t >= 1.0) { glideTimer?.Stop(); glideTimer = null; }
        };
        glideTimer.Start();
    }

    void RenderBitmap(uint dpi)
    {
        var (pixels, w, h) = AgentCursorRenderer.Render(currentAgent, currentCaption, tint, DesignTheme.IsDark, dpi);
        widthPx = w; heightPx = h;
        var screenDc = GetDC(0);
        var memDc = CreateCompatibleDC(screenDc);
        var bmi = new BITMAPINFOHEADER
        {
            biSize = (uint)Marshal.SizeOf<BITMAPINFOHEADER>(),
            biWidth = w,
            biHeight = -h, // top-down DIB
            biPlanes = 1,
            biBitCount = 32,
        };
        var hBmp = CreateDIBSection(memDc, ref bmi, 0, out var bits, 0, 0);
        if (hBmp != 0 && bits != 0)
        {
            Marshal.Copy(pixels, 0, bits, Math.Min(pixels.Length, w * h * 4));
            var old = SelectObject(memDc, hBmp);
            var dst = new HudWin32.POINT { X = (int)Math.Round(curX), Y = (int)Math.Round(curY) };
            var src = new HudWin32.POINT { X = 0, Y = 0 };
            var size = new SIZE { cx = w, cy = h };
            var blend = new BLENDFUNCTION { BlendOp = AC_SRC_OVER, SourceConstantAlpha = 255, AlphaFormat = AC_SRC_ALPHA };
            UpdateLayeredWindow(hwnd, screenDc, ref dst, ref size, memDc, ref src, 0, ref blend, ULW_ALPHA);
            SelectObject(memDc, old);
            DeleteObject(hBmp);
        }
        DeleteDC(memDc);
        ReleaseDC(0, screenDc);
    }

    static void EnsureClass()
    {
        if (classRegistered) return;
        var wc = new WNDCLASSEX
        {
            cbSize = (uint)Marshal.SizeOf<WNDCLASSEX>(),
            lpfnWndProc = SharedWndProc,
            hInstance = GetModuleHandle(null),
            lpszClassName = ClassName,
        };
        RegisterClassEx(ref wc);
        classRegistered = true;
    }

    public void Dispose()
    {
        glideTimer?.Stop(); glideTimer = null;
        hideTimer?.Stop(); hideTimer = null;
        if (hwnd != 0) { DestroyWindow(hwnd); hwnd = 0; }
        visible = false;
    }
}
