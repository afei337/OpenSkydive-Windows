using Microsoft.UI.Xaml;
using OpenSkydive.CommandBar;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Settings &gt; Voice: the Mars Voice card (macOS VoiceMarsCard.swift, <see cref="MarsVoice"/>). Ready with no setup
/// once signed in with a plan; otherwise it offers Sign in (or Choose a plan when signed in), which opens Settings &gt;
/// Account. Its language is the Windows speech language setting, shown while it is in use.
/// </summary>
internal sealed partial class VoicePane
{
    static readonly Traits MarsTraits = new(true, false, 5, 5, true);

    VoiceModelCard MarsCard()
    {
        var card = new VoiceModelCard(VoiceParts.BrandTile(null, VoiceParts.Glyph("\uE720")), Loc.T("Voice_MarsName"),
            Loc.T("Voice_MarsBadge"), Loc.T("Voice_MarsDetail"));
        card.SetChips([VoiceParts.Chip("scope", Loc.T("Voice_Accuracy"), 5), VoiceParts.Chip("\uE945", Loc.T("Voice_Speed"), 5),
            VoiceParts.Chip("\uE774", Loc.T("Voice_ChineseEnglish")), VoiceParts.Chip("\uE823", Loc.T("Voice_RealTime")),
            VoiceParts.Chip("\uE753", Loc.T("Voice_FilterOnline"))]);
        var account = WindowChrome.MakeMacButton("", () =>
        {
            if (owner is SettingsWindow settings) settings.SelectPane(SettingsPaneId.Account);
        });
        card.Trailing.Children.Add(account);
        var language = LanguageRow();
        card.Body.Children.Add(language);

        void Sync()
        {
            var available = MarsVoice.Available;
            card.Engine = available ? MarsVoice.Engine : null;
            account.Content = Loc.T(MarsVoice.SignedIn ? "Voice_ChoosePlan" : "Voice_SignIn");
            account.Visibility = available ? Visibility.Collapsed : Visibility.Visible;
            language.Visibility = available && AppPrefs.Shared.SpeechEngine == MarsVoice.Engine ? Visibility.Visible : Visibility.Collapsed;
            card.Sync();
        }
        marsSync = Sync;
        Sync();
        return card;
    }

    /// <summary>Shows the account's answer and the engine in use; VoicePane calls it after a pick or an account change.</summary>
    Action? marsSync;

    /// <summary>"Language" with Automatic and every Windows speech language: Windows speech and Mars Voice share it.</summary>
    static UIElement LanguageRow()
    {
        var codes = new List<string> { SpeechLanguages.Automatic };
        codes.AddRange(SpeechLanguages.Choices());
        var picked = AppPrefs.Shared.SpeechLanguage;
        if (picked.Length > 0 && !codes.Contains(picked)) codes.Add(picked);
        var labels = codes.Select(c => c.Length == 0 ? Loc.T("Voice_Automatic") : SpeechLanguages.Name(c)).ToArray();
        var popup = WindowChrome.MakeMacPopup(labels, Math.Max(0, codes.IndexOf(picked)), i =>
        {
            AppPrefs.Shared.SpeechLanguage = codes[i];
            AppPrefs.Shared.Save();
        });
        return WindowChrome.MakeLabeledRow(Loc.T("VoiceMenu_Language"), popup);
    }
}
