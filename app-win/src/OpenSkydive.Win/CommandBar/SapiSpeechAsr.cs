using System.Speech.Recognition;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Offline dictation with the desktop speech recognizers Windows installs with a language (SAPI, System.Speech). It is
/// the fallback for <see cref="WindowsSpeechAsr"/>: that one needs "Online speech recognition" turned on in Settings &gt;
/// Privacy &amp; security &gt; Speech and a dictation pack for the language, this one needs neither.
/// </summary>
public sealed class SapiSpeechAsr : IDisposable
{
    SpeechRecognitionEngine? engine;
    bool stopped, finishing, fromFile;

    /// <summary>The installed recognizer that serves <paramref name="bcp47"/> best, or null.</summary>
    public static RecognizerInfo? Find(string bcp47)
    {
        try
        {
            return SpeechRecognitionEngine.InstalledRecognizers()
                .Select(r => (Info: r, Score: WindowsSpeechAsr.Score(bcp47, r.Culture.Name)))
                .Where(x => x.Score > 0)
                .OrderByDescending(x => x.Score)
                .Select(x => x.Info)
                .FirstOrDefault();
        }
        catch { return null; }
    }

    /// <summary>
    /// Starts listening on the default microphone, or on <paramref name="waveFile"/> for a scripted take (its end reads as
    /// silence, as a microphone never ends by itself); returns an error, or null once listening.
    /// </summary>
    public string? Start(string bcp47, string? waveFile, Action<string> onPartial, Action<string> onUtterance, Action onFinished, Action<string> onError)
    {
        try
        {
            if (Find(bcp47) is not { } info) return $"no desktop speech recognizer for {bcp47}";
            engine = new SpeechRecognitionEngine(info);
            engine.LoadGrammar(new DictationGrammar());
            fromFile = !string.IsNullOrEmpty(waveFile);
            if (!fromFile) engine.SetInputToDefaultAudioDevice();
            else engine.SetInputToWaveFile(waveFile);
            engine.SpeechHypothesized += (_, e) =>
            {
                if (!stopped && !string.IsNullOrWhiteSpace(e.Result.Text)) onPartial(e.Result.Text);
            };
            engine.SpeechRecognized += (_, e) =>
            {
                if (!stopped && !string.IsNullOrWhiteSpace(e.Result.Text)) onUtterance(e.Result.Text);
            };
            engine.RecognizeCompleted += (_, e) =>
            {
                if (stopped) return;
                if (e.Error is { } err) onError($"Windows speech ended: {err.Message} (0x{err.HResult:X8})");
                else if (finishing || !fromFile) onFinished();
            };
            engine.RecognizeAsync(RecognizeMode.Multiple);
            return null;
        }
        catch (Exception ex)
        {
            Cancel();
            return $"Windows speech unavailable: {ex.Message} (0x{ex.HResult:X8})";
        }
    }

    /// <summary>Stops after the phrase being heard; <c>onFinished</c> follows.</summary>
    public void Finish()
    {
        if (engine is null || stopped) return;
        finishing = true;
        try { engine.RecognizeAsyncStop(); } catch { }
    }

    public void Cancel()
    {
        stopped = true;
        if (engine is null) return;
        try { engine.RecognizeAsyncCancel(); } catch { }
        engine.Dispose();
        engine = null;
    }

    public void Dispose() => Cancel();
}
