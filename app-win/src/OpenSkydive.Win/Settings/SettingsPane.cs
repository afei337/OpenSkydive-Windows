using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

public enum SettingsPaneId
{
    Account,
    General,
    Shortcuts,
    Voice,
    Model,
    Agents,
    Service,
    Requirements
}

public sealed record SettingsPaneMeta(
    SettingsPaneId Id,
    string TitleKey,
    string SummaryKey,
    Color TopColor,
    Color BottomColor,
    string[] Keywords)
{
    public string Title => Loc.T(TitleKey);
    public string Summary => Loc.T(SummaryKey);

    public bool Matches(string query)
    {
        var q = query.Trim();
        if (q.Length == 0) return true;
        if (Title.Contains(q, StringComparison.OrdinalIgnoreCase)) return true;
        return Keywords.Any(k => k.Contains(q, StringComparison.OrdinalIgnoreCase));
    }
}

public static class SettingsPanes
{
    public static readonly SettingsPaneMeta[] All =
    [
        new(SettingsPaneId.Account, "Pane_Account", "Pane_Account_Summary",
            WindowChrome.Hex(0x7FB2FF), WindowChrome.Hex(0x3D5BD9),
            ["sign in", "login", "plan", "logs", "support", "memory", "登录", "账号", "套餐"]),
        new(SettingsPaneId.General, "Pane_General", "Pane_General_Summary",
            WindowChrome.Hex(0xA3A3AA), WindowChrome.Hex(0x6B6B73),
            ["language", "startup", "login", "focus", "scale", "support", "语言", "开机", "缩放"]),
        new(SettingsPaneId.Shortcuts, "Pane_Shortcuts", "Pane_Shortcuts_Summary",
            WindowChrome.Hex(0x8187F5), WindowChrome.Hex(0x4D54D9),
            ["hotkey", "keyboard", "ctrl", "space", "stop", "esc", "快捷键"]),
        new(SettingsPaneId.Voice, "Pane_Voice", "Pane_Voice_Summary",
            WindowChrome.Hex(0xFF7070), WindowChrome.Hex(0xE3304A),
            ["speech", "microphone", "dictation", "doubao", "vocabulary", "rewrite", "语音"]),
        new(SettingsPaneId.Model, "Pane_Model", "Pane_Model_Summary",
            WindowChrome.Hex(0xC98BFF), WindowChrome.Hex(0x8A44E6),
            ["provider", "vision", "planner", "decider", "antigravity", "api", "speed", "memory", "模型"]),
        new(SettingsPaneId.Agents, "Pane_Agents", "Pane_Agents_Summary",
            WindowChrome.Hex(0x3DD9A6), WindowChrome.Hex(0x0F9E7A),
            ["mcp", "antigravity", "agy", "client", "calls", "connected", "智能体"]),
        new(SettingsPaneId.Service, "Pane_Service", "Pane_Service_Summary",
            WindowChrome.Hex(0x5AAEFF), WindowChrome.Hex(0x1D6CE6),
            ["status", "endpoint", "port", "version", "log", "restart", "health", "服务"]),
        new(SettingsPaneId.Requirements, "Pane_Requirements", "Pane_Requirements_Summary",
            WindowChrome.Hex(0xFFB547), WindowChrome.Hex(0xF07316),
            ["permissions", "requirements", "helper", "interactive", "integrity", "doctor", "权限", "环境"])
    ];

    public static readonly SettingsPaneId[][] Groups =
    [
        [SettingsPaneId.Account],
        [SettingsPaneId.General, SettingsPaneId.Shortcuts, SettingsPaneId.Voice],
        [SettingsPaneId.Model, SettingsPaneId.Agents, SettingsPaneId.Service],
        [SettingsPaneId.Requirements]
    ];

    public static SettingsPaneMeta Get(SettingsPaneId id) => All.First(p => p.Id == id);

    static SettingsPaneId? requested;
    /// <summary>Asks the next Settings window opening to show this page (the command bar's Voice card), as the macOS SettingsView.request.</summary>
    public static void Request(SettingsPaneId id) => requested = id;
    public static SettingsPaneId? TakeRequest() { var r = requested; requested = null; return r; }

    public static SettingsPaneId Parse(string? raw) => (raw ?? "").ToLowerInvariant() switch
    {
        "account" => SettingsPaneId.Account,
        "shortcuts" => SettingsPaneId.Shortcuts,
        "voice" => SettingsPaneId.Voice,
        "model" => SettingsPaneId.Model,
        "agents" => SettingsPaneId.Agents,
        "service" => SettingsPaneId.Service,
        "permissions" or "requirements" => SettingsPaneId.Requirements,
        _ => SettingsPaneId.General
    };
}
