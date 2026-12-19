using OpenSkydive.Win.Shell;
namespace OpenSkydive.CommandBar;

/// <summary>SSE event handling and display-label formatting for <see cref="HudModel"/>.</summary>
public sealed partial class HudModel
{
    async Task FollowEventsAsync(CancellationToken ct)
    {
        await foreach (var ev in client.EventsAsync(ct))
            dispatcher.TryEnqueue(() => HandleEvent(ev));
    }

    void HandleEvent(AgentEvent ev)
    {
        if (ev is AgentEvent.Step step)
        {
            var line = DescribeStep(step.Action, step.App, step.Label);
            var name = DisplayAgent(step.Agent);
            var key = step.AgentId ?? name;
            if (step.RunId is not null && Phase != HudPhase.Running && step.RunId != runId && step.RunId != LastRunId && !endedRuns.Contains(step.RunId))
            {
                foreignRuns.Add(step.RunId);
                if (foreignRuns.Count > 200) foreignRuns.Clear();
            }
            else if (step.RunId is not null && IsMine(step.RunId) && Phase == HudPhase.Running)
            {
                activeAgentId = key;
                Activity = line;
                Note(line);
                Notify();
            }
            StepReceived?.Invoke(key, name, step.Point, line);
            return;
        }

        if (Phase != HudPhase.Running && ev.RunId is not null && ev.RunId != runId && ev.RunId != LastRunId && !endedRuns.Contains(ev.RunId))
        {
            foreignRuns.Add(ev.RunId);
            return;
        }

        switch (ev)
        {
            case AgentEvent.Status st when IsMine(st.RunId) && Phase == HudPhase.Running:
                if (st.State is "stopped" or "error" or "done") { Finish(st.RunId, st.State == "done", st.Message ?? st.State); return; }
                var state = Loc.Word(st.State.Length == 0 ? st.State : char.ToUpperInvariant(st.State[0]) + st.State[1..]);
                Activity = string.IsNullOrEmpty(st.Message) ? state : $"{state} · {st.Message}";
                Note(Activity);
                Notify();
                break;
            case AgentEvent.Text tx when IsMine(tx.RunId) && Phase == HudPhase.Running:
                var combined = Activity + tx.Delta;
                Activity = combined.Length > 120 ? combined[^120..] : combined;
                if (streaming && transcript.Count > 0) transcript[^1] += tx.Delta;
                else { transcript.Add(tx.Delta); streaming = true; }
                Notify();
                break;
            case AgentEvent.Final fin when IsMine(fin.RunId):
                Finish(fin.RunId, fin.Ok, fin.Result);
                break;
        }
    }

    bool IsMine(string? run) => run is null || (runId is not null ? run == runId : !endedRuns.Contains(run) && !foreignRuns.Contains(run) && run != LastRunId);

    void Finish(string? run, bool ok, string result)
    {
        if (Phase != HudPhase.Running) return;
        MarkEnded(runId ?? run);
        Phase = ok ? HudPhase.Finished : HudPhase.Failed;
        Activity = string.IsNullOrEmpty(result) ? (ok ? Loc.T("Bar_Done") : Loc.T("Bar_Failed")) : result;
        Note(Activity);
        RunEnded?.Invoke(activeAgentId);
        activeAgentId = null;
        Notify();
        if (pendingSteers.Count > 0)
        {
            var rest = string.Join("\n", pendingSteers);
            pendingSteers.Clear();
            Submit(rest);
        }
    }

    public static string DisplayAgent(string? raw)
    {
        var s = (raw ?? "").Trim();
        if (s.Length == 0 || s == "unknown") return "MCP Agent";
        var baseName = s.Split('/')[0].ToLowerInvariant();
        return baseName switch
        {
            "claude-code" or "claude" => "Claude Code",
            "codex" or "codex-cli" => "Codex",
            "grok" or "grok-cli" => "Grok",
            "antigravity" or "agy" => "Antigravity",
            "opencode" => "OpenCode",
            _ => s,
        };
    }

    public static string DescribeStep(string? action, string? app, string? label)
    {
        var verb = Loc.Word(string.IsNullOrWhiteSpace(action) ? "Step" : TitleCase(action.Replace('_', ' ')));
        var shown = string.IsNullOrWhiteSpace(label) || label.StartsWith("element ", StringComparison.Ordinal) ? null : label;
        return (shown, app) switch
        {
            (null, null) => verb,
            (null, not null) => Loc.Format("Step_VerbInApp", verb, app),
            (not null, null) when action == "type" => Loc.Format("Step_Typing", shown),
            (not null, not null) when action == "type" => Loc.Format("Step_TypingInApp", shown, app),
            (not null, null) => Loc.Format("Step_VerbLabel", verb, shown),
            (not null, not null) => Loc.Format("Step_VerbLabelInApp", verb, shown, app),
        };
    }

    /// <summary>"double_click" -> "Double Click", the form the runtime word table is keyed by (as on macOS).</summary>
    static string TitleCase(string s) =>
        string.Join(' ', s.Split(' ', StringSplitOptions.RemoveEmptyEntries).Select(w => char.ToUpperInvariant(w[0]) + w[1..].ToLowerInvariant()));
}
