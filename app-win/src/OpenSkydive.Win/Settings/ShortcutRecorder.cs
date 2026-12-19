using Microsoft.UI.Input;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Shell;
using Windows.System;
using Windows.UI.Core;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// A Settings keycap that records a new global shortcut: click it, press the keys (Esc cancels). The global keys
/// are released while it listens so the keys reach it; the new key is saved, registered by the command bar, and
/// kept only when Windows accepted it ("… is taken by another app" otherwise, as on macOS).
/// </summary>
internal sealed class ShortcutRecorder
{
    readonly Func<string> read;
    readonly Action<string> write;
    readonly Func<string> active;
    readonly Border cap;
    readonly TextBlock capText;
    readonly TextBlock note;
    bool recording;

    public Button Element { get; }
    public FrameworkElement Note => note;

    public ShortcutRecorder(string name, Func<string> read, Action<string> write, Func<string> active)
    {
        this.read = read;
        this.write = write;
        this.active = active;
        cap = WindowChrome.MakeKeycap(active());
        capText = (TextBlock)cap.Child;
        note = WindowChrome.MakeCaption("", 11);
        note.Visibility = Visibility.Collapsed;
        Element = ControlPalette.CreateBareButton();
        Element.Content = cap;
        Element.IsTabStop = true;
        AutomationProperties.SetName(Element, name);
        Element.Click += (_, _) => Begin();
        Element.PreviewKeyDown += OnKeyDown;
        Element.LostFocus += (_, _) => End();
        ActiveHotkeys.Changed += Sync;
        Element.Unloaded += (_, _) => { End(); ActiveHotkeys.Changed -= Sync; };
    }

    void Sync() { if (!recording) capText.Text = active(); }

    void Begin()
    {
        recording = true;
        ActiveHotkeys.Suspended = true;
        capText.Text = Loc.T("Shortcuts_Press");
        note.Visibility = Visibility.Collapsed;
        Element.Focus(FocusState.Programmatic);
    }

    void End()
    {
        if (!recording) return;
        recording = false;
        ActiveHotkeys.Suspended = false;
        capText.Text = active();
    }

    void OnKeyDown(object sender, KeyRoutedEventArgs e)
    {
        if (!recording) return;
        e.Handled = true;
        var key = e.Key;
        if (key == VirtualKey.Escape && Modifiers() == 0) { End(); return; }
        if (key is VirtualKey.Control or VirtualKey.Menu or VirtualKey.Shift or VirtualKey.LeftWindows or VirtualKey.RightWindows
            or VirtualKey.LeftControl or VirtualKey.RightControl or VirtualKey.LeftMenu or VirtualKey.RightMenu
            or VirtualKey.LeftShift or VirtualKey.RightShift) return;
        var mods = Modifiers();
        var vk = (uint)key;
        var isFunctionKey = vk is >= 0x70 and <= 0x87;
        if ((mods & (HotkeyChord.Ctrl | HotkeyChord.Alt | HotkeyChord.Win)) == 0 && !isFunctionKey) return;
        if (HotkeyChord.KeyName(vk).Length == 0) return;
        var chosen = new HotkeyChord(mods, vk).ToString();

        var previous = read();
        recording = false;
        write(chosen);
        ActiveHotkeys.Suspended = false;
        if (active() != chosen)
        {
            write(previous);
            note.Text = Loc.Format("Shortcuts_Taken", chosen);
            note.Visibility = Visibility.Visible;
        }
        capText.Text = active();
    }

    static uint Modifiers()
    {
        static bool Down(VirtualKey k) => InputKeyboardSource.GetKeyStateForCurrentThread(k).HasFlag(CoreVirtualKeyStates.Down);
        uint m = 0;
        if (Down(VirtualKey.Control)) m |= HotkeyChord.Ctrl;
        if (Down(VirtualKey.Menu)) m |= HotkeyChord.Alt;
        if (Down(VirtualKey.Shift)) m |= HotkeyChord.Shift;
        if (Down(VirtualKey.LeftWindows) || Down(VirtualKey.RightWindows)) m |= HotkeyChord.Win;
        return m;
    }
}
