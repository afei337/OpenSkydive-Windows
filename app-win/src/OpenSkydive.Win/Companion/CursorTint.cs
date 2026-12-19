using Windows.UI;

namespace OpenSkydive.Companion;

/// <summary>
/// Agent cursor family theme colours matching macOS <c>CursorTint.swift</c>: Claude coral red,
/// DeepSeek blue, GPT/Codex purple, WorkBuddy green, Grok rainbow gradient, with collision fallbacks.
/// </summary>
public sealed record CursorTint(string Id, Color Color, Color[]? Gradient = null)
{
    static Color Rgb(double r, double g, double b) =>
        Color.FromArgb(255, (byte)Math.Round(r * 255), (byte)Math.Round(g * 255), (byte)Math.Round(b * 255));

    public static readonly CursorTint Claude = new("claude", Rgb(0.88, 0.42, 0.28));
    public static readonly CursorTint DeepSeek = new("deepseek", Rgb(0.30, 0.42, 0.98));
    public static readonly CursorTint Gpt = new("gpt", Rgb(0.56, 0.32, 0.86));
    public static readonly CursorTint WorkBuddy = new("workbuddy", Rgb(0.13, 0.64, 0.36));
    public static readonly CursorTint Rainbow = new("rainbow", Rgb(0.70, 0.36, 0.84),
    [
        Rgb(0.93, 0.27, 0.33),
        Rgb(0.95, 0.55, 0.12),
        Rgb(0.22, 0.70, 0.36),
        Rgb(0.20, 0.52, 0.95),
        Rgb(0.62, 0.34, 0.90),
    ]);

    public static readonly CursorTint[] Fallbacks =
    [
        new("teal", Rgb(0.06, 0.60, 0.62)),
        new("pink", Rgb(0.86, 0.30, 0.56)),
        new("amber", Rgb(0.86, 0.58, 0.10)),
        new("sky", Rgb(0.07, 0.58, 0.84)),
        new("bronze", Rgb(0.62, 0.45, 0.30)),
        new("slate", Rgb(0.42, 0.48, 0.58)),
    ];

    public static CursorTint? ThemeFor(string agent)
    {
        var name = agent.Trim().ToLowerInvariant();
        if (name.Contains("claude", StringComparison.Ordinal)) return Claude;
        if (name.Contains("deepseek", StringComparison.Ordinal)) return DeepSeek;
        if (name.Contains("gpt", StringComparison.Ordinal) || name.Contains("codex", StringComparison.Ordinal) || name.Contains("openai", StringComparison.Ordinal)) return Gpt;
        if (name.Contains("workbuddy", StringComparison.Ordinal) || name.Contains("work buddy", StringComparison.Ordinal)) return WorkBuddy;
        if (name.Contains("grok", StringComparison.Ordinal)) return Rainbow;
        return null;
    }

    public static CursorTint PreferredFor(string agent)
    {
        if (ThemeFor(agent) is { } theme) return theme;
        var hash = 0;
        foreach (var ch in agent) hash = unchecked(hash * 31 + ch);
        return Fallbacks[Math.Abs(hash) % Fallbacks.Length];
    }

    public static CursorTint Assign(string agent, IEnumerable<CursorTint> taken)
    {
        var used = new HashSet<string>(taken.Select(t => t.Id), StringComparer.Ordinal);
        var first = PreferredFor(agent);
        if (!used.Contains(first.Id)) return first;
        foreach (var candidate in Fallbacks.Concat([Claude, DeepSeek, Gpt, WorkBuddy]))
            if (!used.Contains(candidate.Id)) return candidate;
        return first;
    }
}
