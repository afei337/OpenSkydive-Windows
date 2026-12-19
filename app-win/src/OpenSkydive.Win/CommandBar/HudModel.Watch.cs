using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Ends the bar's run when the service no longer has it: the run's final event never arrives when the service
/// restarts during the run (Settings &gt; Model "Save and restart", a crash, a bad config) or stops. Without this
/// the bar showed the run as thinking until the user pressed Stop.
/// </summary>
public sealed partial class HudModel
{
    /// <summary>Polls (4 s each) a run may be missing from GET /health before it ends: the final event can lag one poll.</summary>
    const int LostPolls = 2;
    /// <summary>Polls without any answer from the service before the run ends (a busy service can miss one).</summary>
    const int DownPolls = 8;
    int lostPolls, downPolls;

    void WatchRun(HealthStatus? h)
    {
        if (Phase != HudPhase.Running || runId is null) { lostPolls = downPolls = 0; return; }
        if (h is null)
        {
            lostPolls = 0;
            if (++downPolls >= DownPolls) { downPolls = 0; Finish(runId, false, Loc.T("Bar_ServiceStopped")); }
            return;
        }
        downPolls = 0;
        if (h.Run is not { } run || run.ActiveRun == runId) { lostPolls = 0; return; }
        if (++lostPolls >= LostPolls) { lostPolls = 0; Finish(runId, false, Loc.T("Bar_RunLost")); }
    }
}
