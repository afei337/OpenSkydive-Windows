using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Sidebar settings window matching macOS SettingsView (780x648 incl. 28 DIP caption, 230px #333332 sidebar,
/// #141414 page, #181818 grouped cards, filled magnifier search box unfocused on open, drawn 22px/60px icons).
/// </summary>
public sealed class SettingsWindow : Window
{
    private readonly ServiceSupervisor _supervisor;
    private readonly ConfigStore _config = new();
    private readonly Action _openOnboarding;
    private readonly Action _openSupport;
    private readonly Action<double> _applyScale;

    private readonly StackPanel _navStack = new() { Spacing = 2 };
    private readonly StackPanel _detailHost = new() { Spacing = 10, Padding = new Thickness(20, 46, 20, 24) };
    private readonly ScrollViewer _detailScroll;
    private readonly TextBlock _sidebarStatus;
    private SettingsPaneId _selected;
    private string _query;

    public SettingsWindow(
        ServiceSupervisor supervisor,
        Action openOnboarding,
        Action openSupport,
        Action<double> applyScale,
        SettingsPaneId initialPane = SettingsPaneId.General,
        string initialQuery = "")
    {
        _supervisor = supervisor;
        _openOnboarding = openOnboarding;
        _openSupport = openSupport;
        _applyScale = applyScale;
        _selected = initialPane;
        _query = initialQuery;

        WindowChrome.Configure(this, Loc.T("Settings_Title"), 780, 648, resizable: false);

        var root = new Grid
        {
            RequestedTheme = ElementTheme.Dark,
            Background = new SolidColorBrush(WindowChrome.BgWindow)
        };
        root.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(230) });
        root.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var sidebar = new Grid
        {
            Background = new SolidColorBrush(WindowChrome.BgSidebar),
            BorderBrush = new SolidColorBrush(WindowChrome.BorderSubtle),
            BorderThickness = new Thickness(0, 0, 1, 0),
            Padding = new Thickness(10, 25, 10, 14)
        };
        sidebar.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        sidebar.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        sidebar.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        // Filled rounded search field with magnifier icon, unfocused on open (B2)
        var searchGrid = new Grid { ColumnSpacing = 6, Padding = new Thickness(8, 0, 6, 0) };
        searchGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        searchGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        searchGrid.Children.Add(new FontIcon
        {
            Glyph = "\uE721",
            FontSize = 12,
            Foreground = new SolidColorBrush(WindowChrome.TextSecondary),
            VerticalAlignment = VerticalAlignment.Center
        });
        var searchBox = new TextBox
        {
            PlaceholderText = Loc.T("Settings_SearchPlaceholder"),
            Text = _query,
            FontSize = 13,
            BorderThickness = new Thickness(0),
            Background = new SolidColorBrush(Colors.Transparent),
            Padding = new Thickness(2, 5, 2, 5),
            MinHeight = 28
        };
        searchBox.TextChanged += (_, _) =>
        {
            _query = searchBox.Text;
            var first = SettingsPanes.All.FirstOrDefault(p => p.Matches(_query));
            if (first != null && !SettingsPanes.Get(_selected).Matches(_query))
                _selected = first.Id;
            RebuildNav();
            RenderPane();
        };
        Grid.SetColumn(searchBox, 1);
        searchGrid.Children.Add(searchBox);

        var searchWrap = new Border
        {
            Background = new SolidColorBrush(Color.FromArgb(24, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(18, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(8),
            Margin = new Thickness(2, 0, 2, 10),
            Child = searchGrid
        };
        Grid.SetRow(searchWrap, 0);
        sidebar.Children.Add(searchWrap);

        // App row (clicking opens Service)
        var appRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10 };
        var iconPath = Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.png");
        if (File.Exists(iconPath))
            appRow.Children.Add(new Image { Source = new BitmapImage(new Uri(iconPath)), Width = 36, Height = 36 });
        var appInfo = new StackPanel { Spacing = 1, VerticalAlignment = VerticalAlignment.Center };
        appInfo.Children.Add(new TextBlock
        {
            Text = Loc.T("AppTitle"),
            FontSize = 13,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(WindowChrome.TextPrimary)
        });
        _sidebarStatus = new TextBlock
        {
            Text = FormatSidebarServiceLine(),
            FontSize = 11,
            Foreground = new SolidColorBrush(WindowChrome.TextSecondary),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxWidth = 152
        };
        appInfo.Children.Add(_sidebarStatus);
        appRow.Children.Add(appInfo);

        var appBtn = new Button
        {
            Content = appRow,
            HorizontalAlignment = HorizontalAlignment.Stretch,
            HorizontalContentAlignment = HorizontalAlignment.Left,
            Padding = new Thickness(6, 5, 6, 5),
            Margin = new Thickness(0, 0, 0, 8),
            CornerRadius = new CornerRadius(8),
            BorderThickness = new Thickness(0),
            Background = new SolidColorBrush(Colors.Transparent),
            UseSystemFocusVisuals = false,
            IsTabStop = false
        };
        appBtn.Click += (_, _) => SelectPane(SettingsPaneId.Service);
        Grid.SetRow(appBtn, 1);
        sidebar.Children.Add(appBtn);

        var navScroll = new ScrollViewer { Content = _navStack };
        Grid.SetRow(navScroll, 2);
        sidebar.Children.Add(navScroll);

        Grid.SetColumn(sidebar, 0);
        root.Children.Add(sidebar);

        _detailScroll = new ScrollViewer { Content = _detailHost, IsTabStop = true, UseSystemFocusVisuals = false };
        Grid.SetColumn(_detailScroll, 1);
        root.Children.Add(_detailScroll);

        WindowChrome.AttachFixedCaption(this, root, leftInset: 230);
        // Move initial focus to the detail scroll container so search and pane TextBoxes stay unfocused on open
        // while keeping IsTabStop=true so clicks, Tab and UIA SetFocus work.
        root.Loaded += (_, _) => _detailScroll.Focus(FocusState.Programmatic);
        Content = root;

        _supervisor.StateChanged += OnServiceStateChanged;
        Closed += (_, _) => _supervisor.StateChanged -= OnServiceStateChanged;

        RebuildNav();
        RenderPane();
    }

    public void SelectPane(SettingsPaneId pane)
    {
        _selected = pane;
        RebuildNav();
        RenderPane();
        _detailScroll.Focus(FocusState.Programmatic);
    }

    private string FormatSidebarServiceLine()
    {
        var ver = !string.IsNullOrEmpty(_supervisor.Health?.Version) ? $" · v{_supervisor.Health.Version}" : "";
        return _supervisor.Mode switch
        {
            ServiceMode.Probing => Loc.T("Sidebar_Probing"),
            ServiceMode.Starting => Loc.T("Sidebar_Starting"),
            ServiceMode.External or ServiceMode.Owned => Loc.T("Sidebar_Running") + ver,
            _ => Loc.T("Sidebar_Stopped")
        };
    }

    private void OnServiceStateChanged()
    {
        DispatcherQueue.TryEnqueue(() =>
        {
            _sidebarStatus.Text = FormatSidebarServiceLine();
            if (_selected == SettingsPaneId.Service) RenderPane();
        });
    }

    private void RebuildNav()
    {
        _navStack.Children.Clear();
        var anyGroup = false;
        foreach (var group in SettingsPanes.Groups)
        {
            var matched = group.Select(SettingsPanes.Get).Where(p => p.Matches(_query)).ToList();
            if (matched.Count == 0) continue;
            if (anyGroup) _navStack.Children.Add(new Border { Height = 10 });
            anyGroup = true;
            foreach (var meta in matched)
            {
                var isSelected = meta.Id == _selected;
                var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
                row.Children.Add(SettingsIcons.CreateTile(meta.Id, 22));
                row.Children.Add(new TextBlock
                {
                    Text = meta.Title,
                    FontSize = 13,
                    VerticalAlignment = VerticalAlignment.Center,
                    Foreground = new SolidColorBrush(WindowChrome.TextPrimary)
                });
                var btn = new Button
                {
                    Content = row,
                    HorizontalAlignment = HorizontalAlignment.Stretch,
                    HorizontalContentAlignment = HorizontalAlignment.Left,
                    Padding = new Thickness(8, 5, 8, 5),
                    CornerRadius = new CornerRadius(8),
                    BorderThickness = new Thickness(0),
                    UseSystemFocusVisuals = false,
                    IsTabStop = false,
                    Background = new SolidColorBrush(isSelected
                        ? Color.FromArgb(32, 255, 255, 255)
                        : Colors.Transparent)
                };
                var id = meta.Id;
                btn.Click += (_, _) => SelectPane(id);
                _navStack.Children.Add(btn);
            }
        }
    }

    private void RenderPane()
    {
        _detailHost.Children.Clear();
        var meta = SettingsPanes.Get(_selected);

        var headerStack = new StackPanel
        {
            Spacing = 8,
            HorizontalAlignment = HorizontalAlignment.Center,
            Padding = new Thickness(8, 10, 8, 10)
        };
        var icon = SettingsIcons.CreateTile(meta.Id, 60);
        icon.HorizontalAlignment = HorizontalAlignment.Center;
        headerStack.Children.Add(icon);
        headerStack.Children.Add(new TextBlock
        {
            Text = meta.Title,
            FontSize = 22,
            FontWeight = Microsoft.UI.Text.FontWeights.Bold,
            HorizontalAlignment = HorizontalAlignment.Center,
            Foreground = new SolidColorBrush(WindowChrome.TextPrimary)
        });
        headerStack.Children.Add(new TextBlock
        {
            Text = meta.Summary,
            FontSize = 13,
            TextAlignment = TextAlignment.Center,
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = 420,
            Foreground = new SolidColorBrush(WindowChrome.TextSecondary)
        });
        _detailHost.Children.Add(WindowChrome.MakeCard(headerStack));

        UIElement body = _selected switch
        {
            SettingsPaneId.Account => BuildAccountPlaceholder(),
            SettingsPaneId.General => GeneralPanes.BuildGeneral(_openSupport, _applyScale),
            SettingsPaneId.Shortcuts => GeneralPanes.BuildShortcuts(),
            SettingsPaneId.Voice => VoicePane.Build(this),
            SettingsPaneId.Model => SystemPanes.BuildModel(_config, _supervisor),
            SettingsPaneId.Agents => SystemPanes.BuildAgents(_supervisor),
            SettingsPaneId.Service => SystemPanes.BuildService(_supervisor),
            SettingsPaneId.Requirements => SystemPanes.BuildRequirements(_openOnboarding),
            _ => GeneralPanes.BuildGeneral(_openSupport, _applyScale)
        };
        _detailHost.Children.Add(body);
    }

    private UIElement BuildAccountPlaceholder()
    {
        var supportBtn = new Button { Content = Loc.T("Menu_ContactSupport") };
        supportBtn.Click += (_, _) => _openSupport();
        var root = new StackPanel { Spacing = 4 };
        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("General_HelpPrompt"), supportBtn)
        ]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Account_OptionalNote")));
        return root;
    }
}
