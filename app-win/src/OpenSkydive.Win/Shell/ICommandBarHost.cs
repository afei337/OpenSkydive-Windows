namespace OpenSkydive.Win.Shell;

/// <summary>
/// Contract between the app shell (tray, hotkeys, protocol, onboarding) and the command bar / companion surfaces.
/// </summary>
public interface ICommandBarHost
{
    bool IsVisible { get; }
    void Toggle();
    void Show(bool takeFocus = true);
    void Hide();
    void StopRun();
    void ApplyScale(double scale);
    void ShowPreview(string surface);
}

internal sealed class NoOpCommandBarHost : ICommandBarHost
{
    public bool IsVisible => false;
    public void Toggle() { }
    public void Show(bool takeFocus = true) { }
    public void Hide() { }
    public void StopRun() { }
    public void ApplyScale(double scale) { }
    public void ShowPreview(string surface) { }
}
