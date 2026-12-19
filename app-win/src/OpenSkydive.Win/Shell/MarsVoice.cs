using System.Net.Http;
using System.Text.Json;
using Microsoft.UI.Dispatching;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Mars Voice: the account's cloud voice input model, paid from the plan's credits (docs/account.md, "Mars Voice"),
/// as the macOS MarsVoice.swift. The service holds the device token and relays the audio (src/voice/mars.js); the app
/// streams to /voice/stream?model=mars as for a local model. It is offered while the signed-in account's plan runs
/// (GET /account `voice`). The first time it becomes available on this PC it is picked for the user if they were still
/// on Windows speech, so signing in is enough; a later pick of theirs always stands. While it is unavailable (signed
/// out, plan ended) a PC that picked it listens with Windows speech instead.
/// </summary>
public static class MarsVoice
{
    /// <summary>The engine id under <see cref="AppPrefs.SpeechEngine"/>, and the model id the service knows it by.</summary>
    public const string Engine = "mars";

    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(5) };
    static DispatcherQueue? dispatcher;
    static DispatcherQueueTimer? timer;

    /// <summary>Signed in with a plan that includes Mars Voice; until the account is read, the last answer.</summary>
    public static bool Available { get; private set; } = AppPrefs.Shared.MarsVoiceAvailable;
    public static bool SignedIn { get; private set; }

    /// <summary>Raised on the UI thread when <see cref="Available"/> or <see cref="SignedIn"/> changes.</summary>
    public static event Action? Changed;

    /// <summary>Reads the account now, then every minute (a sign-in, a purchase or a plan's end shows up by itself).</summary>
    public static void Start(DispatcherQueue queue)
    {
        dispatcher = queue;
        Refresh();
        if (timer is not null) return;
        timer = queue.CreateTimer();
        timer.Interval = TimeSpan.FromMinutes(1);
        timer.Tick += (_, _) => Refresh();
        timer.Start();
    }

    public static async void Refresh()
    {
        try
        {
            var body = await Http.GetStringAsync($"http://127.0.0.1:{AppPrefs.Shared.ServicePort}/account");
            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            var signedIn = root.TryGetProperty("signed_in", out var s) && s.ValueKind == JsonValueKind.True;
            var voice = root.TryGetProperty("voice", out var v) && v.ValueKind == JsonValueKind.True;
            if (dispatcher is { } q) q.TryEnqueue(() => Update(signedIn, voice));
            else Update(signedIn, voice);
        }
        catch { } // the service is starting or stopped: keep the last answer
    }

    static void Update(bool signedIn, bool voice)
    {
        var available = signedIn && voice;
        var changed = available != Available || signedIn != SignedIn;
        SignedIn = signedIn;
        Available = available;
        var prefs = AppPrefs.Shared;
        var save = prefs.MarsVoiceAvailable != available;
        prefs.MarsVoiceAvailable = available;
        if (available && !prefs.MarsVoiceOffered)
        {
            prefs.MarsVoiceOffered = true;
            if (prefs.SpeechEngine == "windows") prefs.SpeechEngine = Engine;
            save = true;
        }
        if (save) prefs.Save();
        if (changed) Changed?.Invoke();
    }
}
