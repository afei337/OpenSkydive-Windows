using System.Runtime.InteropServices;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Native Win32 system tray icon (Shell_NotifyIconW) with left-click command bar toggle
/// and right-click context menu.
/// </summary>
public sealed class TrayIcon : IDisposable
{
    private const uint WmApp = 0x8000;
    private const uint WmTrayIcon = WmApp + 1;
    private const uint WmCommand = 0x0111;
    private const uint WmLButtonUp = 0x0202;
    private const uint WmRButtonUp = 0x0205;
    private const uint WmContextMenu = 0x007B;

    private const uint NifMessage = 0x00000001;
    private const uint NifIcon = 0x00000002;
    private const uint NifTip = 0x00000004;
    private const uint NimAdd = 0x00000000;
    private const uint NimModify = 0x00000001;
    private const uint NimDelete = 0x00000002;

    private const uint MfString = 0x0000;
    private const uint MfSeparator = 0x0800;
    private const uint MfGrayed = 0x0001;
    private const uint TpmRightButton = 0x0002;
    private const uint TpmBottomAlign = 0x0020;
    private const uint TpmReturnCmd = 0x0100;

    private const uint CmdToggleBar = 1001;
    private const uint CmdStop = 1002;
    private const uint CmdRequirements = 1003;
    private const uint CmdWhatsNew = 1004;
    private const uint CmdSettings = 1005;
    private const uint CmdSupport = 1006;
    private const uint CmdQuit = 1007;
    private const uint CmdUpdates = 1008;

    private readonly WndProcDelegate _wndProc;
    private readonly uint _taskbarCreatedMsg;
    private nint _hwnd;
    private nint _hIcon;
    private bool _added;
    private bool _disposed;

    public Func<string>? StatusTextProvider { get; set; }
    public Func<bool>? HasWhatsNewProvider { get; set; }
    public Func<string>? UpdateTitleProvider { get; set; }
    public event Action? ToggleCommandBarRequested;
    public event Action? StopRunRequested;
    public event Action? RequirementsRequested;
    public event Action? WhatsNewRequested;
    public event Action? SettingsRequested;
    public event Action? SupportRequested;
    public event Action? UpdatesRequested;
    public event Action? QuitRequested;

    public TrayIcon()
    {
        _wndProc = WindowProc;
        _taskbarCreatedMsg = RegisterWindowMessage("TaskbarCreated");
        CreateMessageWindow();
        LoadIcon();
        AddIcon();
    }

    public void UpdateTooltip(string tip)
    {
        if (_disposed || !_added || _hwnd == 0) return;
        var data = MakeNotifyData(tip);
        Shell_NotifyIcon(NimModify, ref data);
    }

    private void CreateMessageWindow()
    {
        var className = "OpenSkydiveTrayHost_" + Environment.ProcessId;
        var wc = new WNDCLASSEX
        {
            cbSize = (uint)Marshal.SizeOf<WNDCLASSEX>(),
            lpfnWndProc = Marshal.GetFunctionPointerForDelegate(_wndProc),
            hInstance = GetModuleHandle(null),
            lpszClassName = className
        };
        RegisterClassEx(ref wc);
        _hwnd = CreateWindowEx(0, className, "OpenSkydiveTray", 0, 0, 0, 0, 0, 0, 0, wc.hInstance, 0);
    }

    private void LoadIcon()
    {
        var icoPath = Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.ico");
        if (File.Exists(icoPath))
            _hIcon = LoadImage(0, icoPath, 1 /* IMAGE_ICON */, 32, 32, 0x0010 /* LR_LOADFROMFILE */);
        if (_hIcon == 0)
            _hIcon = LoadIconNative(0, 32512 /* IDI_APPLICATION */);
    }

    private void AddIcon()
    {
        if (_hwnd == 0) return;
        var data = MakeNotifyData(Loc.T("AppTitle"));
        _added = Shell_NotifyIcon(NimAdd, ref data);
    }

    private NOTIFYICONDATA MakeNotifyData(string tip) => new()
    {
        cbSize = (uint)Marshal.SizeOf<NOTIFYICONDATA>(),
        hWnd = _hwnd,
        uID = 1,
        uFlags = NifMessage | NifIcon | NifTip,
        uCallbackMessage = WmTrayIcon,
        hIcon = _hIcon,
        szTip = tip.Length > 127 ? tip[..127] : tip
    };

    private nint WindowProc(nint hwnd, uint msg, nint wParam, nint lParam)
    {
        if (msg == _taskbarCreatedMsg && _taskbarCreatedMsg != 0)
        {
            AddIcon();
            return 0;
        }
        if (msg == WmTrayIcon)
        {
            var evt = (uint)(lParam.ToInt64() & 0xFFFF);
            if (evt == WmLButtonUp)
                ToggleCommandBarRequested?.Invoke();
            else if (evt == WmRButtonUp || evt == WmContextMenu)
                ShowContextMenu();
            return 0;
        }
        if (msg == WmCommand)
        {
            DispatchMenuCommand((uint)(wParam.ToInt64() & 0xFFFF));
            return 0;
        }
        return DefWindowProc(hwnd, msg, wParam, lParam);
    }

