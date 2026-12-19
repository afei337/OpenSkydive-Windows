using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.CommandBar;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>The cards of Settings &gt; Voice: Windows speech, Doubao, each local model, and "Add model" (Mars Voice: VoicePane.Mars.cs).</summary>
internal sealed partial class VoicePane
{
    VoiceModelCard WindowsCard()
    {
        var card = new VoiceModelCard(VoiceParts.BrandTile(null, VoiceParts.WindowsMark()), Loc.T("Voice_EngineWindows"),
            Loc.T("Voice_WindowsBadge"), Loc.T("Voice_WindowsDetail")) { Engine = "windows" };
        card.SetChips([VoiceParts.Chip("scope", Loc.T("Voice_Accuracy"), 4), VoiceParts.Chip("\uE945", Loc.T("Voice_Speed"), 5),
            VoiceParts.Chip("\uE823", Loc.T("Voice_RealTime")), VoiceParts.Chip("\uEDA2", Loc.T("Voice_Local"))]);
        card.Body.Children.Add(LanguageRow());
        return card;
    }

    VoiceModelCard DoubaoCard()
    {
        var prefs = AppPrefs.Shared;
        var saved = DoubaoToken.IsReady(prefs.DoubaoAppId);
        var open = false;
        var card = new VoiceModelCard(VoiceParts.BrandTile("doubao"), Loc.T("Voice_DoubaoName"), Loc.T("Voice_DoubaoBadge"), Loc.T("Voice_DoubaoDetail"))
        { Engine = saved ? "doubao" : null };
        card.SetChips([VoiceParts.Chip("scope", Loc.T("Voice_Accuracy"), 5), VoiceParts.Chip("\uE945", Loc.T("Voice_Speed"), 4),
            VoiceParts.Chip("\uE774", Loc.T("Voice_ChineseEnglish")), VoiceParts.Chip("\uE823", Loc.T("Voice_RealTime")),
            VoiceParts.Chip("\uE753", Loc.T("Voice_FilterOnline"))]);

        var appId = WindowChrome.MakeMacTextField(prefs.DoubaoAppId, Loc.T("Voice_DoubaoAppIdPlaceholder"), 360);
        appId.TextChanged += (_, _) => { prefs.DoubaoAppId = appId.Text.Trim(); prefs.Save(); };
        var token = new PasswordBox { PlaceholderText = Loc.T("Voice_DoubaoKeyPlaceholder"), Width = 280 };
        var note = WindowChrome.MakeCaption("");
        var gearLabel = new TextBlock { FontSize = 12, Foreground = new SolidColorBrush(WindowChrome.TextPrimary), VerticalAlignment = VerticalAlignment.Center };
        var form = new StackPanel { Spacing = 8 };
        var tokenRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        Button? save = null;
        save = WindowChrome.MakeMacButton(Loc.T("Voice_Save"), () =>
        {
            DoubaoToken.Save(token.Password, prefs.DoubaoAppId);
            token.Password = "";
            saved = DoubaoToken.IsReady(prefs.DoubaoAppId);
            card.Engine = saved ? "doubao" : null;
            if (saved) { open = false; prefs.SpeechEngine = "doubao"; prefs.Save(); }
            Sync();
        });
        tokenRow.Children.Add(token);
        tokenRow.Children.Add(save);
        form.Children.Add(appId);
        form.Children.Add(tokenRow);
        form.Children.Add(note);
        card.Body.Children.Add(form);

        var gear = WindowChrome.MakeMacButton("", () => { open = !open; Sync(); });
        var gearRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 5 };
        gearRow.Children.Add(new FontIcon { Glyph = "\uE713", FontSize = 11, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) });
        gearRow.Children.Add(gearLabel);
        gear.Content = gearRow;
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(gear, Loc.T("Voice_Settings"));
        card.Trailing.Children.Add(gear);

        void Sync()
        {
            gearLabel.Text = Loc.T(saved ? "Voice_Settings" : "Voice_SetUp");
            note.Text = Loc.T(saved ? "Voice_DoubaoSaved" : "Voice_DoubaoHelp");
            form.Visibility = open || (!saved && prefs.SpeechEngine == "doubao") ? Visibility.Visible : Visibility.Collapsed;
            if (save is not null) save.IsEnabled = true;
            card.Sync();
        }
        token.PasswordChanged += (_, _) => { if (save is not null) save.Opacity = token.Password.Trim().Length > 0 ? 1.0 : 0.42; };
        save.Opacity = 0.42;
        appId.TextChanged += (_, _) => { saved = DoubaoToken.IsReady(prefs.DoubaoAppId); card.Engine = saved ? "doubao" : null; Sync(); };
        Sync();
        return card;
    }

    UIElement LocalCard(LocalVoiceModel m)
    {
        var engine = LocalVoiceModels.Prefix + m.Id;
        var store = LocalVoiceModels.Shared;
        var symbol = m.Builtin ? VoiceParts.Waveform(Colors.Black, 22) : VoiceParts.Glyph("\uE8B7");
        var card = new VoiceModelCard(VoiceParts.BrandTile(m.Brand, symbol), m.DisplayName, m.DisplayBadge, m.DisplayDetail)
        { Engine = m.Installed ? engine : null };
        var chips = new List<Border>();
        if (m.Accuracy > 0) chips.Add(VoiceParts.Chip("scope", Loc.T("Voice_Accuracy"), m.Accuracy));
        if (m.Speed > 0) chips.Add(VoiceParts.Chip("\uE945", Loc.T("Voice_Speed"), m.Speed));
        if (m.Size > 0) chips.Add(VoiceParts.Chip("\uE7B8", VoiceParts.Megabytes(m.Size)));
        if (m.Languages.Length > 0) chips.Add(VoiceParts.Chip("\uE774", VoiceParts.LanguageNames(m.Languages)));
        if (m.Punctuation) chips.Add(VoiceParts.Chip("quote", Loc.T("Voice_Punctuation")));
        chips.Add(m.Streaming == false ? VoiceParts.Chip("\uE73E", Loc.T("Voice_AfterPause")) : VoiceParts.Chip("\uE823", Loc.T("Voice_RealTime")));
        chips.Add(VoiceParts.Chip("\uEDA2", Loc.T(m.Builtin ? "Voice_Local" : "Voice_AddedByYou")));
        card.SetChips(chips);
        card.SetError(m.Error);

        if (m.Downloading)
        {
            card.Trailing.Children.Add(VoiceParts.Progress(m.Progress, 90));
            var cancel = WindowChrome.MakeMacButton(Loc.T("Voice_Cancel"), () => store.Cancel(m.Id));
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(cancel, $"{Loc.T("Voice_Cancel")} {m.DisplayName}");
            card.Trailing.Children.Add(cancel);
        }
        else if (!m.Installed)
            card.Trailing.Children.Add(DownloadButton(() => store.Install(m.Id), m.DisplayName));
        if (m.Installed || !m.Builtin)
        {
            var menu = new MenuFlyout();
            var del = new MenuFlyoutItem { Text = Loc.T(m.Builtin ? "Voice_Delete" : "Voice_Remove"), Foreground = new SolidColorBrush(WindowChrome.StatusRed) };
            del.Click += (_, _) =>
            {
                if (AppPrefs.Shared.SpeechEngine == engine) { AppPrefs.Shared.SpeechEngine = "windows"; AppPrefs.Shared.Save(); }
                store.Remove(m.Id);
            };
            menu.Items.Add(del);
            var more = new Button
            {
                Content = new FontIcon { Glyph = "\uE712", FontSize = 14, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) },
                Flyout = menu, Padding = new Thickness(6, 2, 6, 2), BorderThickness = new Thickness(0),
                Background = new SolidColorBrush(Colors.Transparent), UseSystemFocusVisuals = false, IsTabStop = false,
            };
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(more, $"… {m.DisplayName}");
            card.Trailing.Children.Add(more);
        }
        card.Sync();
        localCards.Add(card);
        return card.Element;
    }

    static Button DownloadButton(Action onClick, string model)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 5 };
        row.Children.Add(new FontIcon { Glyph = "\uE896", FontSize = 11, Foreground = new SolidColorBrush(Colors.White) });
        row.Children.Add(new TextBlock { Text = Loc.T("Voice_Download"), FontSize = 12, Foreground = new SolidColorBrush(Colors.White) });
        var b = WindowChrome.MakeMacButton("", onClick);
        b.Content = row;
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(b, $"{Loc.T("Voice_Download")} {model}");
        b.Background = new SolidColorBrush(VoiceParts.Accent);
        b.Resources["ButtonBackgroundPointerOver"] = new SolidColorBrush(WindowChrome.Hex(0x2B95FF));
        b.Resources["ButtonBackgroundPressed"] = new SolidColorBrush(WindowChrome.Hex(0x0670DB));
        return b;
    }
}
