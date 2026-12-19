using OpenSkydive.Design;
using OpenSkydive.Design.Glass;
using OpenSkydive.Win.Shell;
using Microsoft.UI.Xaml;
using Windows.Graphics;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Implements <see cref="ICommandBarHost"/> for the WinUI 3 app shell, bridging tray actions,
/// <c>openskydive://</c> routes, scale updates, and debug preview surfaces to <see cref="HudWindow"/>.
/// </summary>
public sealed class CommandBarHost : ICommandBarHost, IDisposable
{
    readonly HudWindow hud;
    Window? galleryWindow;

    public CommandBarHost(string serviceUrl = "http://127.0.0.1:18790", Action? onOpenSettings = null)
    {
        hud = new HudWindow(serviceUrl, onOpenSettings);
    }

    public HudWindow Window => hud;
    public bool IsVisible => hud.IsVisible;
    public void Toggle() => hud.Toggle();
    public void Show(bool takeFocus = true) => hud.Show(takeFocus);
    public void Hide() => hud.Hide();
    public void StopRun() => hud.Model.Stop();
    public void ApplyScale(double scale) => hud.SetScale(scale);

    public void ShowPreview(string surface)
    {
        var key = surface.Trim().ToLowerInvariant();
        if (key is "gallery" or "design-gallery") { ShowGallery(); return; }
        if (key == "companion") { hud.PreviewCompanions(); return; }
        hud.ApplyPreviewState(key);
        hud.Show(takeKey: false);
    }

    public void ShowGallery()
    {
        if (galleryWindow is not null)
        {
            galleryWindow.Activate();
            return;
        }
        galleryWindow = new Window { Title = "OpenSkydive Design Gallery", Content = new DesignGalleryPage() };
        galleryWindow.AppWindow.Resize(new SizeInt32(1100, 680));
        DesignTheme.AttachWindow(galleryWindow);
        galleryWindow.Closed += (_, _) => galleryWindow = null;
        galleryWindow.Activate();
    }

    public void Dispose()
    {
        galleryWindow?.Close();
        galleryWindow = null;
        hud.Dispose();
    }
}
