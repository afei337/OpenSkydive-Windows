using System.Runtime.InteropServices;
using Microsoft.UI.Dispatching;

namespace OpenSkydive.CommandBar;

public enum VoiceKeyChoice { LeftControl, RightControl, RightAlt, Off }

/// <summary>
/// Watches a single modifier key globally via <c>WH_KEYBOARD_LL</c> (Left Ctrl by default):
/// tap (&lt; 400 ms) toggles voice mode; hold (&gt;= 400 ms) talks until released; any other key
/// pressed during the press or hold aborts and discards the take.
/// </summary>
public sealed class VoiceKeyMonitor : IDisposable
{
    const int WH_KEYBOARD_LL = 13;
    const int WM_KEYDOWN = 0x0100;
    const int WM_KEYUP = 0x0101;
    const int WM_SYSKEYDOWN = 0x0104;
    const int WM_SYSKEYUP = 0x0105;
    const uint VK_LCONTROL = 0xA2;
    const uint VK_RCONTROL = 0xA3;
    const uint VK_RMENU = 0xA5;
    const uint LLKHF_INJECTED = 0x10;
    static readonly TimeSpan HoldThreshold = TimeSpan.FromMilliseconds(400);

    [StructLayout(LayoutKind.Sequential)]
    struct KBDLLHOOKSTRUCT
    {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public nuint dwExtraInfo;
    }

    delegate nint LowLevelKeyboardProc(int nCode, nint wParam, nint lParam);

    [DllImport("user32.dll", SetLastError = true)]
    static extern nint SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, nint hMod, uint dwThreadId);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(nint hhk);
    [DllImport("user32.dll")] static extern nint CallNextHookEx(nint hhk, int nCode, nint wParam, nint lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern nint GetModuleHandle(string? lpModuleName);

    readonly DispatcherQueue dispatcher;
    readonly LowLevelKeyboardProc hookProc;
    nint hook;
    uint targetVk;
    bool down, holding;
    DispatcherQueueTimer? holdTimer;

    public event Action? Tapped;
    public event Action? HoldStarted;
    public event Action? HoldEnded;
    public event Action? HoldAborted;

    public VoiceKeyMonitor(DispatcherQueue dispatcher)
    {
        this.dispatcher = dispatcher;
        hookProc = HookCallback;
    }

    public void Watch(VoiceKeyChoice choice)
    {
        Stop();
        targetVk = choice switch
        {
            VoiceKeyChoice.LeftControl => VK_LCONTROL,
            VoiceKeyChoice.RightControl => VK_RCONTROL,
            VoiceKeyChoice.RightAlt => VK_RMENU,
            _ => 0,
        };
        if (targetVk == 0) return;
        hook = SetWindowsHookEx(WH_KEYBOARD_LL, hookProc, GetModuleHandle(null), 0);
    }

    public void Stop()
    {
        if (hook != 0) { UnhookWindowsHookEx(hook); hook = 0; }
        Cancel();
    }

    nint HookCallback(int nCode, nint wParam, nint lParam)
    {
        if (nCode >= 0)
        {
            var info = Marshal.PtrToStructure<KBDLLHOOKSTRUCT>(lParam);
            if ((info.flags & LLKHF_INJECTED) == 0)
            {
                var msg = (int)wParam;
                var isDown = msg is WM_KEYDOWN or WM_SYSKEYDOWN;
                var isUp = msg is WM_KEYUP or WM_SYSKEYUP;
                if (isDown || isUp)
                {
                    var vk = info.vkCode;
                    dispatcher.TryEnqueue(() => HandleKey(vk, isDown));
                }
            }
        }
        return CallNextHookEx(hook, nCode, wParam, lParam);
    }

    void HandleKey(uint vk, bool isDown)
    {
        if (vk != targetVk)
        {
            if (isDown && down) Interrupt();
            return;
        }
        if (isDown)
        {
            if (down) return;
            down = true;
            holdTimer = dispatcher.CreateTimer();
            holdTimer.Interval = HoldThreshold;
            holdTimer.IsRepeating = false;
            holdTimer.Tick += (_, _) =>
            {
                if (!down) return;
                holding = true;
                HoldStarted?.Invoke();
            };
            holdTimer.Start();
        }
        else if (down)
        {
            var wasHolding = holding;
            Cancel();
            if (wasHolding) HoldEnded?.Invoke();
            else Tapped?.Invoke();
        }
    }

    void Interrupt()
    {
        var wasHolding = holding;
        Cancel();
        if (wasHolding) HoldAborted?.Invoke();
    }

    void Cancel()
    {
        holdTimer?.Stop();
        holdTimer = null;
        down = false;
        holding = false;
    }

    public void Dispose() => Stop();
}
