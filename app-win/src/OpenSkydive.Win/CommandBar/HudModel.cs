using OpenSkydive.Win.Shell;
using Microsoft.UI.Dispatching;

namespace OpenSkydive.CommandBar;

public enum HudPhase { Idle, Running, Queued, Finished, Failed }
public enum HudMode { Fresh, Steer, ContinueLast }

/// <summary>
/// State machine for the command bar: run phase, steering, continuation, queueing while the
/// service is unavailable, health polling, and SSE event tracking.
/// </summary>
public sealed partial class HudModel : IDisposable
{
    readonly DispatcherQueue dispatcher;
    readonly AgentClient client;
    readonly string serviceUrl;
    readonly VoiceInput voice;
    readonly CancellationTokenSource cts = new();
    readonly List<string> transcript = [];
    readonly List<string> queued = [];
    readonly List<string> pendingSteers = [];
    readonly HashSet<string> endedRuns = new(StringComparer.Ordinal);
    readonly HashSet<string> foreignRuns = new(StringComparer.Ordinal);
    readonly double[] levels = [0.12, 0.12, 0.12, 0.12, 0.12];
    DispatcherQueueTimer? pollTimer;
    string? runId, activeAgentId;
    bool streaming;

    public HudPhase Phase { get; private set; } = HudPhase.Idle;
    public bool IsListening { get; private set; }
    public string Text { get; set; } = "";
    public string Activity { get; private set; } = "";
    public string ListeningStatus { get; private set; } = "";
    /// <summary>The panel has room under the status row for an open menu (Voice or Agent), as the macOS HUDModel.menu(_:needsRoom:).</summary>
    public bool Expanded => menusNeedingRoom.Count > 0;
    readonly HashSet<string> menusNeedingRoom = new(StringComparer.Ordinal);
    public void Menu(string name, bool needsRoom) { if (needsRoom) menusNeedingRoom.Add(name); else menusNeedingRoom.Remove(name); }
    /// <summary>Closes every menu (a run starts, the bar is reset).</summary>
    public event Action? MenusClosed;
    void CloseMenus() { if (menusNeedingRoom.Count == 0) return; menusNeedingRoom.Clear(); MenusClosed?.Invoke(); }
    public bool OutputOpen { get; private set; }
    public bool StartFresh { get; private set; }
    public string? LastRunId { get; private set; }
    public HealthStatus? Health { get; private set; }
    public IReadOnlyList<string> Transcript => transcript;
    public IReadOnlyList<double> Levels => levels;
    public bool IsBusy => Phase == HudPhase.Running || IsListening;

    public HudMode Mode => StartFresh ? HudMode.Fresh : Phase == HudPhase.Running ? HudMode.Steer : LastRunId is not null ? HudMode.ContinueLast : HudMode.Fresh;

    public event Action? StateChanged;
    public event Action? LevelsChanged;
    public event Action<string, string, ScreenPoint?, string>? StepReceived;
    public event Action<string?>? RunEnded;
    public event Action? RunStarted;

    public HudModel(DispatcherQueue dispatcher, string serviceUrl = "http://127.0.0.1:18790")
    {
        this.dispatcher = dispatcher;
        this.serviceUrl = serviceUrl;
        client = new AgentClient(serviceUrl);
        voice = new VoiceInput(dispatcher);

        pollTimer = dispatcher.CreateTimer();
        pollTimer.Interval = TimeSpan.FromSeconds(4);
        pollTimer.Tick += async (_, _) => await PollHealthAndFlushAsync();
        pollTimer.Start();

        _ = PollHealthAndFlushAsync();
        _ = FollowEventsAsync(cts.Token);
    }

    public void Submit(string? said = null)
    {
        var instruction = (said ?? Text).Trim();
        if (instruction.Length == 0) return;
        if (said is null) Text = "";
        switch (Mode)
        {
            case HudMode.Steer:
                Activity = Loc.Format("Bar_Steering", instruction);
                Note(Activity);
                Notify();
                if (runId is not null) _ = client.SteerAsync(runId, instruction);
                else pendingSteers.Add(instruction);
                break;
            case HudMode.ContinueLast:
                Begin(Loc.Format("Bar_Continuing", instruction));
                var last = LastRunId;
                _ = Task.Run(async () =>
                {
                    var id = await client.SteerAsync(last, instruction);
                    dispatcher.TryEnqueue(() =>
                    {
                        if (id is not null) Started(id);
                        else _ = RequestAsync(instruction, null);
                    });
                });
                break;
            default:
                var thread = StartFresh ? "new" : null;
                StartFresh = false;
                Begin(Loc.T("Bar_Planning"));
                _ = RequestAsync(instruction, thread);
                break;
        }
    }

