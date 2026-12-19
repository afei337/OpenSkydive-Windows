using OpenSkydive.Win.Shell;
using Microsoft.UI.Dispatching;

namespace OpenSkydive.CommandBar;

/// <summary>
/// One voice input session with the engine picked in the command bar's Voice capsule or Settings &gt; Voice
/// (<see cref="AppPrefs.SpeechEngine"/>: "windows", "doubao", "mars" or "local:&lt;id&gt;"), as the macOS HUDModel+Voice.swift:
/// a local model when it is picked and installed, Doubao when it is picked and has an App ID and Access Token, Mars Voice
/// when it is picked and the account includes it (<see cref="MarsVoice"/>), otherwise Windows speech recognition.
/// Doubao, Mars Voice and local models only need the microphone.
/// </summary>
public sealed class VoiceInput : IDisposable
{
    readonly DispatcherQueue dispatcher;
    readonly MicCapture mic = new();
    WindowsSpeechAsr? winAsr;
    SapiSpeechAsr? sapiAsr;
    DoubaoAsr? doubaoAsr;
    LocalAsr? localAsr;
    DispatcherQueueTimer? silenceTimer;
    DispatcherQueueTimer? finalTimer;
    Action<string?, string?>? onEnd;
    string latest = "";
    DateTime lastChange = DateTime.UtcNow;
    DateTime lastActivity = DateTime.UtcNow;
    bool streamingUtterances;
    int generation;

    public string ActiveEngineLabel { get; private set; } = "";

    public VoiceInput(DispatcherQueue dispatcher) => this.dispatcher = dispatcher;

    /// <summary>The engine a take uses now: (kind, local model id or language tag, Doubao credentials).</summary>
    public static (string Kind, string Arg, DoubaoAsr.Credentials? Creds) Resolve(AppPrefs prefs)
    {
        if (LocalVoiceModels.ModelId(prefs.SpeechEngine) is { } id)
        {
            var store = LocalVoiceModels.Shared;
            if (store.List is null || store.Model(id)?.Installed == true) return ("local", id, null);
        }
        if (prefs.SpeechEngine == "doubao" && DoubaoToken.Credentials(prefs.DoubaoAppId) is { } creds)
            return ("doubao", "", creds);
        // Mars Voice while the account includes it; signed out or after the plan, Windows speech below.
        if (prefs.SpeechEngine == MarsVoice.Engine && MarsVoice.Available)
            return (MarsVoice.Engine, SpeechLanguages.Resolve(prefs.SpeechLanguage), null);
        return ("windows", SpeechLanguages.Resolve(prefs.SpeechLanguage), null);
    }

    /// <summary>
    /// The name of the engine picked in the menu when <see cref="Resolve"/> left it for Windows speech (Doubao without an
    /// App ID and Access Token, Mars Voice signed out or past the plan, a local model not installed), else null.
    /// </summary>
    static string? Unready(AppPrefs prefs)
    {
        if (LocalVoiceModels.ModelId(prefs.SpeechEngine) is { } id) return LocalVoiceModels.Shared.Model(id)?.DisplayName ?? id;
        return prefs.SpeechEngine switch
        {
            "doubao" => Loc.T("Voice_DoubaoName"),
            MarsVoice.Engine => Loc.T("Voice_MarsName"),
            _ => null,
        };
    }

