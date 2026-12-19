using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The Voice capsule at the left of the status row and its dropdown card (macOS HUDView.status + VoiceMenu.swift):
/// "Voice · &lt;model&gt;" keeps its full text; the Agent capsule after it is the one that truncates. Both cards share
/// the panel's extra room through <see cref="HudModel.Menu"/>.
/// </summary>
public sealed partial class HudView
{
    VoiceMenuCard voiceMenuCard = null!;
    Button? voicePill;
    bool voiceMenuOpen;
    DateTime lastListAsk;

    VoiceMenuCard CreateVoiceMenu()
    {
        voiceMenuCard = new VoiceMenuCard(
            onClose: () => SetVoiceMenuOpen(false),
            openVoiceSettings: () => { VoiceMenuCard.RequestVoicePane(); onOpenSettings(); },
            openAccountSettings: () => { VoiceMenuCard.RequestAccountPane(); onOpenSettings(); });
        MarsVoice.Changed += () => DispatcherQueue.TryEnqueue(Refresh);
        AppPrefs.Shared.Changed += () => DispatcherQueue.TryEnqueue(() => { Refresh(); onLayoutChanged(); });
        LocalVoiceModels.Shared.Changed += () => DispatcherQueue.TryEnqueue(Refresh);
        model.MenusClosed += () => { voiceMenuOpen = false; agentMenuOpen = false; };
        LocalVoiceModels.Shared.Refresh();
        return voiceMenuCard;
    }

    public void SetVoiceMenuOpen(bool open)
    {
        if (voiceMenuOpen == open) return;
        if (open) { LocalVoiceModels.Shared.Refresh(); MarsVoice.Refresh(); SetAgentMenuOpen(false); }
        voiceMenuOpen = open;
        model.Menu("voice", open);
        Refresh();
        onLayoutChanged();
    }

    void RefreshVoiceMenu()
    {
        // The list is read when the bar starts, often before the service is up: ask again once it answers.
        if (LocalVoiceModels.Shared.List is null && model.Health is { Ok: true } && DateTime.UtcNow - lastListAsk > TimeSpan.FromSeconds(2))
        {
            lastListAsk = DateTime.UtcNow;
            LocalVoiceModels.Shared.Refresh();
        }
        voiceMenuCard.Visibility = voiceMenuOpen ? Visibility.Visible : Visibility.Collapsed;
        if (voiceMenuOpen) voiceMenuCard.Update();
        // The Agent card opens under the Agent capsule, which sits after the Voice capsule.
        agentMenuCard.Margin = new Thickness((voicePill?.ActualWidth ?? 0) + 8, 0, 0, 0);
    }

    Button MakeVoicePill()
    {
        var local = LocalVoiceModels.ModelId(AppPrefs.Shared.SpeechEngine) is not null;
        UIElement icon = local
            ? new FontIcon { Glyph = "\uE950", FontSize = 16, Foreground = new SolidColorBrush(Colors.White) }
            : CreateWaveformGlyph();
        var btn = ControlPalette.CreateBareButton();
        var text = Loc.Format("Bar_VoicePill", VoiceMenuCard.Title());
        btn.Content = MakeMenuPill(icon, text, voiceMenuOpen, maxWidth: 300, textMax: 240);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(btn, text);
        btn.Click += (_, _) => SetVoiceMenuOpen(!voiceMenuOpen);
        HoverTip.Attach(btn, Loc.T("Bar_VoiceHelp"));
        btn.SizeChanged += (_, _) => { if (agentMenuOpen) RefreshVoiceMenu(); };
        voicePill = btn;
        return btn;
    }
}
