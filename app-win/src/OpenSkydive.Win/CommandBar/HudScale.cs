namespace OpenSkydive.CommandBar;

/// <summary>
/// Command bar scale factor (70–160 %, stepped by 10 %) changed via Ctrl - / = / 0 or <c>openskydive://scale</c>.
/// </summary>
public static class HudScale
{
    public const double Min = 0.7;
    public const double Max = 1.6;
    public const double Step = 0.1;

    public static double Clamp(double value) =>
        Math.Clamp(Math.Round(value * 100.0) / 100.0, Min, Max);

    public static double Stepped(double current, int steps) =>
        steps == 0 ? 1.0 : Clamp(current + steps * Step);

    public static double? TargetOf(Uri uri, double current)
    {
        var query = uri.Query.TrimStart('?');
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var part in query.Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var idx = part.IndexOf('=');
            if (idx > 0) map[Uri.UnescapeDataString(part[..idx])] = Uri.UnescapeDataString(part[(idx + 1)..]);
        }
        if (map.TryGetValue("percent", out var pStr) && double.TryParse(pStr, out var pct))
            return Clamp(pct / 100.0);
        var steps = map.TryGetValue("steps", out var sStr) && int.TryParse(sStr, out var n) ? Math.Max(1, n) : 1;
        return map.TryGetValue("change", out var change) ? change.ToLowerInvariant() switch
        {
            "smaller" => Stepped(current, -steps),
            "larger" => Stepped(current, steps),
            "reset" => 1.0,
            _ => null,
        } : null;
    }
}
