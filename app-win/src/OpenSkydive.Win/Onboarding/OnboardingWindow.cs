using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// Three-page onboarding window matching macOS OnboardingView (1000x688 incl. 28 DIP caption,
/// animated ASCII 0/1 backdrop, plain filled pager dashes, 64px badge + 44pt gradient header,
/// live animated demos on pages 1 &amp; 3, macOS 2-column layout on page 2).
/// </summary>
public sealed partial class OnboardingWindow : Window
{
    private const int PageCount = 3;
    private const int PageWidth = 1000, PageHeight = 688;
    private static readonly Color Flame = WindowChrome.Hex(0xFD3717);
    private static readonly Color Ember = WindowChrome.Hex(0xFD6C26);
    private static readonly Color Peach = WindowChrome.Hex(0xFDC799);
    private static readonly Color Cream = WindowChrome.Hex(0xFCE8D4);
    private static readonly Color Secondary = Color.FromArgb(158, 255, 255, 255);

    private readonly Action _onFinish;
    private readonly OnboardingBackdrop _backdrop = new();
    private readonly StackPanel _pager = new() { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Top };
    private readonly Grid _stage = new();
    private readonly DispatcherTimer _timer = new() { Interval = TimeSpan.FromMilliseconds(33) };
    private double _demoTime;
    private int _page;

    private WelcomeDemoView? _welcomeDemo;
    private ShortcutsDemoView? _shortcutsDemo;
    private readonly List<(Border Row, Border Bar, FrameworkElement Icon, TextBlock Title)> _sceneRows = [];

    public OnboardingWindow(int startPage, Action onFinish)
    {
        _page = Math.Clamp(startPage, 0, PageCount - 1);
        _onFinish = onFinish;

        WindowChrome.Configure(this, Loc.T("Onboarding_Title"), PageWidth, PageHeight, resizable: false);

        var root = new Grid
        {
            RequestedTheme = ElementTheme.Dark,
            Background = new SolidColorBrush(WindowChrome.Hex(0x0B0B0D)),
            Width = PageWidth,
            Height = PageHeight
        };
        root.Children.Add(_backdrop.Element);
        root.Children.Add(_stage);

        _pager.Margin = new Thickness(0, 44, 0, 0);
        root.Children.Add(_pager);

        WindowChrome.AttachFixedCaption(this, root);
        Content = FitToWindow(root);
        _timer.Tick += OnTick;
        ActiveHotkeys.Changed += OnHotkeysChanged;
        Closed += (_, _) => { _timer.Stop(); ActiveHotkeys.Changed -= OnHotkeysChanged; };
        _timer.Start();

        Render();
    }

    /// <summary>Page 3 shows the keys actually registered; redraw it when they change.</summary>
    private void OnHotkeysChanged()
    {
        if (_page == 2) Render();
    }

    public void GoToPage(int page)
    {
        _page = Math.Clamp(page, 0, PageCount - 1);
        _demoTime = 0;
        Render();
    }

    private void OnTick(object? sender, object e)
    {
        _demoTime += 0.033;
        _backdrop.Step(0.033);
        if (_page == 0)
        {
            _welcomeDemo?.Update(_demoTime);
            UpdateSceneRows(_demoTime);
        }
        else if (_page == 2)
        {
            _shortcutsDemo?.Update(_demoTime, AppPrefs.Shared);
            UpdateSceneRows(_demoTime);
        }
    }

    private void UpdateSceneRows(double t)
    {
        var loop = t % 12.0;
        var activeIdx = Math.Min(2, (int)(loop / 4.0));
        var frac = Math.Clamp((loop - activeIdx * 4.0) / 4.0, 0, 1);
        for (var i = 0; i < _sceneRows.Count; i++)
        {
            var isActive = i == activeIdx;
            var (row, bar, icon, title) = _sceneRows[i];
            row.Background = new SolidColorBrush(Color.FromArgb((byte)(isActive ? 23 : 0), 255, 255, 255));
            bar.Width = isActive ? Math.Max(0, 300 * frac) : 0;
            bar.Opacity = isActive ? 1 : 0;
            var fg = new SolidColorBrush(isActive ? Colors.White : Secondary);
            title.Foreground = fg;
            if (icon is FontIcon fi) fi.Foreground = fg;
        }
    }