    public void NewTask()
    {
        StartFresh = true;
        LastRunId = null;
        Text = "";
        if (Phase is not (HudPhase.Running or HudPhase.Queued)) { Phase = HudPhase.Idle; Activity = ""; CloseMenus(); OutputOpen = false; }
        Notify();
    }

    public void SetOutputOpen(bool open)
    {
        if (OutputOpen == open) return;
        OutputOpen = open;
        Notify();
    }

    public void DismissOutput()
    {
        if (Phase is HudPhase.Running or HudPhase.Idle) return;
        queued.Clear();
        Phase = HudPhase.Idle;
        Activity = "";
        CloseMenus();
        OutputOpen = false;
        Notify();
    }

    public void Stop()
    {
        if (IsListening) { EndVoice(send: false); return; }
        if (Phase != HudPhase.Running) return;
        var id = runId;
        _ = client.StopAsync(id);
        MarkEnded(id);
        pendingSteers.Clear();
        Phase = HudPhase.Idle;
        Activity = Loc.T("Bar_Stopped");
        Note(Activity);
        CloseMenus();
        OutputOpen = false;
        RunEnded?.Invoke(activeAgentId);
        activeAgentId = null;
        Notify();
    }

    public async Task SetDeciderAsync(Dictionary<string, object?> body)
    {
        await client.SetDeciderAsync(body);
        await PollHealthAndFlushAsync();
    }

    void Begin(string line)
    {
        if (runId is not null) endedRuns.Add(runId);
        pendingSteers.Clear();
        Phase = HudPhase.Running;
        runId = null;
        Activity = line;
        transcript.Clear();
        transcript.Add(line);
        streaming = false;
        CloseMenus();
        OutputOpen = false;
        Notify();
        RunStarted?.Invoke();
    }

    async Task RequestAsync(string instruction, string? thread)
    {
        var result = await client.RunAsync(instruction, thread: thread);
        dispatcher.TryEnqueue(() =>
        {
            if (result.Started) { Started(result.Value); return; }
            if (Phase != HudPhase.Running || runId is not null) return;
            queued.Add(instruction);
            pendingSteers.Clear();
            Phase = HudPhase.Queued;
            Activity = Loc.Format("Bar_Queued", instruction, result.Value);
            RunEnded?.Invoke(activeAgentId);
            activeAgentId = null;
            Notify();
        });
    }

    void Started(string id)
    {
        if (Phase != HudPhase.Running || runId is not null)
        {
            if (Phase != HudPhase.Running) LastRunId = StartFresh ? null : id;
            return;
        }
        endedRuns.Remove(id);
        runId = id;
        var toSend = pendingSteers.ToArray();
        pendingSteers.Clear();
        foreach (var s in toSend) _ = client.SteerAsync(id, s);
    }

    async Task PollHealthAndFlushAsync()
    {
        var h = await client.HealthAsync(cts.Token);
        dispatcher.TryEnqueue(() =>
        {
            var changed = !Equals(Health, h);
            Health = h;
            WatchRun(h);
            if (Phase == HudPhase.Queued && queued.Count > 0 && Health is { Ok: true })
            {
                var next = queued[0];
                queued.RemoveAt(0);
                Phase = HudPhase.Idle;
                Submit(next);
                return;
            }
            if (changed) Notify();
        });
    }

    void MarkEnded(string? id) { if (id is null) return; endedRuns.Add(id); if (!StartFresh) LastRunId = id; runId = null; }
    void Note(string line) { streaming = false; if (transcript.Count == 0 || transcript[^1] != line) { transcript.Add(line); if (transcript.Count > 80) transcript.RemoveAt(0); } }
    void Notify() => StateChanged?.Invoke();

    public void Dispose()
    {
        cts.Cancel();
        pollTimer?.Stop();
        voice.Dispose();
        cts.Dispose();
    }
}
