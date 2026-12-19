using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Settings &gt; Voice (macOS VoiceSettings.swift + VoiceLocalSection.swift + VoiceMarsCard.swift): first every voice input model as a card,
/// filtered by chips (All / Online / Local / API key / Fast / Accurate / Punctuation), then listen on open, the
/// vocabulary and the rewrite. While a download runs only the cards are rebuilt, never the page, so text in the
/// Doubao fields and the "Add model" form stays.
/// </summary>
internal sealed partial class VoicePane
{
    internal enum Filter { All, Online, Local, Api, Fast, Accurate, Punctuation }
    internal readonly record struct Traits(bool Online, bool Api, int Accuracy, int Speed, bool Punctuation);

    static readonly (Filter F, string Symbol, string Key)[] Chips =
    [
        (Filter.All, "\uF0E2", "Voice_FilterAll"), (Filter.Online, "\uE753", "Voice_FilterOnline"),
        (Filter.Local, "\uEDA2", "Voice_Local"), (Filter.Api, "\uE192", "Voice_FilterApi"),
        (Filter.Fast, "\uE945", "Voice_FilterFast"), (Filter.Accurate, "scope", "Voice_FilterAccurate"),
        (Filter.Punctuation, "quote", "Voice_Punctuation"),
    ];

    readonly Window owner;
    readonly StackPanel root = new() { Spacing = 10 };
    readonly WrapPanel chipRow = new() { Spacing = 8 };
    readonly TextBlock description, problem, footer;
    readonly StackPanel cardsHost = new() { Spacing = 10 };
    readonly StackPanel addHost = new() { Spacing = 6 };
    readonly VoiceModelCard windowsCard, marsCard, doubaoCard;
    readonly List<VoiceModelCard> localCards = [];
    readonly DispatcherTimer retry = new() { Interval = TimeSpan.FromSeconds(2) };
    Filter filter = Filter.All;
    bool adding;

    public static UIElement Build(Window owner) => new VoicePane(owner).root;

    VoicePane(Window owner)
    {
        this.owner = owner;
        var store = LocalVoiceModels.Shared;
        var header = new StackPanel { Spacing = 4, Margin = new Thickness(4, 6, 4, 0) };
        header.Children.Add(new TextBlock { Text = Loc.T("Voice_ModelsTitle"), FontSize = 17, FontWeight = VoiceParts.Semibold, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) });
        description = new TextBlock { FontSize = 13, TextWrapping = TextWrapping.Wrap, Foreground = new SolidColorBrush(WindowChrome.TextSecondary) };
        header.Children.Add(description);
        problem = new TextBlock { FontSize = 11, TextWrapping = TextWrapping.Wrap, Foreground = new SolidColorBrush(WindowChrome.StatusRed) };
        footer = WindowChrome.MakeGroupFooter("");
        windowsCard = WindowsCard();
        marsCard = MarsCard();
        doubaoCard = DoubaoCard();

        root.Children.Add(header);
        root.Children.Add(chipRow);
        root.Children.Add(problem);
        root.Children.Add(cardsHost);
        root.Children.Add(addHost);
        root.Children.Add(BuildVoiceSection());

