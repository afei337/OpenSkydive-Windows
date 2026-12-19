using Microsoft.Win32;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Registers the per-user openskydive:// URI scheme and parses incoming protocol URLs.
/// </summary>
public static class ProtocolRegistrar
{
    public static void EnsureRegistered()
    {
        var exe = Environment.ProcessPath;
        if (string.IsNullOrWhiteSpace(exe)) return;
        try
        {
            using var root = Registry.CurrentUser.CreateSubKey(@"Software\Classes\openskydive");
            root.SetValue("", "URL:OpenSkydive Protocol");
            root.SetValue("URL Protocol", "");
            using var icon = root.CreateSubKey("DefaultIcon");
            icon.SetValue("", $"\"{exe}\",0");
            using var cmd = root.CreateSubKey(@"shell\open\command");
            cmd.SetValue("", $"\"{exe}\" \"%1\"");
        }
        catch { }
    }

    public static Uri? FindProtocolUri(string[] args)
    {
        foreach (var arg in args)
        {
            if (arg.StartsWith("openskydive://", StringComparison.OrdinalIgnoreCase)
                && Uri.TryCreate(arg, UriKind.Absolute, out var uri))
                return uri;
        }
        return null;
    }

    public static double? ParseScaleTarget(Uri uri, double current)
    {
        var query = ParseQuery(uri.Query);
        if (query.TryGetValue("percent", out var pctText) && double.TryParse(pctText, out var pct))
            return AppPrefs.ClampScale(pct / 100.0);

        if (!query.TryGetValue("change", out var change)) return null;
        var steps = 1;
        if (query.TryGetValue("steps", out var stepsText) && int.TryParse(stepsText, out var parsed) && parsed > 0)
            steps = Math.Min(parsed, 10);

        return change.ToLowerInvariant() switch
        {
            "reset" => 1.0,
            "smaller" => AppPrefs.ClampScale(current - 0.1 * steps),
            "larger" => AppPrefs.ClampScale(current + 0.1 * steps),
            _ => null
        };
    }

    private static Dictionary<string, string> ParseQuery(string query)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var trimmed = query.TrimStart('?');
        if (string.IsNullOrEmpty(trimmed)) return result;
        foreach (var part in trimmed.Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var idx = part.IndexOf('=');
            if (idx <= 0) continue;
            var k = Uri.UnescapeDataString(part[..idx]);
            var v = Uri.UnescapeDataString(part[(idx + 1)..]);
            result[k] = v;
        }
        return result;
    }
}
