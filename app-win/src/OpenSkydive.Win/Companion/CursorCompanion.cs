using Microsoft.UI.Dispatching;
using OpenSkydive.CommandBar;
using Windows.UI;

namespace OpenSkydive.Companion;

/// <summary>
/// Manages on-screen click-through agent cursors: one layered glass mark per active agent,
/// gliding smoothly to each <c>GET /events</c> step point in virtual-screen physical pixels.
/// </summary>
public sealed class CursorCompanion : IDisposable
{
    const double IdleTimeoutSec = 3.5;
    readonly DispatcherQueue dispatcher;
    readonly Dictionary<string, AgentCursorWindow> cursors = new(StringComparer.Ordinal);

    public CursorCompanion(DispatcherQueue dispatcher) => this.dispatcher = dispatcher;

    public void Follow(string id, string agent, ScreenPoint? pointPx, string? caption, double idleTimeoutSec = IdleTimeoutSec)
    {
        if (!cursors.TryGetValue(id, out var cursor))
        {
            var slot = cursors.Count;
            var tint = CursorTint.Assign(agent, cursors.Values.Select(c => c.Tint));
            cursor = new AgentCursorWindow(dispatcher, agent, tint, slot, () => cursors.Remove(id));
            cursors[id] = cursor;
        }
        cursor.Follow(agent, pointPx, caption, idleTimeoutSec);
    }

    public void Dismiss(string id, double afterSeconds)
    {
        if (cursors.TryGetValue(id, out var cursor))
            cursor.DismissAfter(afterSeconds);
    }

    public void Preview()
    {
        var (x, y, _) = HudPlacement.ComputePosition(600, 136);
        var midX = x + 300;
        var top = y;
        string[] agents = ["Claude Code", "DeepSeek", "Codex", "WorkBuddy", "Grok Bot", "Claude Code · plan 2"];
        for (var i = 0; i < agents.Length; i++)
        {
            var pt = new ScreenPoint(midX - 260 + (i % 3) * 200, top + 200 + (i / 3) * 90);
            Follow($"preview-{i}", agents[i], pt, null, idleTimeoutSec: 30.0);
        }
    }

    public static Color AccentColor(string agent) => CursorTint.PreferredFor(agent).Color;

    public void Dispose()
    {
        foreach (var cursor in cursors.Values) cursor.Dispose();
        cursors.Clear();
    }
}
