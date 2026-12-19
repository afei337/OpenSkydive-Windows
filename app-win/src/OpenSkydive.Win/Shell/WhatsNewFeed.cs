using System.Text.Json;
using System.Text.Json.Serialization;

namespace OpenSkydive.Win.Shell;

public sealed class WhatsNewItem
{
    [JsonPropertyName("slug")] public string Slug { get; set; } = "";
    [JsonPropertyName("tag")] public string Tag { get; set; } = "new";
    [JsonPropertyName("heading")] public Dictionary<string, string> Heading { get; set; } = [];
    [JsonPropertyName("lead")] public Dictionary<string, string> Lead { get; set; } = [];
    [JsonPropertyName("body")] public Dictionary<string, string> Body { get; set; } = [];

    public string Pick(Dictionary<string, string> map)
    {
        var key = Loc.CurrentLanguage switch
        {
            "zh-Hans" => "zh-Hans",
            "zh-Hant" => "zh-Hant",
            _ => "en"
        };
        if (map.TryGetValue(key, out var v) && !string.IsNullOrWhiteSpace(v)) return v;
        if (map.TryGetValue("en", out var en) && !string.IsNullOrWhiteSpace(en)) return en;
        return map.Values.FirstOrDefault() ?? "";
    }
}

public sealed class WhatsNewRelease
{
    [JsonPropertyName("version")] public string Version { get; set; } = "";
    [JsonPropertyName("date")] public string Date { get; set; } = "";
    [JsonPropertyName("items")] public List<WhatsNewItem> Items { get; set; } = [];
}

public sealed class WhatsNewFeed
{
    [JsonPropertyName("releases")] public List<WhatsNewRelease> Releases { get; set; } = [];
    [JsonIgnore] public string SourceDir { get; set; } = "";

    public string LatestVersion => Releases.FirstOrDefault()?.Version ?? "";

    public bool HasUnseen => !string.IsNullOrEmpty(LatestVersion)
        && AppPrefs.Shared.LastSeenWhatsNewVersion != LatestVersion;

    public void MarkSeen()
    {
        if (string.IsNullOrEmpty(LatestVersion)) return;
        AppPrefs.Shared.LastSeenWhatsNewVersion = LatestVersion;
        AppPrefs.Shared.Save();
    }

    public static WhatsNewFeed? Load()
    {
        var path = FindFeedFile();
        if (path == null) return null;
        try
        {
            var feed = JsonSerializer.Deserialize<WhatsNewFeed>(File.ReadAllText(path));
            if (feed == null || feed.Releases.Count == 0) return null;
            feed.SourceDir = Path.GetDirectoryName(path) ?? "";
            return feed;
        }
        catch { return null; }
    }

    private static string? FindFeedFile()
    {
        var candidates = new List<string>();
        var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_WHATS_NEW");
        if (!string.IsNullOrWhiteSpace(env)) candidates.Add(Path.Combine(env, "whats-new.json"));
        candidates.Add(Path.Combine(AppContext.BaseDirectory, "WhatsNew", "whats-new.json"));

        var dir = AppContext.BaseDirectory;
        for (var i = 0; i < 6 && !string.IsNullOrEmpty(dir); i++)
        {
            candidates.Add(Path.Combine(dir, "app", "WhatsNew", "whats-new.json"));
            dir = Path.GetDirectoryName(dir);
        }
        return candidates.FirstOrDefault(File.Exists);
    }
}
