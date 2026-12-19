using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using OpenSkydive.CommandBar;
using OpenSkydive.Design;
using OpenSkydive.Design.Glass;
using Windows.Graphics;

namespace OpenSkydive;

public partial class App : Application
{
    Window? galleryWindow;
    HudWindow? hudWindow;

    public App()
    {
        DesignTheme.ApplyStartupTheme(this);
        InitializeComponent();
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        var cli = Environment.GetCommandLineArgs();
        var show = ReadOption(cli, "--show");
        if (cli.Any(a => a.Equals("--design-gallery", StringComparison.OrdinalIgnoreCase))
            || string.Equals(show, "gallery", StringComparison.OrdinalIgnoreCase))
        {
            galleryWindow = new Window { Title = "OpenSkydive Design Gallery", Content = new DesignGalleryPage() };
            galleryWindow.AppWindow.Resize(new SizeInt32(1100, 680));
            if (galleryWindow.AppWindow.Presenter is OverlappedPresenter gp) gp.IsAlwaysOnTop = true;
            DesignTheme.AttachWindow(galleryWindow);
            galleryWindow.Activate();
            return;
        }

        var url = Environment.GetEnvironmentVariable("OPENSKYDIVE_URL") ?? "http://127.0.0.1:18790";
        hudWindow = new HudWindow(url);
        if (double.TryParse(ReadOption(cli, "-hudScale"), out var scale))
            hudWindow.SetScale(scale);

        if (string.Equals(show, "companion", StringComparison.OrdinalIgnoreCase))
        {
            hudWindow.PreviewCompanions();
            return;
        }
        var noActivate = cli.Any(a => a.Equals("--no-activate", StringComparison.OrdinalIgnoreCase)) || !string.IsNullOrEmpty(show);
        if (!string.IsNullOrEmpty(show))
            hudWindow.ApplyPreviewState(show);
        hudWindow.Show(takeKey: !noActivate);

        if (cli.Any(a => a.Equals("--preview-companion", StringComparison.OrdinalIgnoreCase)))
            hudWindow.PreviewCompanions();
    }

    static string? ReadOption(string[] args, string name)
    {
        for (var i = 0; i < args.Length - 1; i++)
            if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase))
                return args[i + 1];
        return null;
    }
}
