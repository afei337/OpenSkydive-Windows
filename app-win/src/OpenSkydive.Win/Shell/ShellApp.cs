using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using OpenSkydive.Win.Onboarding;
using OpenSkydive.Win.Settings;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Coordinates tray icon, single-instance activation, openskydive:// protocol,
/// service supervision, and shell windows (Onboarding, Settings, What's New, Support).
/// </summary>
public sealed class ShellApp : IDisposable
{
    private readonly DispatcherQueue _dispatcher = DispatcherQueue.GetForCurrentThread();
    private SingleInstanceBridge? _instance;
    private TrayIcon? _tray;
    private WhatsNewFeed? _whatsNew;
    private OnboardingWindow? _onboarding;
    private SettingsWindow? _settings;
    private WhatsNewWindow? _whatsNewWindow;
    private SupportWindow? _supportWindow;
    private bool _quitting;
    private readonly UpdateCheck _updates = new();

    private ICommandBarHost? _commandBar;

    public ServiceSupervisor Supervisor { get; } = new();
    public ICommandBarHost CommandBar
    {
        get
        {
            if (_commandBar == null)
            {
                _commandBar = new OpenSkydive.CommandBar.CommandBarHost(
                    Supervisor.BaseUri.ToString().TrimEnd('/'),
                    onOpenSettings: () => _dispatcher.TryEnqueue(() => ShowSettings(SettingsPanes.TakeRequest() ?? SettingsPaneId.General)));
                _commandBar.ApplyScale(AppPrefs.Shared.HudScale);
            }
            return _commandBar;
        }
        set => _commandBar = value;
    }

    public void Launch(string[] args)
    {
        Loc.Initialize(ReadOption(args, "--lang"));

        var allowMultiple = args.Contains("--allow-multiple", StringComparer.OrdinalIgnoreCase);
        if (!allowMultiple)
        {
            _instance = new SingleInstanceBridge();
            if (!_instance.IsPrimary)
            {
                _instance.TryForwardToPrimary(args);
                CrashLog.Note("forwarded to the running instance");
                Application.Current.Exit();
                return;
            }
            _instance.StartListening(forwarded => _dispatcher.TryEnqueue(() => HandleActivation(forwarded)));
        }

        var scripted = args.Any(a => a is "--show" or "--run" or "--voice");
        if (!scripted)
        {
            ProtocolRegistrar.EnsureRegistered();
            StartupRegistrar.Apply(AppPrefs.Shared.StartAtLogin);
        }

        _whatsNew = WhatsNewFeed.Load();
        InstallTray();

        Supervisor.StateChanged += () => _dispatcher.TryEnqueue(() => _tray?.UpdateTooltip(Supervisor.Summary));
        Supervisor.Start();
        MarsVoice.Start(_dispatcher);
        _updates.Start(ReadOption(args, "--update-result"));

        // Create the command bar now: it owns the global shortcuts, which must work before the bar is first
        // opened, and onboarding page 3 shows the key it registered.
        _ = CommandBar;
        HandleActivation(args, isStartup: true);
    }

    private void InstallTray()
    {
        _tray = new TrayIcon
        {
            StatusTextProvider = () => Supervisor.Summary,
            HasWhatsNewProvider = () => _whatsNew != null,
            UpdateTitleProvider = () => _updates.MenuTitle
        };
        _tray.ToggleCommandBarRequested += () => _dispatcher.TryEnqueue(() => CommandBar.Toggle());
        _tray.StopRunRequested += () => _dispatcher.TryEnqueue(() => CommandBar.StopRun());
        _tray.RequirementsRequested += () => _dispatcher.TryEnqueue(() => ShowOnboarding(page: 1));
        _tray.WhatsNewRequested += () => _dispatcher.TryEnqueue(ShowWhatsNew);
        _tray.SettingsRequested += () => _dispatcher.TryEnqueue(() => ShowSettings());
        _tray.SupportRequested += () => _dispatcher.TryEnqueue(ShowSupport);
        _tray.UpdatesRequested += () => _dispatcher.TryEnqueue(() => _ = _updates.MenuActionAsync());
        _tray.QuitRequested += () => _dispatcher.TryEnqueue(Quit);
    }

    private void HandleActivation(string[] args, bool isStartup = false)
    {
        if (ProtocolRegistrar.FindProtocolUri(args) is { } uri)
        {
            HandleProtocol(uri);
            return;
        }

        var surface = ReadOption(args, "--show");
        if (!string.IsNullOrEmpty(surface))
        {
            ShowSurface(surface, args);
            return;
        }

        if (!isStartup)
        {
            ShowSettings();
            return;
        }

        if (!AppPrefs.Shared.OnboardingDone)
            ShowOnboarding(page: 0);
        else if (_whatsNew?.HasUnseen == true)
            ShowWhatsNew();
    }

