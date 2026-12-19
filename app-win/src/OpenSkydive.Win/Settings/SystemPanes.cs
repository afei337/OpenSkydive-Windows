using System.Diagnostics;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Builds the Model, Connected Agents (with Antigravity decider), Service, and Permissions/Requirements panes
/// using macOS-style 37pt grouped rows and inset dividers.
/// </summary>
internal static class SystemPanes
{
    public static UIElement BuildModel(ConfigStore config, ServiceSupervisor supervisor)
    {
        var root = new StackPanel { Spacing = 4 };
        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Model_ProviderSection")));

        var active = config.GetActive();
        var providerNames = config.Providers.Select(p => p.Name).ToArray();
        var nameBox = WindowChrome.MakeMacTextField(active?.Name ?? "", "", 220);
        var urlBox = WindowChrome.MakeMacTextField(active?.BaseUrl ?? "", "", 250);
        var modelBox = WindowChrome.MakeMacTextField(active?.Model ?? "", "", 220);
        var convIdx = Math.Max(0, Array.IndexOf(ConfigStore.Conventions, active?.Convention ?? "norm1000"));
        var convPopup = WindowChrome.MakeMacPopup(ConfigStore.Conventions, convIdx, i => { convIdx = i; if (config.GetActive() is { } c) c.Convention = ConfigStore.Conventions[i]; });
        var streamVal = active?.Stream ?? true;
        var streamSwitch = WindowChrome.MakeMacSwitch(streamVal, on => { streamVal = on; if (config.GetActive() is { } c) c.Stream = on; });
        var apiKeyBox = WindowChrome.MakeMacTextField(active?.ApiKeyEnv ?? "", Loc.T("Model_ApiKeyPlaceholder"), 220);

        void SyncProviderFields()
        {
            var cur = config.GetActive();
            if (cur == null) return;
            nameBox.Text = cur.Name;
            urlBox.Text = cur.BaseUrl;
            modelBox.Text = cur.Model;
            apiKeyBox.Text = cur.ApiKeyEnv;
        }
        var providerPopup = WindowChrome.MakeMacPopup(providerNames, Math.Max(0, Array.IndexOf(providerNames, config.ActiveProvider)), i =>
        {
            if (i < 0 || i >= config.Providers.Count) return;
            config.ActiveProvider = config.Providers[i].Name;
            SyncProviderFields();
        });

        Button removeBtn = null!;
        var addBtn = WindowChrome.MakeMacButton(Loc.T("Model_AddProvider"), () => { config.AddProvider(); removeBtn.IsEnabled = config.Providers.Count > 1; removeBtn.Opacity = removeBtn.IsEnabled ? 1.0 : 0.42; SyncProviderFields(); });
        removeBtn = WindowChrome.MakeMacButton(Loc.T("Model_RemoveProvider"), () => { config.RemoveActive(); removeBtn.IsEnabled = config.Providers.Count > 1; removeBtn.Opacity = removeBtn.IsEnabled ? 1.0 : 0.42; SyncProviderFields(); }, config.Providers.Count > 1);
        var providerBtns = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        providerBtns.Children.Add(addBtn);
        providerBtns.Children.Add(removeBtn);

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("Model_ActiveProvider"), providerPopup),
            WindowChrome.MakeLabeledRow(Loc.T("Model_Name"), nameBox),
            WindowChrome.MakeLabeledRow(Loc.T("Model_BaseUrl"), urlBox),
            WindowChrome.MakeLabeledRow(Loc.T("Model_ModelName"), modelBox),
            WindowChrome.MakeLabeledRow(Loc.T("Model_Coordinates"), convPopup),
            WindowChrome.MakeLabeledRow(Loc.T("Model_Stream"), streamSwitch),
            WindowChrome.MakeLabeledRow(Loc.T("Model_ApiKeyEnv"), apiKeyBox),
            providerBtns
        ]));

        var agentHeader = WindowChrome.MakeSectionLabel(Loc.T("Model_AgentSection"));
        agentHeader.Margin = new Thickness(14, 29, 0, 4);
        root.Children.Add(agentHeader);
        var deciderIdx = Math.Max(0, Array.IndexOf(ConfigStore.Deciders, config.Decider));
        var deciderPopup = WindowChrome.MakeMacPopup(ConfigStore.Deciders, deciderIdx, i => deciderIdx = i);
        var agyModelBox = WindowChrome.MakeMacTextField(config.AntigravityModel, Loc.T("Model_AgyDefault"), 220);
        var speedIdx = Math.Max(0, Array.IndexOf(ConfigStore.Speeds, config.Speed));
        var speedPopup = WindowChrome.MakeMacPopup(ConfigStore.Speeds, speedIdx, i => speedIdx = i);

        var instrStack = new StackPanel { Spacing = 6 };
        instrStack.Children.Add(new TextBlock { Text = Loc.T("Model_Instructions"), FontSize = 13, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) });
        var instrBox = new TextBox
        {
            Text = config.Instructions,
            AcceptsReturn = true,
            TextWrapping = TextWrapping.Wrap,
            Height = 68,
            UseSystemFocusVisuals = false
        };
        instrStack.Children.Add(instrBox);

        var statusNote = WindowChrome.MakeGroupFooter(Loc.Format("Model_ConfigPath", config.ConfigPath));
        var btnRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        void CommitFields()
        {
            var cur = config.GetActive();
            if (cur != null)
            {
                cur.Name = nameBox.Text.Trim();
                cur.BaseUrl = urlBox.Text.Trim();
                cur.Model = modelBox.Text.Trim();
                cur.Convention = ConfigStore.Conventions[Math.Max(0, convIdx)];
                cur.Stream = streamVal;
                cur.ApiKeyEnv = apiKeyBox.Text.Trim();
                config.ActiveProvider = cur.Name;
                // The planner prefers agent.provider (src/agent/runs.js plannerName): a model picked earlier in the
                // Agent menu would otherwise keep running after the user set up another one here.
                if (config.AgentProvider.Length > 0) config.AgentProvider = cur.Name;
            }
            config.Decider = ConfigStore.Deciders[Math.Max(0, deciderIdx)];
            config.AntigravityModel = agyModelBox.Text.Trim();
            config.Speed = ConfigStore.Speeds[Math.Max(0, speedIdx)];
            config.Instructions = instrBox.Text;
        }
        var saveBtn = WindowChrome.MakeMacButton(Loc.T("Common_Save"), () =>
        {
            CommitFields();
            statusNote.Text = config.Save() ? Loc.T("Common_Saved") : (config.Error ?? Loc.T("Common_Error"));
        });
        var restartBtn = WindowChrome.MakeMacButton(Loc.T("Model_SaveRestart"), () =>
        {
            CommitFields();
            if (config.Save()) { supervisor.RestartOwnedService(); statusNote.Text = Loc.T("Common_Saved"); }
        }, supervisor.OwnsService);
        btnRow.Children.Add(saveBtn);
        btnRow.Children.Add(restartBtn);

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("Model_Decider"), deciderPopup),
            WindowChrome.MakeLabeledRow(Loc.T("Model_AgyModel"), agyModelBox),
            WindowChrome.MakeLabeledRow(Loc.T("Model_Speed"), speedPopup),
            instrStack,
            btnRow
        ]));
        root.Children.Add(statusNote);
        return root;
    }

    public static UIElement BuildAgents(ServiceSupervisor supervisor)
    {
        var root = new StackPanel { Spacing = 4 };
        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Agents_DeciderSection")));
        var agyBin = ConnectedAgentsStore.FindAntigravityBinary();
        var decider = supervisor.Health?.Decider;
        var attachedAgy = decider?.Attached == true && (decider.Client?.Contains("antigravity", StringComparison.OrdinalIgnoreCase) ?? false);
        var agyBadge = attachedAgy
            ? WindowChrome.MakePillBadge(Loc.T("Agents_Attached"), WindowChrome.StatusGreen)
            : agyBin != null
                ? WindowChrome.MakePillBadge(Loc.T("Agents_Installed"), WindowChrome.Hex(0x5AAEFF))
                : WindowChrome.MakePillBadge(Loc.T("Agents_NotInstalled"), WindowChrome.StatusAmber);

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(
                Loc.T("Agents_AntigravityTitle"), agyBadge,
                attachedAgy ? $"{decider?.Client}" : (agyBin ?? Loc.T("Agents_AntigravityHint")))
        ]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Agents_AntigravityCmd")));

        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Agents_McpSection")));
        var listHost = new StackPanel { Spacing = 8 };
        void Reload()
        {
            listHost.Children.Clear();
            var agents = ConnectedAgentsStore.Load();
            if (agents.Count == 0)
            {
                listHost.Children.Add(WindowChrome.MakeCaption(Loc.T("Agents_Empty"), 12));
                return;
            }
            foreach (var a in agents)
            {
                var countText = a.Unit == "runs" ? Loc.Format("Agents_Runs", a.Calls) : Loc.Format("Agents_Calls", a.Calls);
                var badge = WindowChrome.MakePillBadge(countText, a.Failures > 0 ? WindowChrome.StatusAmber : WindowChrome.StatusGreen);
                listHost.Children.Add(WindowChrome.MakeLabeledRow(
                    a.Client, badge, $"{a.LastCall} · {ConnectedAgentsStore.DisplayTime(a.LastSeen)}"));
            }
        }
        Reload();
        var reloadBtn = new Button { Content = Loc.T("Common_Reload") };
        reloadBtn.Click += (_, _) => Reload();
        root.Children.Add(WindowChrome.MakeGroupedCard([listHost, reloadBtn]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.Format("Agents_EndpointHint", supervisor.Port)));
        return root;
    }

    public static UIElement BuildService(ServiceSupervisor supervisor)
    {
        var root = new StackPanel { Spacing = 4 };
        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Pane_Service")));
        var h = supervisor.Health;

        var homeBox = new TextBox { Text = AppPrefs.Shared.ServiceHome, PlaceholderText = Loc.T("Service_HomePlaceholder"), Width = 240 };
        homeBox.TextChanged += (_, _) => { AppPrefs.Shared.ServiceHome = homeBox.Text.Trim(); AppPrefs.Shared.Save(); };

        var actions = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var restartBtn = new Button { Content = Loc.T("Service_Restart"), IsEnabled = supervisor.OwnsService };
        restartBtn.Click += (_, _) => supervisor.RestartOwnedService();
        var logBtn = new Button { Content = Loc.T("Service_OpenLog") };
        logBtn.Click += (_, _) =>
        {
            var dir = AppPrefs.StateDir;
            Directory.CreateDirectory(dir);
            Process.Start(new ProcessStartInfo("explorer.exe", dir) { UseShellExecute = true });
        };
        actions.Children.Add(restartBtn);
        actions.Children.Add(logBtn);

        root.Children.Add(WindowChrome.MakeGroupedCard([
            MakeValueRow(Loc.T("Service_StatusLabel"), supervisor.StatusText),
            MakeValueRow(Loc.T("Service_EndpointLabel"), $"http://127.0.0.1:{supervisor.Port}/mcp"),
            MakeValueRow(Loc.T("Service_VersionLabel"), h?.Version ?? "—"),
            MakeValueRow(Loc.T("Service_ProviderLabel"), h?.Provider ?? "—"),
            MakeValueRow(Loc.T("Service_ModelLabel"), h?.Model ?? "—"),
            MakeValueRow(Loc.T("Service_McpToolsLabel"), h?.Models?.McpLabel ?? "—"),
            MakeValueRow(Loc.T("Service_StartedLabel"), ConnectedAgentsStore.DisplayTime(h?.Started)),
            WindowChrome.MakeLabeledRow(Loc.T("Service_HomeLabel"), homeBox),
            actions
        ]));
        root.Children.Add(WindowChrome.MakeGroupFooter(
            supervisor.OwnsService ? Loc.T("Service_OwnedNote") : Loc.T("Service_ExternalNote")));
        return root;
    }

    public static UIElement BuildRequirements(Action openOnboarding)
    {
        var root = new StackPanel { Spacing = 4 };
        var host = new StackPanel { Spacing = 4 };
        root.Children.Add(host);

        async Task RefreshAsync()
        {
            host.Children.Clear();
            host.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Requirements_Checking")));
            var r = await RequirementsChecker.CheckAsync();
            host.Children.Clear();

            var recheckBtn = new Button { Content = Loc.T("Requirements_Recheck") };
            recheckBtn.Click += (_, _) => _ = RefreshAsync();
            var onbBtn = new Button { Content = Loc.T("Requirements_ReviewOnboarding") };
            onbBtn.Click += (_, _) => openOnboarding();
            var btnRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
            btnRow.Children.Add(recheckBtn);
            btnRow.Children.Add(onbBtn);

            host.Children.Add(WindowChrome.MakeGroupedCard([
                MakeCheckRow(Loc.T("Req_Helper"), r.HelperFound,
                    r.HelperFound ? (r.HelperAnswers ? $"{Loc.T("Req_HelperAnswering")} ({r.HelperVersion})" : r.HelperPath) : Loc.T("Req_HelperMissing")),
                MakeCheckRow(Loc.T("Req_Session"), r.InteractiveSession,
                    r.InteractiveSession ? Loc.Format("Req_SessionOk", r.SessionId) : Loc.T("Req_SessionFail")),
                MakeCheckRow(Loc.T("Req_Integrity"), r.NormalIntegrity,
                    r.NormalIntegrity ? Loc.T("Req_IntegrityOk") : Loc.Format("Req_IntegrityWarn", r.IntegrityLevel)),
                MakeCheckRow(Loc.T("Req_Antigravity"), r.AntigravityFound,
                    r.AntigravityFound ? r.AntigravityPath : Loc.T("Req_AntigravityMissing"))
            ]));
            host.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Requirements_NoTccNote")));
            host.Children.Add(WindowChrome.MakeGroupedCard([btnRow]));
        }

        _ = RefreshAsync();
        return root;
    }

    private static Grid MakeValueRow(string label, string value) =>
        WindowChrome.MakeLabeledRow(label, new TextBlock
        {
            Text = value,
            FontSize = 13,
            TextAlignment = TextAlignment.Right,
            Foreground = new SolidColorBrush(WindowChrome.TextPrimary),
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = 280
        });

    private static Grid MakeCheckRow(string title, bool ok, string detail) =>
        WindowChrome.MakeLabeledRow(
            title,
            WindowChrome.MakePillBadge(ok ? Loc.T("Status_Ready") : Loc.T("Status_Check"), ok ? WindowChrome.StatusGreen : WindowChrome.StatusAmber),
            detail);
}
