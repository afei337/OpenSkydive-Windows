namespace OpenSkydive.Win.Shell;

/// <summary>
/// The service's links that change the app itself (src/agent/appsettings.js, src/restart.js), as the
/// macOS app's SettingsLink.swift handles them:
///   openskydive://set?language=system|en|zh-Hans|zh-Hant&amp;listenOnOpen|voiceRewrite=true|false&amp;speechLanguage=zh-CN|""
///   openskydive://restart?port=18790   restart the service this app hosts on that port (openskydive restart)
/// A new language applies once the app is opened again, as in the Settings window.
/// </summary>
public static class SettingsLink
{
    /// <summary>Handles set and restart; false for any other route.</summary>
    public static bool TryHandle(string route, Uri uri, ServiceSupervisor supervisor)
    {
        switch (route)
        {
            case "set":
                Apply(uri, AppPrefs.Shared);
                return true;
            case "restart":
                Restart(uri, supervisor);
                return true;
            default:
                return false;
        }
    }

    public static bool Apply(Uri uri, AppPrefs prefs)
    {
        var changed = false;
        foreach (var (key, value) in Query(uri.Query))
        {
            bool? flag = value == "true" ? true : value == "false" ? false : null;
            switch (key)
            {
                case "language":
                    var lang = value switch { "system" => "", "en" => "en-US", "zh-Hans" => "zh-Hans", "zh-Hant" => "zh-Hant", _ => null };
                    if (lang == null) return Reject(uri);
                    prefs.Language = lang;
                    break;
                case "listenOnOpen" when flag is bool on: prefs.ListenOnOpen = on; break;
                case "voiceRewrite" when flag is bool on: prefs.VoiceRewrite = on; break;
                case "speechLanguage": prefs.SpeechLanguage = value; break;
                default: return Reject(uri);
            }
            changed = true;
        }
        if (!changed) return Reject(uri);
        prefs.Save();
        return true;
    }

    private static void Restart(Uri uri, ServiceSupervisor supervisor)
    {
        var q = Query(uri.Query).ToDictionary(p => p.Key, p => p.Value);
        if (q.TryGetValue("port", out var p) && int.TryParse(p, out var port) && port != supervisor.Port) return;
        if (!supervisor.OwnsService)
        {
            Log($"restart: the service on {supervisor.Port} was not started by this app; nothing restarted");
            return;
        }
        // Kill and wait off the UI thread; the supervisor starts the service again at once.
        _ = Task.Run(supervisor.RestartOwnedService);
    }

    private static IEnumerable<KeyValuePair<string, string>> Query(string query)
    {
        foreach (var part in query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var i = part.IndexOf('=');
            if (i <= 0) continue;
            yield return new(Uri.UnescapeDataString(part[..i]), Uri.UnescapeDataString(part[(i + 1)..].Replace('+', ' ')));
        }
    }

    private static bool Reject(Uri uri)
    {
        Log($"unusable link {uri}");
        return false;
    }

    private static void Log(string line)
    {
        try
        {
            Directory.CreateDirectory(AppPrefs.StateDir);
            File.AppendAllText(Path.Combine(AppPrefs.StateDir, "service-host.log"), $"OpenSkydive: {line}{Environment.NewLine}");
        }
        catch { }
    }
}
