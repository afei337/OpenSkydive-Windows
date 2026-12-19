using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Builds the General and Shortcuts settings panes (Voice is VoicePane) using macOS-parity neutral switches,
/// borderless popup buttons, ticked grey sliders, and verbatim hints (W3, W5).
/// </summary>
internal static class GeneralPanes
{
    public static UIElement BuildGeneral(Action openSupport, Action<double> applyScale)
    {
        var prefs = AppPrefs.Shared;
        var root = new StackPanel { Spacing = 4 };

        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("General_AppSection")));
        var startupSwitch = WindowChrome.MakeMacSwitch(prefs.StartAtLogin || StartupRegistrar.IsEnabled(), on =>
        {
            prefs.StartAtLogin = on;
            StartupRegistrar.Apply(on);
            prefs.Save();
        });

        string[] langCodes = ["", "en-US", "zh-Hans", "zh-Hant"];
        string[] langLabels = [Loc.T("Lang_System"), "English", "简体中文", "繁體中文"];
        var relaunchNote = WindowChrome.MakeGroupFooter(Loc.T("General_LanguageNote"));
        var langPopup = WindowChrome.MakeMacPopup(langLabels, Math.Max(0, Array.IndexOf(langCodes, prefs.Language)), i =>
        {
            prefs.Language = langCodes[i];
            prefs.Save();
            relaunchNote.Text = Loc.T("General_LanguageRelaunch");
        });

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("General_StartAtLogin"), startupSwitch),
            WindowChrome.MakeLabeledRow(Loc.T("General_Language"), langPopup)
        ]));
        root.Children.Add(relaunchNote);

        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("General_BehaviorSection")));

        var pctText = new TextBlock
        {
            Text = $"{Math.Round(prefs.HudScale * 100)}%",
            Width = 40,
            FontSize = 13,
            TextAlignment = TextAlignment.Right,
            VerticalAlignment = VerticalAlignment.Center,
            Foreground = new SolidColorBrush(WindowChrome.TextSecondary)
        };
        var slider = WindowChrome.MakeMacSlider(0.7, 1.6, 0.1, prefs.HudScale, enabled: true, v =>
        {
            var clamped = AppPrefs.ClampScale(v);
            pctText.Text = $"{Math.Round(clamped * 100)}%";
            prefs.HudScale = clamped;
            prefs.Save();
            applyScale(clamped);
        });
        var scaleRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        scaleRow.Children.Add(slider);
        scaleRow.Children.Add(pctText);

        var mouseSlider = WindowChrome.MakeMacSlider(0.5, 2.0, 0.15, 1.0, enabled: false, null);

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("General_BarSize"), scaleRow, Loc.T("General_BarSizeHint")),
            WindowChrome.MakeLabeledRow(Loc.T("General_MouseSpeed"), mouseSlider)
        ]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("General_MouseSpeedNote")));

        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("General_HelpSection")));
        var supportBtn = WindowChrome.MakeMacButton(Loc.T("Menu_ContactSupport"), openSupport);
        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("General_HelpPrompt"), supportBtn)
        ]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("General_HelpDetail")));
        return root;
    }

    public static UIElement BuildShortcuts()
    {
        var prefs = AppPrefs.Shared;
        var root = new StackPanel { Spacing = 4 };
        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Shortcuts_Section")));

        var launcher = new ShortcutRecorder(Loc.T("Shortcuts_Launcher"), () => prefs.LauncherHotkey,
            v => { prefs.LauncherHotkey = v; prefs.Save(); }, () => ActiveHotkeys.LauncherDisplay);
        var stop = new ShortcutRecorder(Loc.T("Shortcuts_Stop"), () => prefs.StopHotkey,
            v => { prefs.StopHotkey = v; prefs.Save(); }, () => ActiveHotkeys.StopDisplay);
        string[] voiceCodes = ["LeftCtrl", "RightAlt", "Off"];
        string[] voiceLabels = [.. voiceCodes.Select(ActiveHotkeys.VoiceKeyLabel)];
        var voicePopup = WindowChrome.MakeMacPopup(voiceLabels, Math.Max(0, Array.IndexOf(voiceCodes, prefs.VoiceKey)), i =>
        {
            prefs.VoiceKey = voiceCodes[i];
            prefs.Save();
        });

        var resetBtn = WindowChrome.MakeMacButton(Loc.T("Shortcuts_RestoreDefaults"), () =>
        {
            prefs.RestoreDefaultShortcuts();
        });

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WithNote(WindowChrome.MakeLabeledRow(Loc.T("Shortcuts_Launcher"), launcher.Element), launcher.Note),
            WithNote(WindowChrome.MakeLabeledRow(Loc.T("Shortcuts_Stop"), stop.Element), stop.Note),
            WindowChrome.MakeLabeledRow(Loc.T("Shortcuts_VoiceKey"), voicePopup),
            WindowChrome.MakeCaption(Loc.T("Shortcuts_Hint"), 11),
            resetBtn
        ], rowMinHeight: 40));
        return root;
    }

    /// <summary>A row with its recorder note under it (collapsed until a key is refused), in one card row.</summary>
    static StackPanel WithNote(UIElement row, FrameworkElement note)
    {
        var stack = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        stack.Children.Add(row);
        stack.Children.Add(note);
        return stack;
    }
}
