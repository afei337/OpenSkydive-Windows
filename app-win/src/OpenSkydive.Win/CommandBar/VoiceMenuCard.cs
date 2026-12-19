using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using OpenSkydive.Win.Settings;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The Voice capsule's dropdown card, as the macOS VoiceMenu.swift: picks, with checkmarks, the voice input model
/// (Windows speech on this PC, Mars Voice in the account's cloud, Doubao streaming ASR 2.0 on Volcengine, or a local
/// model downloaded in Settings) and, for Windows speech and Mars Voice, the recognition language. Picking Doubao without an App ID and Access Token, or asking for more
/// local models, opens Settings &gt; Voice, where each model is set up; picking Mars Voice while the account does not
/// include it opens Settings &gt; Account.
/// </summary>
public sealed partial class VoiceMenuCard : Grid
{
    readonly StackPanel rows = new() { Spacing = 0 };
    readonly Action onClose;
    readonly Action openVoiceSettings;
    readonly Action openAccountSettings;

    public VoiceMenuCard(Action onClose, Action openVoiceSettings, Action openAccountSettings)
    {
        this.onClose = onClose;
        this.openVoiceSettings = openVoiceSettings;
        this.openAccountSettings = openAccountSettings;
        MinWidth = 250;
        CornerRadius = new CornerRadius(18);
        HudGlass.Dress(this, 18);
        Padding = new Thickness(6);
        HorizontalAlignment = HorizontalAlignment.Left;
        VerticalAlignment = VerticalAlignment.Top;
        Visibility = Visibility.Collapsed;
        Children.Add(rows);
    }

    public void Update()
    {
        var prefs = AppPrefs.Shared;
        var engine = prefs.SpeechEngine;
        var doubaoReady = DoubaoToken.IsReady(prefs.DoubaoAppId);
        rows.Children.Clear();
        rows.Children.Add(MenuRows.Header(Loc.T("VoiceMenu_Model")));
        rows.Children.Add(Pick(Loc.T("VoiceMenu_Windows"), "windows"));
        var mars = MarsVoice.Available;
        rows.Children.Add(MenuRows.Row(Loc.T("VoiceMenu_Mars"), engine == MarsVoice.Engine, () =>
        {
            if (mars) Set(MarsVoice.Engine);
            else { onClose(); openAccountSettings(); }
        }, Loc.T(mars ? "VoiceMenu_PlanCredits" : "VoiceMenu_SignIn")));
        rows.Children.Add(MenuRows.Row(Loc.T("VoiceMenu_Doubao"), engine == "doubao", () =>
        {
            Set("doubao");
            if (!doubaoReady) openVoiceSettings();
        }, doubaoReady ? null : Loc.T("VoiceMenu_SetUp")));
        foreach (var m in LocalVoiceModels.Shared.Installed)
            rows.Children.Add(Pick(m.DisplayName, LocalVoiceModels.Prefix + m.Id, Loc.T("Voice_Local")));
        rows.Children.Add(MenuRows.Row(Loc.T("VoiceMenu_Download"), false, () => { onClose(); openVoiceSettings(); }));

        if (engine is not ("doubao") && LocalVoiceModels.ModelId(engine) is null)
        {
            rows.Children.Add(MenuRows.Separator());
            rows.Children.Add(MenuRows.Header(Loc.T("VoiceMenu_Language")));
            rows.Children.Add(PickLanguage(Loc.T("Voice_Automatic"), SpeechLanguages.Automatic));
            var ids = new List<string> { "zh-CN", "en-US" };
            if (prefs.SpeechLanguage.Length > 0 && !ids.Contains(prefs.SpeechLanguage)) ids.Add(prefs.SpeechLanguage);
            foreach (var id in ids) rows.Children.Add(PickLanguage(SpeechLanguages.Name(id), id));
        }
        rows.Children.Add(MenuRows.Separator());
        rows.Children.Add(MenuRows.Row(Loc.T("VoiceMenu_Settings"), false, () => { onClose(); openVoiceSettings(); }));
    }

    Button Pick(string title, string engine, string? detail = null) =>
        MenuRows.Row(title, AppPrefs.Shared.SpeechEngine == engine, () => Set(engine), detail);

    Button PickLanguage(string title, string id) =>
        MenuRows.Row(title, AppPrefs.Shared.SpeechLanguage == id, () =>
        {
            onClose();
            AppPrefs.Shared.SpeechLanguage = id;
            AppPrefs.Shared.Save();
        });

    void Set(string engine)
    {
        onClose();
        AppPrefs.Shared.SpeechEngine = engine;
        AppPrefs.Shared.Save();
    }

    /// <summary>"Windows", "Windows · Chinese (China)", "Mars Voice", "Mars Voice · sign in", "Doubao 2.0", "Doubao · not set up",
    /// a local model's name.</summary>
    public static string Title()
    {
        var prefs = AppPrefs.Shared;
        var store = LocalVoiceModels.Shared;
        if (LocalVoiceModels.ModelId(prefs.SpeechEngine) is { } id)
        {
            if (store.Model(id) is not { } m) return store.List is null ? id : Loc.T("VoiceMenu_LocalRemoved");
            return m.Installed ? m.DisplayName : Loc.Format("VoiceMenu_NotDownloaded", m.DisplayName);
        }
        if (prefs.SpeechEngine == "doubao")
            return Loc.T(DoubaoToken.IsReady(prefs.DoubaoAppId) ? "VoiceMenu_Doubao20" : "VoiceMenu_DoubaoNotSetUp");
        if (prefs.SpeechEngine == MarsVoice.Engine)
            return Loc.T(MarsVoice.Available ? "Voice_MarsName" : "VoiceMenu_MarsSignInTitle");
        return prefs.SpeechLanguage.Length == 0 ? "Windows" : "Windows · " + SpeechLanguages.Name(prefs.SpeechLanguage);
    }

    /// <summary>The Settings page the card's "Voice settings…" and "Set up…" rows open.</summary>
    public static void RequestVoicePane() => SettingsPanes.Request(SettingsPaneId.Voice);

    /// <summary>The Settings page the Mars Voice row opens while the account does not include it.</summary>
    public static void RequestAccountPane() => SettingsPanes.Request(SettingsPaneId.Account);
}
