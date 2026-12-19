using System.Diagnostics;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Update check, ported from the macOS app (UpdateCheck.swift): the newest published release of the public
/// repository (GitHub's releases/latest, which skips drafts and pre-releases), read 10 s after launch, every 24 h
/// and from the tray's "Check for Updates…". A newer version turns that item into "Update Available (vX)…", which
/// opens the release page with the installer. Nothing is downloaded or installed without the user.
/// OPENSKYDIVE_UPDATE_FEED overrides the feed URL (http(s) or a file:// JSON) and --update-result &lt;path&gt;
/// writes one check's outcome as JSON, for scripted checks.
/// </summary>
public sealed class UpdateCheck : IDisposable
{
    private const string DefaultFeed = "https://api.github.com/repos/Mars-CRM-Agent/OpenSkydive/releases/latest";
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(20) };
    private Timer? _timer;

    /// <summary>The newer release found by the last check, if any.</summary>
    public (string Version, Uri Page)? Available { get; private set; }

    public UpdateCheck()
    {
        // GitHub's API refuses requests without a User-Agent.
        _http.DefaultRequestHeaders.UserAgent.ParseAdd($"OpenSkydive-Windows/{Current}");
        _http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
    }

    public static string Current
    {
        get
        {
            var asm = Assembly.GetEntryAssembly() ?? typeof(UpdateCheck).Assembly;
            var info = asm.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
            if (!string.IsNullOrEmpty(info)) return info.Split('+')[0];
            return asm.GetName().Version?.ToString(3) ?? "0";
        }
    }

    private static Uri Feed
    {
        get
        {
            var custom = Environment.GetEnvironmentVariable("OPENSKYDIVE_UPDATE_FEED");
            return !string.IsNullOrWhiteSpace(custom) && Uri.TryCreate(custom, UriKind.Absolute, out var u) ? u : new Uri(DefaultFeed);
        }
    }

    /// <summary>resultPath (launch option --update-result): check at once and write the outcome there.</summary>
    public void Start(string? resultPath = null)
    {
        if (resultPath != null)
        {
            _ = Task.Run(async () =>
            {
                var answered = await CheckAsync();
                var out_ = new JsonObject
                {
                    ["answered"] = answered,
                    ["available"] = Available?.Version,
                    ["current"] = Current,
                    ["menu"] = MenuTitle,
                    ["page"] = Available?.Page.ToString(),
                };
                try { File.WriteAllText(resultPath, out_.ToJsonString()); } catch { }
            });
            return;
        }
        _timer = new Timer(_ => _ = CheckAsync(), null, TimeSpan.FromSeconds(10), TimeSpan.FromHours(24));
    }

    /// <summary>Reads the feed; true when it answered. A failure keeps the last result.</summary>
    public async Task<bool> CheckAsync()
    {
        try
        {
            var feed = Feed;
            var json = feed.IsFile ? await File.ReadAllTextAsync(feed.LocalPath) : await _http.GetStringAsync(feed);
            using var doc = JsonDocument.Parse(json);
            var tag = doc.RootElement.GetProperty("tag_name").GetString() ?? "";
            var url = doc.RootElement.GetProperty("html_url").GetString() ?? "";
            if (!Uri.TryCreate(url, UriKind.Absolute, out var page)) return false;
            var version = tag.StartsWith('v') ? tag[1..] : tag;
            Available = IsNewer(version, Current) ? (version, page) : null;
            return true;
        }
        catch
        {
            return false;
        }
    }

    /// <summary>Numeric comparison of dotted versions ("0.1.10" &gt; "0.1.9"); missing parts count as 0.</summary>
    public static bool IsNewer(string candidate, string current)
    {
        static int[] Parts(string s) => s.Split('.').Select(p =>
            int.TryParse(new string(p.TakeWhile(char.IsDigit).ToArray()), out var n) ? n : 0).ToArray();
        var a = Parts(candidate);
        var b = Parts(current);
        for (var i = 0; i < Math.Max(a.Length, b.Length); i++)
        {
            var x = i < a.Length ? a[i] : 0;
            var y = i < b.Length ? b[i] : 0;
            if (x != y) return x > y;
        }
        return false;
    }

    /// <summary>The tray item's title: the update when one is known, else the manual check.</summary>
    public string MenuTitle => Available is { } a ? Loc.Format("Menu_UpdateAvailable", a.Version) : Loc.T("Menu_CheckForUpdates");

    /// <summary>The tray action: open a known update's page, else check now and say the result.</summary>
    public async Task MenuActionAsync()
    {
        if (Available is { } known) { Open(known.Page); return; }
        var answered = await CheckAsync();
        if (Available is { } found) { Open(found.Page); return; }
        var title = answered ? Loc.T("Update_UpToDate") : Loc.T("Update_Failed");
        var body = answered ? Loc.Format("Update_UpToDateDetail", Current) : Loc.T("Update_FailedDetail");
        _ = Task.Run(() => MessageBox(0, body, title, MbOk | MbIconInformation | MbSetForeground));
    }

    private static void Open(Uri page)
    {
        try { Process.Start(new ProcessStartInfo(page.ToString()) { UseShellExecute = true }); } catch { }
    }

    public void Dispose()
    {
        _timer?.Dispose();
        _http.Dispose();
    }

    private const uint MbOk = 0x0, MbIconInformation = 0x40, MbSetForeground = 0x10000;
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int MessageBox(nint hwnd, string text, string caption, uint type);
}
