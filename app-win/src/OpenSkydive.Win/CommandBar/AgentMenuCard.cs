using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using Windows.UI;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Dark glass dropdown card for the Agent capsule (<c>docs/windows-parity/command-bar.md §3</c>):
/// picks decider mode, attached MCP agent, or built-in planner model via <c>POST /agent/decider</c>.
/// </summary>
public sealed partial class AgentMenuCard : Grid
{
    readonly StackPanel rows;
    readonly Action<Dictionary<string, object?>> onSelect;
    readonly Action onClose;

    public AgentMenuCard(Action<Dictionary<string, object?>> onSelect, Action onClose)
    {
        this.onSelect = onSelect;
        this.onClose = onClose;
        MinWidth = 250;
        CornerRadius = new CornerRadius(18);
        HudGlass.Dress(this, 18);
        Padding = new Thickness(6);
        HorizontalAlignment = HorizontalAlignment.Left;
        VerticalAlignment = VerticalAlignment.Top;
        Visibility = Visibility.Collapsed;

        rows = new StackPanel { Spacing = 0 };
        Children.Add(rows);
    }

    public void Update(DeciderStatus? decider)
    {
        rows.Children.Clear();
        var mode = decider?.Decider ?? "auto";
        var delegating = decider?.Delegating ?? false;
        var provider = decider?.Provider ?? "";

        rows.Children.Add(MakeHeader(Loc.T("Agent_DeciderMode")));
        rows.Children.Add(MakeRow(Loc.T("Agent_Auto"), mode == "auto", new() { ["decider"] = "auto" }));
        rows.Children.Add(MakeRow(Loc.T("Agent_McpOnly"), mode == "mcp", new() { ["decider"] = "mcp" }));
        rows.Children.Add(MakeRow(Loc.T("Agent_BuiltIn"), mode == "local", new() { ["decider"] = "local" }));

        if (decider?.Bridges is { Count: > 0 } bridges)
        {
            rows.Children.Add(MakeSeparator());
            rows.Children.Add(MakeHeader(Loc.T("Agent_Attached")));
            foreach (var b in bridges)
                rows.Children.Add(MakeRow(b.Label, delegating && b.Active, new() { ["decider"] = "auto", ["bridge_id"] = b.Id }));
        }

        if (decider?.Providers is { Count: > 0 } providers)
        {
            rows.Children.Add(MakeSeparator());
            rows.Children.Add(MakeHeader(Loc.T("Agent_BuiltInModel")));
            foreach (var p in providers)
                rows.Children.Add(MakeRow($"{p.Model} · {Loc.Word(p.Kind)} ({p.Name})", !delegating && provider == p.Name,
                    new() { ["decider"] = "local", ["provider"] = p.Name }));
        }
    }

    static TextBlock MakeHeader(string title) => MenuRows.Header(title);
    static Border MakeSeparator() => MenuRows.Separator();
    Button MakeRow(string title, bool isChecked, Dictionary<string, object?> body) =>
        MenuRows.Row(title, isChecked, () => { onClose(); onSelect(body); });
}
