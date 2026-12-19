using System.Globalization;
using Windows.Media.SpeechRecognition;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Windows speech recognition languages, as the macOS SpeechLanguage.swift: "" means automatic (follow the input
/// method's language, then the display language); otherwise a BCP-47 tag Windows has a speech pack for.
/// </summary>
public static class SpeechLanguages
{
    public const string Automatic = "";

    /// <summary>
    /// The language a take listens in: the pick, else the input method's language, the display language, the language
    /// Windows speech is set to, then any installed dictation language; returned as Windows names its pack ("zh-Hans-CN").
    /// With no dictation pack at all, the first of those an offline desktop recognizer serves, else "en-US".
    /// </summary>
    public static string Resolve(string picked)
    {
        if (!string.IsNullOrWhiteSpace(picked)) return picked.Trim();
        var candidates = Candidates().Where(t => t.Length > 0).ToList();
        foreach (var candidate in candidates)
            if (WindowsSpeechAsr.Match(candidate) is { } tag) return tag;
        return Choices().FirstOrDefault()
            ?? candidates.FirstOrDefault(t => SapiSpeechAsr.Find(t) is not null)
            ?? "en-US";
    }

    static IEnumerable<string> Candidates()
    {
        string? tag = null;
        try { tag = Windows.Globalization.Language.CurrentInputMethodLanguageTag; } catch { }
        if (!string.IsNullOrEmpty(tag)) yield return tag;
        yield return CultureInfo.InstalledUICulture.Name;
        yield return CultureInfo.CurrentUICulture.Name;
        tag = null;
        try { tag = SpeechRecognizer.SystemSpeechLanguage?.LanguageTag; } catch { }
        if (!string.IsNullOrEmpty(tag)) yield return tag;
    }

    /// <summary>The languages Windows can dictate in on this PC.</summary>
    public static IReadOnlyList<string> Choices()
    {
        try { return [.. SpeechRecognizer.SupportedTopicLanguages.Select(l => l.LanguageTag).Distinct()]; }
        catch { return []; }
    }

    /// <summary>"Chinese (China)" in the app's language.</summary>
    public static string Name(string tag)
    {
        try
        {
            var ui = OpenSkydive.Win.Shell.Loc.CurrentLanguage;
            var prev = CultureInfo.CurrentUICulture;
            CultureInfo.CurrentUICulture = CultureInfo.GetCultureInfo(ui);
            try { return CultureInfo.GetCultureInfo(tag).DisplayName; }
            finally { CultureInfo.CurrentUICulture = prev; }
        }
        catch { return tag; }
    }
}
