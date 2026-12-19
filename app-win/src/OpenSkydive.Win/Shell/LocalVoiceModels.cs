using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.UI.Dispatching;

namespace OpenSkydive.Win.Shell;

public sealed record LocalVoiceModel(
    string Id, string Name, string Detail, string[] Languages, long Size, bool Builtin, bool Recommended,
    int Accuracy, int Speed, bool Punctuation, string? Brand, bool Installed, string State, double Progress, string? Error,
    string? Badge = null, bool? Streaming = null)
{
    public bool Downloading => State == "downloading";
    /// <summary>A built-in model's name, detail and badge come from the service in English (Runtime.strings on macOS); an added one is the user's.</summary>
    public string DisplayName => Builtin ? Loc.Runtime(Name) : Name;
    public string DisplayDetail => Builtin ? Loc.Runtime(Detail) : Detail;
    public string? DisplayBadge => Badge is null ? null : Loc.Runtime(Badge);
}

public sealed record LocalVoiceRuntime(bool Supported, bool Installed, long Size);
public sealed record LocalVoiceList(LocalVoiceRuntime Runtime, string? Active, LocalVoiceModel[] Models);

/// <summary>
/// The local voice models the service manages (src/voice), as the macOS LocalVoiceModels.swift: the list Settings &gt; Voice
/// and the command bar's Voice capsule show, and the actions on it (download, cancel, delete, add by link or folder).
/// While a download runs, or until the service answers, the list is polled every second; otherwise it is read when a view appears.
/// </summary>
public sealed class LocalVoiceModels
{
    public const string Prefix = "local:";
    public static LocalVoiceModels Shared { get; } = new();

    static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true, NumberHandling = JsonNumberHandling.AllowReadingFromString };
    readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(5) };
    DispatcherQueue? dispatcher;
    Timer? poll;

    public LocalVoiceList? List { get; private set; }
    /// <summary>The last refused action or unreachable service, for Settings to show.</summary>
    public string? Problem { get; private set; }
    /// <summary>Raised on the UI thread after the list or the problem changed.</summary>
    public event Action? Changed;

    public IEnumerable<LocalVoiceModel> Installed => List?.Models.Where(m => m.Installed) ?? [];
    public LocalVoiceModel? Model(string id) => List?.Models.FirstOrDefault(m => m.Id == id);

    public static string? ModelId(string engine) => engine.StartsWith(Prefix, StringComparison.Ordinal) ? engine[Prefix.Length..] : null;

    static string Base => $"http://127.0.0.1:{AppPrefs.Shared.ServicePort}/voice/models";

    public void Refresh() => _ = RequestAsync(null, null);
    public void Install(string id) => _ = RequestAsync("install", new() { ["id"] = id });
    public void Cancel(string id) => _ = RequestAsync("cancel", new() { ["id"] = id });
    public void Remove(string id) => _ = RequestAsync("remove", new() { ["id"] = id });

    /// <summary>Adds a model by download link or folder; returns its id, or null with <see cref="Problem"/> set.</summary>
    public Task<string?> AddAsync(string name, string url = "", string sha256 = "", string path = "")
    {
        var body = new Dictionary<string, string> { ["name"] = name };
        if (path.Length == 0) { body["url"] = url; if (sha256.Length > 0) body["sha256"] = sha256; }
        else body["path"] = path;
        return RequestAsync("add", body);
    }

    /// <summary>GET the list (action null) or POST an action; the answer is the new list either way.</summary>
    async Task<string?> RequestAsync(string? action, Dictionary<string, string>? body)
    {
        dispatcher ??= DispatcherQueue.GetForCurrentThread();
        string? addedId = null;
        try
        {
            using var res = body is null
                ? await http.GetAsync(Base)
                : await http.PostAsJsonAsync($"{Base}/{action}", body);
            var text = await res.Content.ReadAsStringAsync();
            if (res.StatusCode == HttpStatusCode.NotFound)
                Problem = Loc.T("Voice_ServiceTooOld"); // a service started before local models existed
            else if (!res.IsSuccessStatusCode)
                Problem = ErrorOf(text) ?? Loc.T("Voice_ServiceRefused");
            else
            {
                List = JsonSerializer.Deserialize<LocalVoiceList>(text, Json);
                using var doc = JsonDocument.Parse(text);
                addedId = doc.RootElement.TryGetProperty("id", out var id) ? id.GetString() ?? "" : "";
                Problem = null;
            }
        }
        catch
        {
            Problem = Loc.T("Voice_ServiceUnreachable");
        }
        SchedulePoll();
        Raise();
        return addedId;
    }

    static string? ErrorOf(string text)
    {
        try { return JsonDocument.Parse(text).RootElement.GetProperty("error").GetString(); } catch { return null; }
    }

    void SchedulePoll()
    {
        // Poll while a download runs, and while the service has not answered yet (it starts after the app), as macOS does.
        var busy = List is null || Problem is not null || List.Models.Any(m => m.Downloading);
        if (busy && poll is null) poll = new Timer(_ => Refresh(), null, 1000, 1000);
        else if (!busy && poll is not null) { poll.Dispose(); poll = null; }
    }

    void Raise()
    {
        if (dispatcher is null || dispatcher.HasThreadAccess) Notify();
        else dispatcher.TryEnqueue(Notify);
    }

    void Notify()
    {
        try { Changed?.Invoke(); }
        catch (Exception ex) { CrashLog.Write("voice models: a view failed to update", ex); }
    }
}
