using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.Web.WebView2.Core;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Contact Support window: fetches GET /account/support-identity from the local service and
/// boots the Intercom web messenger (signed account when available, else visitor).
/// </summary>
public sealed class SupportWindow : Window
{
    private const string IntercomAppId = "ehh8276t";
    private const string LoaderUrl = "https://openskydive.bot/support";
    private readonly int _port;
    private readonly TextBlock _statusText;
    private readonly TextBlock _modeText;
    private readonly WebView2 _webView;
    private readonly Border _overlay;
    private bool _webViewHooked;
    private string _loaderHtml = string.Empty;

    public SupportWindow(int port)
    {
        _port = port;
        WindowChrome.Configure(this, Loc.T("Support_Title"), 440, 680, resizable: true);

        var root = new Grid
        {
            RequestedTheme = ElementTheme.Dark,
            Background = new SolidColorBrush(WindowChrome.BgWindow)
        };
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var banner = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 10,
            Padding = new Thickness(16, 10, 16, 10),
            Background = new SolidColorBrush(WindowChrome.BgSidebar)
        };
        banner.Children.Add(new TextBlock
        {
            Text = Loc.T("Support_Title"),
            FontSize = 14,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(WindowChrome.TextPrimary)
        });
        _modeText = new TextBlock
        {
            Text = Loc.T("Support_Loading"),
            FontSize = 12,
            Foreground = new SolidColorBrush(WindowChrome.TextSecondary),
            VerticalAlignment = VerticalAlignment.Center
        };
        banner.Children.Add(_modeText);
        Grid.SetRow(banner, 0);
        root.Children.Add(banner);

        var host = new Grid();
        _webView = new WebView2();
        host.Children.Add(_webView);

        var overlayStack = new StackPanel
        {
            Spacing = 12,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Padding = new Thickness(24)
        };
        _statusText = new TextBlock
        {
            Text = Loc.T("Support_Loading"),
            FontSize = 14,
            Foreground = new SolidColorBrush(WindowChrome.TextSecondary),
            TextAlignment = TextAlignment.Center,
            TextWrapping = TextWrapping.Wrap
        };
        overlayStack.Children.Add(_statusText);

        var actions = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center };
        var retryBtn = new Button { Content = Loc.T("Support_Retry") };
        retryBtn.Click += (_, _) => _ = BootAsync();
        var webBtn = new Button { Content = Loc.T("Support_OpenWeb") };
        webBtn.Click += (_, _) => Process.Start(new ProcessStartInfo("https://openskydive.bot/") { UseShellExecute = true });
        actions.Children.Add(retryBtn);
        actions.Children.Add(webBtn);
        overlayStack.Children.Add(actions);

        _overlay = new Border
        {
            Background = new SolidColorBrush(WindowChrome.BgWindow),
            Child = overlayStack
        };
        host.Children.Add(_overlay);
        Grid.SetRow(host, 1);
        root.Children.Add(host);

        Content = root;
        _ = BootAsync();
    }

    private async Task BootAsync()
    {
        _overlay.Visibility = Visibility.Visible;
        _statusText.Text = Loc.T("Support_Loading");
        var identity = await SupportIdentity.FetchAsync(_port);
        _modeText.Text = identity != null ? Loc.T("Support_SignedIn") : Loc.T("Support_Visitor");

        try
        {
            await _webView.EnsureCoreWebView2Async();
            var core = _webView.CoreWebView2;
            _loaderHtml = BuildLoaderHtml(identity);
            if (!_webViewHooked)
            {
                _webViewHooked = true;
                core.AddWebResourceRequestedFilter(LoaderUrl, CoreWebView2WebResourceContext.Document);
                core.WebResourceRequested += (_, e) =>
                {
                    if (e.Request.Uri != LoaderUrl) return;
                    var stream = new MemoryStream(Encoding.UTF8.GetBytes(_loaderHtml)).AsRandomAccessStream();
                    e.Response = core.Environment.CreateWebResourceResponse(
                        stream, 200, "OK", "Content-Type: text/html; charset=utf-8");
                };
                core.NewWindowRequested += (_, e) =>
                {
                    e.Handled = true;
                    if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && (u.Scheme == "https" || u.Scheme == "http" || u.Scheme == "mailto"))
                        Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true });
                };
                core.WebMessageReceived += (_, e) =>
                {
                    var msg = e.TryGetWebMessageAsString();
                    if (msg is "ready" or "ready:timeout") _overlay.Visibility = Visibility.Collapsed;
                    else if (msg == "failed") _statusText.Text = Loc.T("Support_Failed");
                    else if (msg == "hide") Close();
                };
            }
            core.Navigate(LoaderUrl);
        }
        catch
        {
            _statusText.Text = Loc.T("Support_WebViewUnavailable");
        }
    }

    private static string BuildLoaderHtml(SupportIdentity? identity)
    {
        var lang = Loc.CurrentLanguage switch { "zh-Hans" => "zh-CN", "zh-Hant" => "zh-TW", _ => "en" };
        var settings = new Dictionary<string, object>
        {
            ["api_base"] = "https://api-iam.intercom.io",
            ["app_id"] = IntercomAppId,
            ["hide_default_launcher"] = true,
            ["theme_mode"] = "dark",
            ["language_override"] = lang,
            ["action_color"] = "#ff7a2f"
        };
        if (identity != null)
        {
            settings["user_id"] = identity.UserId;
            settings["intercom_user_jwt"] = identity.Token;
        }
        var settingsJson = JsonSerializer.Serialize(settings);
        var labelJson = JsonSerializer.Serialize(Loc.T("Support_Title"));
        return $$"""
<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="dark">
<style>html,body{margin:0;height:100%;background:#141518}</style></head><body><script>
const post=m=>window.chrome?.webview?.postMessage(m);
const label={{labelJson}},brand="MarsdataAI";
const settings={{settingsJson}};
window.intercomSettings=settings;
const stub=function(){stub.c(arguments)};stub.q=[];stub.c=a=>stub.q.push(a);window.Intercom=stub;
Intercom('onShow',()=>setTimeout(()=>post('ready'),400));
Intercom('onHide',()=>post('hide'));
Intercom('boot',settings);Intercom('show');
const s=document.createElement('script');s.async=true;s.src='https://widget.intercom.io/widget/{{IntercomAppId}}';
s.onerror=()=>post('failed');document.head.appendChild(s);
</script></body></html>
""";
    }
}