    public void HandleProtocol(Uri uri)
    {
        var route = (!string.IsNullOrEmpty(uri.Host) ? uri.Host : uri.AbsolutePath.Trim('/')).ToLowerInvariant();
        if (SettingsLink.TryHandle(route, uri, Supervisor)) return;
        switch (route)
        {
            case "settings":
                ShowSettings();
                break;
            case "permissions":
            case "requirements":
                ShowOnboarding(page: 1);
                break;
            case "onboarding":
                ShowOnboarding(page: 0);
                break;
            case "whats-new":
                ShowWhatsNew();
                break;
            case "support":
                ShowSupport();
                break;
            case "bar":
            case "hud":
                if (!CommandBar.IsVisible) CommandBar.Show(takeFocus: false);
                break;
            case "scale":
                if (ProtocolRegistrar.ParseScaleTarget(uri, AppPrefs.Shared.HudScale) is { } target)
                {
                    AppPrefs.Shared.HudScale = target;
                    AppPrefs.Shared.Save();
                    CommandBar.ApplyScale(target);
                }
                break;
        }
    }

    private void ShowSurface(string surface, string[] args)
    {
        switch (surface.ToLowerInvariant())
        {
            case "onboarding":
                var page = int.TryParse(ReadOption(args, "--onboarding-page"), out var p) ? p : 0;
                ShowOnboarding(page);
                break;
            case "settings":
                var tab = SettingsPanes.Parse(ReadOption(args, "--settings-tab"));
                var query = ReadOption(args, "--settings-search") ?? "";
                ShowSettings(tab, query);
                break;
            case "whatsnew":
            case "whats-new":
                ShowWhatsNew();
                break;
            case "support":
                ShowSupport();
                break;
            case "hud":
                CommandBar.Show(takeFocus: false);
                break;
            default:
                CommandBar.ShowPreview(surface);
                break;
        }
    }

    public void ShowOnboarding(int page = 0)
    {
        if (_onboarding != null)
        {
            _onboarding.GoToPage(page);
            _onboarding.Activate();
            return;
        }
        _onboarding = new OnboardingWindow(page, () =>
        {
            if (!AppPrefs.Shared.OnboardingDone) _whatsNew?.MarkSeen();
            AppPrefs.Shared.OnboardingDone = true;
            AppPrefs.Shared.Save();
            _onboarding?.Close();
            CommandBar.Show(takeFocus: true);
        });
        _onboarding.Closed += (_, _) => _onboarding = null;
        _onboarding.Activate();
    }

    public void ShowSettings(SettingsPaneId pane = SettingsPaneId.General, string query = "")
    {
        if (_settings != null)
        {
            _settings.SelectPane(pane);
            _settings.Activate();
            return;
        }
        _settings = new SettingsWindow(
            Supervisor,
            openOnboarding: () => ShowOnboarding(page: 1),
            openSupport: ShowSupport,
            applyScale: scale => CommandBar.ApplyScale(scale),
            initialPane: pane,
            initialQuery: query);
        _settings.Closed += (_, _) => _settings = null;
        _settings.Activate();
    }

    public void ShowWhatsNew()
    {
        if (_whatsNew == null) return;
        _whatsNew.MarkSeen();
        if (_whatsNewWindow != null)
        {
            _whatsNewWindow.Activate();
            return;
        }
        _whatsNewWindow = new WhatsNewWindow(_whatsNew);
        _whatsNewWindow.Closed += (_, _) => _whatsNewWindow = null;
        _whatsNewWindow.Activate();
    }

    public void ShowSupport()
    {
        if (_supportWindow != null)
        {
            _supportWindow.Activate();
            return;
        }
        _supportWindow = new SupportWindow(Supervisor.Port);
        _supportWindow.Closed += (_, _) => _supportWindow = null;
        _supportWindow.Activate();
    }

    public void Quit()
    {
        if (_quitting) return;
        _quitting = true;
        CrashLog.Note("quit requested");
        Dispose();
        Application.Current.Exit();
    }

    public void Dispose()
    {
        if (_commandBar is IDisposable disp) disp.Dispose();
        _commandBar = null;
        _tray?.Dispose();
        _tray = null;
        _instance?.Dispose();
        _instance = null;
        Supervisor.Dispose();
        _updates.Dispose();
    }

    private static string? ReadOption(string[] args, string name)
    {
        for (var i = 0; i < args.Length - 1; i++)
            if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase))
                return args[i + 1];
        return null;
    }
}