    public async void Start(
        string serviceUrl,
        bool continuous,
        Action<string> onPartial,
        Action<string> onUtterance,
        Action<double> onLevel,
        Action<string?, string?> onEnd)
    {
        Stop();
        this.onEnd = onEnd;
        latest = "";
        streamingUtterances = continuous;
        lastChange = lastActivity = DateTime.UtcNow;
        var take = ++generation;
        var scripted = Environment.GetEnvironmentVariable("OPENSKYDIVE_VOICE_FILE");
        var (kind, arg, creds) = Resolve(AppPrefs.Shared);

        void OnMain(Action body) => dispatcher.TryEnqueue(() => { if (take == generation) body(); });
        void Partial(string p) => OnMain(() => { latest = p; lastChange = lastActivity = DateTime.UtcNow; onPartial(p); });
        void Utterance(string u) => OnMain(() =>
        {
            if (!string.IsNullOrEmpty(scripted)) CrashLog.Write($"voice: heard \"{u}\" ({kind}{(kind == "local" ? ":" + arg : "")})", null);
            latest = ""; lastActivity = DateTime.UtcNow; onPartial(""); onUtterance(u);
        });

        if (kind == "local")
        {
            var name = LocalVoiceModels.Shared.Model(arg)?.DisplayName ?? arg;
            ActiveEngineLabel = Loc.Format("Voice_ListeningLocal", name);
            localAsr = new LocalAsr(serviceUrl, arg, Partial, Utterance, () => OnMain(() => End(null)), err => OnMain(() => End(err)));
            var micErr = mic.Start(pcm => localAsr?.AppendPcm(pcm), lvl => OnMain(() => onLevel(lvl)), scripted);
            if (micErr is not null) { End(micErr); return; }
            StartSilenceTimer();
            return;
        }

        if (kind == MarsVoice.Engine)
        {
            ActiveEngineLabel = Loc.T("Voice_ListeningMars");
            var query = new Dictionary<string, string> { ["locale"] = arg, ["phrases"] = string.Join(",", Hotwords(AppPrefs.Shared.Vocabulary)) };
            localAsr = new LocalAsr(serviceUrl, MarsVoice.Engine, Partial, Utterance, () => OnMain(() => End(null)),
                err => OnMain(() => End(err)), query, Loc.T("Voice_MarsName"));
            var micErr = mic.Start(pcm => localAsr?.AppendPcm(pcm), lvl => OnMain(() => onLevel(lvl)), scripted);
            if (micErr is not null) { End(micErr); return; }
            StartSilenceTimer();
            return;
        }

        if (kind == "doubao" && creds is not null)
        {
            ActiveEngineLabel = Loc.T("Voice_ListeningDoubao");
            doubaoAsr = new DoubaoAsr(creds, Hotwords(AppPrefs.Shared.Vocabulary), Partial, Utterance,
                () => OnMain(() => End(null)), err => OnMain(() => End(err)));
            var micErr = mic.Start(pcm => doubaoAsr?.AppendPcm(pcm), lvl => OnMain(() => onLevel(lvl)), scripted);
            if (micErr is not null) { End(micErr); return; }
            StartSilenceTimer();
            return;
        }

        // The menu still ticks the picked engine: say that this take falls back to Windows speech, and why.
        ActiveEngineLabel = Unready(AppPrefs.Shared) is { } picked
            ? Loc.Format("Voice_FallbackWindows", picked, SpeechLanguages.Name(arg))
            : Loc.Format("Voice_ListeningIn", SpeechLanguages.Name(arg));
        // A lightweight mic RMS meter alongside Windows speech keeps the waveform live.
        _ = mic.Start(_ => { }, lvl => OnMain(() => onLevel(lvl)));
        void Heard(string utt) => OnMain(() =>
        {
            if (!string.IsNullOrEmpty(scripted)) CrashLog.Write($"voice: heard \"{utt}\" (windows{(sapiAsr is null ? "" : ":offline")} {arg})", null);
            lastActivity = DateTime.UtcNow;
            if (continuous) { latest = ""; onPartial(""); onUtterance(utt); }
            else { latest = utt; lastChange = DateTime.UtcNow; onPartial(utt); }
        });
        void Finished() => OnMain(() => End(null));
        void Failed(string msg) => OnMain(() => End(msg));

        string? err = null;
        var privacyOff = false;
        if (WindowsSpeechAsr.IsLanguageSupported(arg))
        {
            winAsr = new WindowsSpeechAsr();
            err = await winAsr.StartAsync(arg, Partial, Heard, Finished, Failed);
            if (take != generation) return;
            if (err is null) { StartSilenceTimer(); return; }
            privacyOff = winAsr.PrivacyDeclined;
            winAsr.Dispose(); winAsr = null;
            if (!privacyOff) { End(err); return; }
        }
        // "Online speech recognition" is off or no dictation pack serves the language: the offline desktop recognizer.
        if (SapiSpeechAsr.Find(arg) is not null)
        {
            sapiAsr = new SapiSpeechAsr();
            err = sapiAsr.Start(arg, scripted, Partial, Heard, Finished, Failed);
            if (err is null) { StartSilenceTimer(); return; }
        }
        End(privacyOff ? Loc.T("Voice_OnlineSpeechOff") : err ?? Loc.Format("Voice_Unavailable", SpeechLanguages.Name(arg)));
    }

    /// <summary>Vocabulary terms for Doubao's hotwords and Mars Voice's phrases: "heard =&gt; meant" contributes what is meant.</summary>
    static string[] Hotwords(string vocabulary) =>
        [.. vocabulary.Split([',', '\n', '，'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(w => w.Contains("=>") ? w[(w.IndexOf("=>") + 2)..].Trim() : w)
            .Where(w => w.Length > 0).Distinct().Take(100)];

    void StartSilenceTimer()
    {
        silenceTimer = dispatcher.CreateTimer();
        silenceTimer.Interval = TimeSpan.FromMilliseconds(200);
        silenceTimer.Tick += (_, _) =>
        {
            var now = DateTime.UtcNow;
            if (string.IsNullOrEmpty(latest) && (now - lastActivity).TotalSeconds > 45)
                FinishNow();
            else if (!streamingUtterances && !string.IsNullOrEmpty(latest) && (now - lastChange).TotalSeconds > 1.6)
                FinishNow();
        };
        silenceTimer.Start();
    }

    public void FinishNow()
    {
        if (finalTimer is not null) return;
        silenceTimer?.Stop();
        mic.Stop();
        doubaoAsr?.Finish();
        localAsr?.Finish();
        if (winAsr is not null) _ = winAsr.FinishAsync();
        sapiAsr?.Finish();
        finalTimer = dispatcher.CreateTimer();
        finalTimer.Interval = TimeSpan.FromSeconds(2);
        finalTimer.IsRepeating = false;
        finalTimer.Tick += (_, _) => End(null);
        finalTimer.Start();
    }

    public void Stop()
    {
        onEnd = null;
        End(null);
    }

    void End(string? error)
    {
        silenceTimer?.Stop(); silenceTimer = null;
        finalTimer?.Stop(); finalTimer = null;
        mic.Stop();
        doubaoAsr?.Dispose(); doubaoAsr = null;
        localAsr?.Dispose(); localAsr = null;
        winAsr?.Dispose(); winAsr = null;
        sapiAsr?.Dispose(); sapiAsr = null;
        var cb = onEnd;
        onEnd = null;
        cb?.Invoke(error is null ? latest : null, error);
    }

    public void Dispose() => Stop();
}
