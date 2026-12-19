using System.Globalization;
using Windows.Globalization;
using Windows.Media.SpeechRecognition;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Windows speech recognition via <see cref="SpeechRecognizer"/> dictation when Windows has a dictation pack for the
/// language and "Online speech recognition" is on; otherwise <see cref="VoiceInput"/> falls back to <see cref="SapiSpeechAsr"/>.
/// </summary>
public sealed class WindowsSpeechAsr : IDisposable
{
    /// <summary>The speech privacy policy was not accepted: "Online speech recognition" is off.</summary>
    const int PrivacyStatementDeclined = unchecked((int)0x80045509);

    SpeechRecognizer? recognizer;
    bool stopped;

    /// <summary>The last start failed only because "Online speech recognition" is off.</summary>
    public bool PrivacyDeclined { get; private set; }

    public static bool IsLanguageSupported(string bcp47) => Match(bcp47) is not null;

    /// <summary>
    /// The installed dictation language that serves <paramref name="bcp47"/>, or null. Windows names its speech packs
    /// with a script ("zh-Hans-CN") while the display language and input method say "zh-CN", so tags are compared as
    /// cultures: the same name first, then the same neutral culture and region, then the same neutral culture
    /// ("zh-Hans" never matches "zh-Hant").
    /// </summary>
    public static string? Match(string bcp47)
    {
        string? best = null;
        var bestScore = 0;
        try
        {
            foreach (var lang in SpeechRecognizer.SupportedTopicLanguages)
            {
                var score = Score(bcp47, lang.LanguageTag);
                if (score > bestScore) { best = lang.LanguageTag; bestScore = score; }
            }
        }
        catch { }
        return best;
    }

    /// <summary>How well an installed language <paramref name="have"/> serves <paramref name="want"/>: 0 not at all, 4 the same tag.</summary>
    public static int Score(string want, string have)
    {
        if (string.Equals(want, have, StringComparison.OrdinalIgnoreCase)) return 4;
        if (Parts(want) is not { } w || Parts(have) is not { } h || w.Neutral != h.Neutral) return 0;
        return w.Name == h.Name ? 3 : w.Region == h.Region ? 2 : 1;
    }

    /// <summary>A tag's culture name, its first neutral ancestor ("zh-Hans", "en") and its region, or null if unknown.</summary>
    static (string Name, string Neutral, string Region)? Parts(string tag)
    {
        try
        {
            var culture = CultureInfo.GetCultureInfo(tag);
            var neutral = culture;
            while (!neutral.IsNeutralCulture && !Equals(neutral.Parent, CultureInfo.InvariantCulture)) neutral = neutral.Parent;
            if (neutral.Name.Length == 0) return null;
            var region = "";
            if (!culture.IsNeutralCulture) try { region = new RegionInfo(culture.Name).TwoLetterISORegionName; } catch { }
            return (culture.Name.ToLowerInvariant(), neutral.Name.ToLowerInvariant(), region);
        }
        catch { return null; }
    }

    public async Task<string?> StartAsync(string bcp47, Action<string> onPartial, Action<string> onUtterance, Action onFinished, Action<string> onError)
    {
        PrivacyDeclined = false;
        try
        {
            var lang = new Language(Match(bcp47) ?? bcp47);
            recognizer = new SpeechRecognizer(lang);
            recognizer.Constraints.Add(new SpeechRecognitionTopicConstraint(SpeechRecognitionScenario.Dictation, "dictation"));
            var compile = await recognizer.CompileConstraintsAsync();
            if (compile.Status != SpeechRecognitionResultStatus.Success)
                return $"Windows speech constraint compile failed: {compile.Status}";

            recognizer.HypothesisGenerated += (_, args) =>
            {
                if (!stopped && !string.IsNullOrWhiteSpace(args.Hypothesis.Text))
                    onPartial(args.Hypothesis.Text);
            };
            recognizer.ContinuousRecognitionSession.ResultGenerated += (_, args) =>
            {
                if (!stopped && !string.IsNullOrWhiteSpace(args.Result.Text))
                    onUtterance(args.Result.Text);
            };
            recognizer.ContinuousRecognitionSession.Completed += (_, args) =>
            {
                if (stopped) return;
                if (args.Status is SpeechRecognitionResultStatus.Success or SpeechRecognitionResultStatus.TimeoutExceeded)
                    onFinished();
                else
                    onError($"Windows speech ended: {args.Status}");
            };
            await recognizer.ContinuousRecognitionSession.StartAsync(SpeechContinuousRecognitionMode.Default);
            return null;
        }
        catch (Exception ex)
        {
            PrivacyDeclined = ex.HResult == PrivacyStatementDeclined;
            return $"Windows speech unavailable: {ex.Message} (0x{ex.HResult:X8})";
        }
    }

    public async Task FinishAsync()
    {
        if (recognizer is null || stopped) return;
        try { await recognizer.ContinuousRecognitionSession.StopAsync(); } catch { }
    }

    public void Cancel()
    {
        stopped = true;
        if (recognizer is null) return;
        try { _ = recognizer.ContinuousRecognitionSession.CancelAsync(); } catch { }
        recognizer.Dispose();
        recognizer = null;
    }

    public void Dispose() => Cancel();
}
