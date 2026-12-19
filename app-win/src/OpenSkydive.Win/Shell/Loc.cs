using System.Globalization;
using System.Xml.Linq;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Loads localized strings from bundled Strings/&lt;lang&gt;/Resources.resw tables
/// (en-US, zh-Hans, zh-Hant), with explicit language override support.
/// </summary>
public static class Loc
{
    private static readonly object Gate = new();
    private static Dictionary<string, string> _active = new();
    private static Dictionary<string, string> _fallback = new();
    private static string _currentLang = "en-US";

    public static string CurrentLanguage
    {
        get { lock (Gate) return _currentLang; }
    }

    public static void Initialize(string? overrideLang = null)
    {
        var chosen = ResolveLanguage(overrideLang);
        lock (Gate)
        {
            _fallback = LoadTable("en-US");
            _active = chosen == "en-US" ? _fallback : LoadTable(chosen);
            _currentLang = chosen;
        }
    }

    public static string T(string key)
    {
        lock (Gate)
        {
            if (_active.Count == 0 && _fallback.Count == 0)
            {
                _fallback = LoadTable("en-US");
                _active = _fallback;
            }
            if (_active.TryGetValue(key, out var value)) return value;
            if (_fallback.TryGetValue(key, out var fb)) return fb;
            return key;
        }
    }

    /// <summary>
    /// A word the service sends at run time (run state, step action, model kind), stored under <c>Word_&lt;word&gt;</c>
    /// (spaces removed) as in the macOS Runtime.strings; an unknown word is shown as sent.
    /// </summary>
    public static string Word(string word)
    {
        if (string.IsNullOrEmpty(word)) return word;
        var key = "Word_" + word.Replace(" ", "");
        var value = T(key);
        return value == key ? word : value;
    }

    /// <summary>A sentence the service sends in English (a voice model's name, detail or badge), stored under its English text
    /// under "Rt_" and its letters and digits (the macOS Runtime.strings keys by the text itself); an unknown one is shown as sent.</summary>
    public static string Runtime(string english)
    {
        if (string.IsNullOrEmpty(english)) return english;
        var key = "Rt_" + new string([.. english.Where(char.IsAsciiLetterOrDigit)]);
        if (key.Length > 123) key = key[..123];
        var value = T(key);
        return value == key ? english : value;
    }

    public static string Format(string key, params object[] args)
    {
        var template = T(key);
        try { return string.Format(CultureInfo.CurrentCulture, template, args); }
        catch { return template; }
    }

    public static string ResolveLanguage(string? preferred)
    {
        var raw = !string.IsNullOrWhiteSpace(preferred)
            ? preferred.Trim()
            : !string.IsNullOrWhiteSpace(AppPrefs.Shared.Language)
                ? AppPrefs.Shared.Language.Trim()
                : CultureInfo.CurrentUICulture.Name;

        if (raw.StartsWith("zh-Hant", StringComparison.OrdinalIgnoreCase)
            || raw.StartsWith("zh-TW", StringComparison.OrdinalIgnoreCase)
            || raw.StartsWith("zh-HK", StringComparison.OrdinalIgnoreCase)
            || raw.StartsWith("zh-MO", StringComparison.OrdinalIgnoreCase))
            return "zh-Hant";

        if (raw.StartsWith("zh", StringComparison.OrdinalIgnoreCase))
            return "zh-Hans";

        return "en-US";
    }

    private static Dictionary<string, string> LoadTable(string lang)
    {
        var map = new Dictionary<string, string>(StringComparer.Ordinal);
        var path = Path.Combine(AppContext.BaseDirectory, "Strings", lang, "Resources.resw");
        if (!File.Exists(path)) return map;
        try
        {
            var doc = XDocument.Load(path);
            foreach (var data in doc.Root?.Elements("data") ?? Enumerable.Empty<XElement>())
            {
                var name = data.Attribute("name")?.Value;
                var val = data.Element("value")?.Value;
                if (!string.IsNullOrEmpty(name) && val != null)
                    map[name] = val;
            }
        }
        catch { }
        return map;
    }
}
