using Microsoft.UI.Xaml;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win;

public partial class App : Application
{
    private ShellApp? _shell;

    public App()
    {
        InitializeComponent();
        // A tray app: closing its last window (onboarding, Settings, What's New) must not end the process. The
        // default, OnLastWindowClose, ended it when onboarding closed on "Start using", leaving the service behind.
        DispatcherShutdownMode = DispatcherShutdownMode.OnExplicitShutdown;
        CrashLog.Install(this);
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        _shell = new ShellApp();
        _shell.Launch(Environment.GetCommandLineArgs());
    }
}