        void OnModels() => Render();
        void OnPrefs() => root.DispatcherQueue.TryEnqueue(SyncCards);
        store.Changed += OnModels;
        AppPrefs.Shared.Changed += OnPrefs;
        MarsVoice.Changed += OnPrefs;
        retry.Tick += (_, _) => { if (store.List is null || store.Problem is not null) store.Refresh(); };
        root.Loaded += (_, _) => { retry.Start(); MarsVoice.Refresh(); };
        root.Unloaded += (_, _) => { store.Changed -= OnModels; AppPrefs.Shared.Changed -= OnPrefs; MarsVoice.Changed -= OnPrefs; retry.Stop(); };
        // Settings asks for the list itself when it opens (it may open before the command bar ever did).
        store.Refresh();
        Render();
    }

    static bool Shows(Filter f, Traits t) => f switch
    {
        Filter.Online => t.Online,
        Filter.Local => !t.Online,
        Filter.Api => t.Api,
        Filter.Fast => t.Speed >= 5,
        Filter.Accurate => t.Accuracy >= 5 || (t.Accuracy >= 4 && !t.Online),
        Filter.Punctuation => t.Punctuation,
        _ => true,
    };

    static Traits TraitsOf(LocalVoiceModel m) => new(false, false, m.Accuracy, m.Speed, m.Punctuation);
    static readonly Traits WindowsTraits = new(false, false, 4, 5, true);
    static readonly Traits DoubaoTraits = new(true, true, 5, 4, true);

    void Render()
    {
        var store = LocalVoiceModels.Shared;
        description.Text = Loc.T(filter is Filter.Online or Filter.Api ? "Voice_ModelsOnlineNote"
            : filter == Filter.Local ? "Voice_ModelsLocalNote" : "Voice_ModelsNote");
        problem.Text = store.Problem ?? "";
        problem.Visibility = store.Problem is null ? Visibility.Collapsed : Visibility.Visible;
        RenderChips();

        var models = store.List?.Models ?? [];
        cardsHost.Children.Clear();
        localCards.Clear();
        foreach (var m in models.Where(m => m.Recommended && Shows(filter, TraitsOf(m)))) cardsHost.Children.Add(LocalCard(m));
        if (Shows(filter, WindowsTraits)) cardsHost.Children.Add(windowsCard.Element);
        if (Shows(filter, MarsTraits)) cardsHost.Children.Add(marsCard.Element);
        if (Shows(filter, DoubaoTraits)) cardsHost.Children.Add(doubaoCard.Element);
        foreach (var m in models.Where(m => !m.Recommended && Shows(filter, TraitsOf(m)))) cardsHost.Children.Add(LocalCard(m));
        SyncCards();
        RenderAdd();
    }

    /// <summary>Marks the card in use after a pick (from a card, the command bar or a link) without rebuilding any.</summary>
    void SyncCards()
    {
        windowsCard.Sync();
        marsSync?.Invoke();
        doubaoCard.Sync();
        foreach (var c in localCards) c.Sync();
    }

    void RenderChips()
    {
        chipRow.Children.Clear();
        foreach (var (f, symbol, key) in Chips)
        {
            var on = f == filter;
            var color = on ? VoiceParts.Accent : WindowChrome.TextPrimary;
            var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
            row.Children.Add(VoiceParts.ChipIcon(symbol, color, 13));
            row.Children.Add(new TextBlock { Text = Loc.T(key), FontSize = 13, FontWeight = Microsoft.UI.Text.FontWeights.Medium, Foreground = new SolidColorBrush(color) });
            var chip = new Border
            {
                Child = row,
                Padding = new Thickness(12, 6, 12, 6),
                CornerRadius = new CornerRadius(15),
                Background = new SolidColorBrush(on ? Windows.UI.Color.FromArgb(31, 10, 132, 255) : Windows.UI.Color.FromArgb(20, 152, 152, 157)),
                BorderBrush = new SolidColorBrush(on ? VoiceParts.Accent : Windows.UI.Color.FromArgb(64, 152, 152, 157)),
                BorderThickness = new Thickness(on ? 1.5 : 1),
            };
            var pick = f;
            chip.Tapped += (_, _) => { filter = pick; Render(); };
            chipRow.Children.Add(chip);
        }
    }

    UIElement BuildVoiceSection()
    {
        var prefs = AppPrefs.Shared;
        var section = new StackPanel { Spacing = 4 };
        section.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Voice_SectionVoice")));
        var listen = WindowChrome.MakeMacSwitch(prefs.ListenOnOpen, on => { prefs.ListenOnOpen = on; prefs.Save(); });
        var rewrite = WindowChrome.MakeMacSwitch(prefs.VoiceRewrite, on => { prefs.VoiceRewrite = on; prefs.Save(); });
        var vocab = new StackPanel { Spacing = 6 };
        vocab.Children.Add(new TextBlock { Text = Loc.T("Voice_Vocabulary"), FontSize = 13, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) });
        var box = new TextBox { Text = prefs.Vocabulary, AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, Height = 76, PlaceholderText = Loc.T("Voice_VocabPlaceholder"), UseSystemFocusVisuals = false };
        box.TextChanged += (_, _) => { prefs.Vocabulary = box.Text; prefs.Save(); };
        vocab.Children.Add(box);
        section.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("Voice_ListenOnOpen"), listen),
            vocab,
            WindowChrome.MakeLabeledRow(Loc.T("Voice_Rewrite"), rewrite),
        ]));
        section.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Voice_RewriteDetail")));
        return section;
    }
}
