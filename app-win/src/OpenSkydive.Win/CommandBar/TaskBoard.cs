using Microsoft.UI.Xaml;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Tracks other agents acting on the PC besides the command bar's own run, shown as rows under the status row.
/// </summary>
public sealed class TaskBoard
{
    public sealed class Item
    {
        public required string Id { get; init; }
        public string Agent { get; set; } = "";
        public string Line { get; set; } = "";
        public DateTime Updated { get; set; }
        public int Steps { get; set; }
        public bool Ended { get; set; }

        public bool IsActive(DateTime now) => !Ended && (now - Updated) < IdleAfter;
    }

    public static readonly TimeSpan IdleAfter = TimeSpan.FromSeconds(6);
    public static readonly TimeSpan DropAfter = TimeSpan.FromSeconds(20);
    public const int MaxRows = 4;
    public const double RowHeight = 40;
    public const double RowSpacing = 8;

    readonly List<Item> items = [];
    DispatcherTimer? timer;

    public IReadOnlyList<Item> Items => items;
    public event Action? Changed;

    public void Step(string id, string agent, string line)
    {
        var now = DateTime.UtcNow;
        var existing = items.Find(i => i.Id == id);
        if (existing is not null)
        {
            existing.Agent = agent;
            existing.Line = line;
            existing.Updated = now;
            existing.Steps++;
            existing.Ended = false;
        }
        else
        {
            items.Add(new Item { Id = id, Agent = agent, Line = line, Updated = now, Steps = 1 });
        }
        EnsureTimer();
        Changed?.Invoke();
    }

    public void Remove(string id)
    {
        if (items.RemoveAll(i => i.Id == id) > 0) Changed?.Invoke();
    }

    public void Clear()
    {
        if (items.Count == 0) return;
        items.Clear();
        timer?.Stop();
        timer = null;
        Changed?.Invoke();
    }

    public double HeightForItems()
    {
        var rows = Math.Min(items.Count, MaxRows) + (items.Count > MaxRows ? 1 : 0);
        return rows * (RowHeight + RowSpacing);
    }

    void EnsureTimer()
    {
        if (timer is not null) return;
        timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        timer.Tick += (_, _) => Prune();
        timer.Start();
    }

    void Prune()
    {
        var now = DateTime.UtcNow;
        var removed = items.RemoveAll(i => (now - i.Updated) >= DropAfter);
        if (removed > 0) Changed?.Invoke();
        if (items.Count == 0 && timer is not null) { timer.Stop(); timer = null; }
    }
}