    private void Render()
    {
        _backdrop.SetPage(_page);
        _pager.Children.Clear();
        for (var i = 0; i < PageCount; i++)
        {
            var idx = i;
            var hit = new Border
            {
                Padding = new Thickness(0, 6, 0, 6),
                Background = new SolidColorBrush(Colors.Transparent),
                Child = new Border
                {
                    Width = i == _page ? 28 : 18,
                    Height = 4,
                    CornerRadius = new CornerRadius(2),
                    Background = new SolidColorBrush(Color.FromArgb((byte)(i == _page ? 242 : 72), 255, 255, 255))
                }
            };
            _pager.Children.Add(MakeAccessibleButton(hit, Loc.Format("Onb_PageN", i + 1), () => GoToPage(idx)));
        }

        _sceneRows.Clear();
        _welcomeDemo = null;
        _shortcutsDemo = null;
        _stage.Children.Clear();
        _stage.Children.Add(_page switch
        {
            0 => BuildWelcomePage(),
            1 => BuildRequirementsPage(),
            _ => BuildShortcutsPage()
        });
    }

    private UIElement BuildWelcomePage()
    {
        var grid = new Grid { Padding = new Thickness(48, 86, 48, 36), RowSpacing = 20 };
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        grid.Children.Add(MakeHeader(Loc.T("Onb_WelcomeTitle"), Loc.T("Onb_WelcomeSubtitle")));

        var mid = new Grid { ColumnSpacing = 44, VerticalAlignment = VerticalAlignment.Center };
        mid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(380) });
        mid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var features = new StackPanel { Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
        features.Children.Add(AddSceneRow(MakeFeatureGlyph(0), Loc.T("Onb_Feature1"), 0));
        features.Children.Add(AddSceneRow(MakeFeatureGlyph(1), Loc.T("Onb_Feature2"), 1));
        features.Children.Add(AddSceneRow(MakeFeatureGlyph(2), Loc.T("Onb_Feature3"), 2));
        Grid.SetColumn(features, 0);
        mid.Children.Add(features);

        _welcomeDemo = new WelcomeDemoView();
        Grid.SetColumn(_welcomeDemo.Element, 1);
        mid.Children.Add(_welcomeDemo.Element);

        Grid.SetRow(mid, 1);
        grid.Children.Add(mid);

        var nextBtn = MakePrimaryButton(Loc.T("Onb_Next"), wide: false, () => GoToPage(1));
        nextBtn.HorizontalAlignment = HorizontalAlignment.Right;
        Grid.SetRow(nextBtn, 2);
        grid.Children.Add(nextBtn);
        UpdateSceneRows(0);
        return grid;
    }

    private UIElement BuildRequirementsPage()
    {
        var cols = new Grid { Padding = new Thickness(48, 90, 48, 28), ColumnSpacing = 48 };
        cols.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(440) });
        cols.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(450) });

        // Left visual stage (440 DIP)
        var leftCard = new Border
        {
            Width = 440,
            Height = 420,
            CornerRadius = new CornerRadius(18),
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            Padding = new Thickness(28),
            VerticalAlignment = VerticalAlignment.Center,
            Child = new StackPanel
            {
                Spacing = 14,
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Center,
                Children =
                {
                    new FontIcon { Glyph = "\uE73E", FontSize = 48, Foreground = new SolidColorBrush(Ember), HorizontalAlignment = HorizontalAlignment.Center },
                    new TextBlock { Text = Loc.T("Onb_ReqTitle"), FontSize = 20, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White), HorizontalAlignment = HorizontalAlignment.Center },
                    WindowChrome.MakeCaption(Loc.T("Requirements_NoTccNote"), 13)
                }
            }
        };
        Grid.SetColumn(leftCard, 0);
        cols.Children.Add(leftCard);

        // Right column (450 DIP) matching macOS PermissionsPage
        var right = new Grid();
        right.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        right.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        right.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        var headlineBrush = MakeHeadlineBrush();
        var head = new StackPanel { Spacing = 10 };
        head.Children.Add(new TextBlock { Text = Loc.T("Onb_GiveHand"), FontSize = 36, FontWeight = Microsoft.UI.Text.FontWeights.Bold, Foreground = headlineBrush, TextWrapping = TextWrapping.Wrap });
        head.Children.Add(new TextBlock { Text = Loc.T("Onb_ReqSubtitle"), FontSize = 14, Foreground = new SolidColorBrush(Secondary), TextWrapping = TextWrapping.Wrap });
        Grid.SetRow(head, 0);
        right.Children.Add(head);

        var rowsStack = new StackPanel { Spacing = 0 };
        var card = new Border
        {
            Margin = new Thickness(0, 22, 0, 16),
            VerticalAlignment = VerticalAlignment.Top,
            Background = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(18),
            Child = rowsStack
        };
        Grid.SetRow(card, 1);
        right.Children.Add(card);

        var continueBtn = MakePrimaryButton(Loc.T("Onb_Continue"), wide: true, () => GoToPage(2));
        continueBtn.IsEnabled = false;
        var laterLink = new TextBlock
        {
            Text = Loc.T("Onb_SetUpLater"),
            FontSize = 15,
            FontWeight = Microsoft.UI.Text.FontWeights.Medium,
            Foreground = new SolidColorBrush(Secondary),
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 10, 0, 4)
        };

        async Task RefreshAsync()
        {
            rowsStack.Children.Clear();
            var r = await RequirementsChecker.CheckAsync();
            AddApprovalRow(rowsStack, "\uE7F4", Loc.T("Req_Helper"), r.HelperFound,
                r.HelperFound ? (r.HelperAnswers ? Loc.T("Req_HelperAnswering") : r.HelperPath) : Loc.T("Req_HelperMissing"), () => _ = RefreshAsync(), false);
            AddApprovalRow(rowsStack, "\uE7F8", Loc.T("Req_Session"), r.InteractiveSession,
                r.InteractiveSession ? Loc.Format("Req_SessionOk", r.SessionId) : Loc.T("Req_SessionFail"), () => _ = RefreshAsync(), true);
            AddApprovalRow(rowsStack, "\uE72E", Loc.T("Req_Integrity"), r.NormalIntegrity,
                r.NormalIntegrity ? Loc.T("Req_IntegrityOk") : Loc.Format("Req_IntegrityWarn", r.IntegrityLevel), () => _ = RefreshAsync(), true);
            continueBtn.IsEnabled = r.AllReady;
        }
        _ = RefreshAsync();

        var footer = new StackPanel { Spacing = 2 };
        footer.Children.Add(continueBtn);
        footer.Children.Add(MakeAccessibleButton(laterLink, Loc.T("Onb_SetUpLater"), () => GoToPage(2)));
        Grid.SetRow(footer, 2);
        right.Children.Add(footer);

        Grid.SetColumn(right, 1);
        cols.Children.Add(right);
        return cols;
    }

    private UIElement BuildShortcutsPage()
    {
        var prefs = AppPrefs.Shared;
        var grid = new Grid { Padding = new Thickness(48, 86, 48, 36), RowSpacing = 20 };
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        grid.Children.Add(MakeHeader(Loc.T("Onb_ShortcutsTitle"), Loc.T("Onb_ShortcutsSubtitle")));

        var mid = new Grid { ColumnSpacing = 44, VerticalAlignment = VerticalAlignment.Center };
        mid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(380) });
        mid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var rows = new StackPanel { Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
        rows.Children.Add(AddSceneRow(MakeKeyChip(ActiveHotkeys.LauncherDisplay), Loc.T("Onb_KeyOpen"), 0, textMaxWidth: 175));
        rows.Children.Add(AddSceneRow(MakeKeyChip(ActiveHotkeys.VoiceKeyLabel(prefs.VoiceKey)), Loc.T("Onb_KeyVoice"), 1, textMaxWidth: 175));
        rows.Children.Add(AddSceneRow(MakeKeyChip(ActiveHotkeys.StopDisplay), Loc.T("Onb_KeyStop"), 2, textMaxWidth: 175));
        Grid.SetColumn(rows, 0);
        mid.Children.Add(rows);

        _shortcutsDemo = new ShortcutsDemoView();
        Grid.SetColumn(_shortcutsDemo.Element, 1);
        mid.Children.Add(_shortcutsDemo.Element);

        Grid.SetRow(mid, 1);
        grid.Children.Add(mid);

        var finishBtn = MakePrimaryButton(Loc.T("Onb_StartUsing"), wide: false, _onFinish);
        finishBtn.HorizontalAlignment = HorizontalAlignment.Right;
        Grid.SetRow(finishBtn, 2);
        grid.Children.Add(finishBtn);
        UpdateSceneRows(0);
        return grid;
    }

    // Feature rows take the column's width (one line for the Chinese copy, as on macOS); key rows pass their own cap.
    private Border AddSceneRow(FrameworkElement lead, string title, int sceneIndex, double textMaxWidth = double.PositiveInfinity)
    {
        var titleBlock = new TextBlock
        {
            Text = title,
            FontSize = 18,
            FontWeight = Microsoft.UI.Text.FontWeights.Medium,
            Foreground = new SolidColorBrush(Secondary),
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = textMaxWidth,
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Center
        };
        var row = new Grid { ColumnSpacing = 14 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        lead.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(lead, 0);
        row.Children.Add(lead);
        Grid.SetColumn(titleBlock, 1);
        row.Children.Add(titleBlock);

        var bar = new Border
        {
            Height = 2,
            Width = 0,
            CornerRadius = new CornerRadius(1),
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Bottom,
            Margin = new Thickness(0, 8, 0, 0),
            Background = new SolidColorBrush(Ember)
        };
        var content = new StackPanel();
        content.Children.Add(row);
        content.Children.Add(bar);

        var wrap = new Border
        {
            CornerRadius = new CornerRadius(18),
            Padding = new Thickness(20, 16, 20, 12),
            Child = content
        };
        wrap.PointerPressed += (_, _) => _demoTime = sceneIndex * 4.0;
        _sceneRows.Add((wrap, bar, lead, titleBlock));
        return wrap;
    }

    private static void AddApprovalRow(StackPanel host, string glyph, string title, bool ok, string detail, Action recheck, bool divider)
    {
        if (divider) host.Children.Add(new Border { Height = 1, Background = new SolidColorBrush(Color.FromArgb(20, 255, 255, 255)) });
        var grid = new Grid { ColumnSpacing = 12, Padding = new Thickness(16, 12, 16, 12) };
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var tile = new Border
        {
            Width = 38,
            Height = 38,
            CornerRadius = new CornerRadius(10),
            Background = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            Child = new FontIcon { Glyph = glyph, FontSize = 17, Foreground = new SolidColorBrush(Colors.White), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
        };
        grid.Children.Add(tile);

        var text = new StackPanel { Spacing = 2, VerticalAlignment = VerticalAlignment.Center };
        text.Children.Add(new TextBlock { Text = title, FontSize = 15, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White) });
        text.Children.Add(new TextBlock { Text = detail, FontSize = 11, Foreground = new SolidColorBrush(Secondary), TextWrapping = TextWrapping.Wrap });
        Grid.SetColumn(text, 1);
        grid.Children.Add(text);

        FrameworkElement statusEl;
        if (ok)
        {
            var granted = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 5, VerticalAlignment = VerticalAlignment.Center };
            granted.Children.Add(new FontIcon { Glyph = "\uE73E", FontSize = 13, Foreground = new SolidColorBrush(WindowChrome.StatusGreen) });
            granted.Children.Add(new TextBlock { Text = Loc.T("Status_Ready"), FontSize = 13, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(WindowChrome.StatusGreen) });
            statusEl = granted;
        }
        else
        {
            var action = new Border
            {
                Height = 30,
                CornerRadius = new CornerRadius(15),
                Padding = new Thickness(12, 0, 12, 0),
                Background = new SolidColorBrush(Color.FromArgb(56, Ember.R, Ember.G, Ember.B)),
                VerticalAlignment = VerticalAlignment.Center,
                Child = new TextBlock { Text = Loc.T("Requirements_Recheck"), FontSize = 13, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Peach), VerticalAlignment = VerticalAlignment.Center }
            };
            statusEl = MakeAccessibleButton(action, Loc.T("Requirements_Recheck"), recheck);
        }
        Grid.SetColumn(statusEl, 2);
        grid.Children.Add(statusEl);
        host.Children.Add(grid);
    }
}