    private void ShowContextMenu()
    {
        var menu = CreatePopupMenu();
        if (menu == 0) return;
        try
        {
            var status = StatusTextProvider?.Invoke() ?? Loc.T("Service_Probing");
            AppendMenu(menu, MfString | MfGrayed, 0, status);
            AppendMenu(menu, MfSeparator, 0, "");
            AppendMenu(menu, MfString, CmdToggleBar, Loc.Format("Menu_OpenCommandBar", ActiveHotkeys.LauncherDisplay));
            AppendMenu(menu, MfString, CmdStop, Loc.Format("Menu_Stop", ActiveHotkeys.StopDisplay));
            AppendMenu(menu, MfSeparator, 0, "");
            AppendMenu(menu, MfString, CmdRequirements, Loc.T("Menu_Requirements"));
            if (HasWhatsNewProvider?.Invoke() == true)
                AppendMenu(menu, MfString, CmdWhatsNew, Loc.T("Menu_WhatsNew"));
            AppendMenu(menu, MfString, CmdSettings, Loc.T("Menu_Settings"));
            AppendMenu(menu, MfString, CmdSupport, Loc.T("Menu_ContactSupport"));
            AppendMenu(menu, MfString, CmdUpdates, UpdateTitleProvider?.Invoke() ?? Loc.T("Menu_CheckForUpdates"));
            AppendMenu(menu, MfSeparator, 0, "");
            AppendMenu(menu, MfString, CmdQuit, Loc.T("Menu_Quit"));

            GetCursorPos(out var pt);
            SetForegroundWindow(_hwnd);
            var cmd = TrackPopupMenuEx(menu, TpmRightButton | TpmBottomAlign | TpmReturnCmd, pt.X, pt.Y, _hwnd, 0);
            PostMessage(_hwnd, 0, 0, 0);
            if (cmd != 0) DispatchMenuCommand(cmd);
        }
        finally
        {
            DestroyMenu(menu);
        }
    }

    private void DispatchMenuCommand(uint cmd)
    {
        switch (cmd)
        {
            case CmdToggleBar: ToggleCommandBarRequested?.Invoke(); break;
            case CmdStop: StopRunRequested?.Invoke(); break;
            case CmdRequirements: RequirementsRequested?.Invoke(); break;
            case CmdWhatsNew: WhatsNewRequested?.Invoke(); break;
            case CmdSettings: SettingsRequested?.Invoke(); break;
            case CmdSupport: SupportRequested?.Invoke(); break;
            case CmdUpdates: UpdatesRequested?.Invoke(); break;
            case CmdQuit: QuitRequested?.Invoke(); break;
        }
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        if (_added && _hwnd != 0)
        {
            var data = MakeNotifyData("");
            Shell_NotifyIcon(NimDelete, ref data);
            _added = false;
        }
        if (_hwnd != 0) { DestroyWindow(_hwnd); _hwnd = 0; }
        if (_hIcon != 0) { DestroyIcon(_hIcon); _hIcon = 0; }
    }

    private delegate nint WndProcDelegate(nint hwnd, uint msg, nint wParam, nint lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct WNDCLASSEX
    {
        public uint cbSize, style;
        public nint lpfnWndProc;
        public int cbClsExtra, cbWndExtra;
        public nint hInstance, hIcon, hCursor, hbrBackground;
        public string? lpszMenuName, lpszClassName;
        public nint hIconSm;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct NOTIFYICONDATA
    {
        public uint cbSize;
        public nint hWnd;
        public uint uID, uFlags, uCallbackMessage;
        public nint hIcon;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string szTip;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] private static extern bool Shell_NotifyIcon(uint dwMessage, ref NOTIFYICONDATA lpData);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern ushort RegisterClassEx(ref WNDCLASSEX lpwcx);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern uint RegisterWindowMessage(string lpString);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern nint CreateWindowEx(uint exStyle, string cls, string title, uint style, int x, int y, int w, int h, nint parent, nint menu, nint inst, nint param);
    [DllImport("user32.dll")] private static extern bool DestroyWindow(nint hwnd);
    [DllImport("user32.dll")] private static extern nint DefWindowProc(nint hwnd, uint msg, nint wParam, nint lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern nint LoadImage(nint hInst, string name, uint type, int cx, int cy, uint fuLoad);
    [DllImport("user32.dll", EntryPoint = "LoadIconW")] private static extern nint LoadIconNative(nint hInst, nint name);
    [DllImport("user32.dll")] private static extern bool DestroyIcon(nint hIcon);
    [DllImport("user32.dll")] private static extern nint CreatePopupMenu();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool AppendMenu(nint hMenu, uint uFlags, nuint uIDNewItem, string lpNewItem);
    [DllImport("user32.dll")] private static extern bool DestroyMenu(nint hMenu);
    [DllImport("user32.dll")] private static extern uint TrackPopupMenuEx(nint hMenu, uint uFlags, int x, int y, nint hwnd, nint lptpm);
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out POINT lpPoint);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(nint hwnd);
    [DllImport("user32.dll")] private static extern bool PostMessage(nint hwnd, uint msg, nint wParam, nint lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern nint GetModuleHandle(string? lpModuleName);
}
