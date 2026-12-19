using System.Diagnostics;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace OpenSkydive.Win.Shell;

public enum ServiceMode { Probing, External, Owned, Starting, Down }

public sealed class DeciderInfo
{
    [JsonPropertyName("mode")] public string? Mode { get; set; }
    [JsonPropertyName("active")] public string? Active { get; set; }
    [JsonPropertyName("client")] public string? Client { get; set; }
    [JsonPropertyName("attached")] public bool Attached { get; set; }
}

public sealed class ServiceHealth
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("version")] public string? Version { get; set; }
    [JsonPropertyName("started")] public string? Started { get; set; }
    [JsonPropertyName("provider")] public string? Provider { get; set; }
    [JsonPropertyName("model")] public string? Model { get; set; }
    [JsonPropertyName("decider")] public DeciderInfo? Decider { get; set; }
    [JsonPropertyName("models")] public global::OpenSkydive.CommandBar.ModelStatus? Models { get; set; }
}

/// <summary>
/// Probes 127.0.0.1:&lt;port&gt;/health; if no external service answers, hosts node bin/openskydive.js serve
/// with exponential back-off and stops the owned process on quit.
/// </summary>
public sealed class ServiceSupervisor : IDisposable
{
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromMilliseconds(1500) };
    private readonly CancellationTokenSource _cts = new();
    private Process? _child;
    private bool _stopping;
    private int _failures;
    private double _restartDelaySec = 2.0;

    public int Port { get; } = AppPrefs.Shared.ServicePort;
    public Uri BaseUri => new($"http://127.0.0.1:{Port}");
    public ServiceMode Mode { get; private set; } = ServiceMode.Probing;
    public string DownReason { get; private set; } = "";
    public ServiceHealth? Health { get; private set; }
    public bool OwnsService => _child is { HasExited: false };

    public event Action? StateChanged;

    public string Summary => Loc.Format("Service_Summary", StatusText);

    public string StatusText => Mode switch
    {
        ServiceMode.Probing => Loc.Format("Service_ProbingPort", Port),
        ServiceMode.Starting => Loc.T("Service_Starting"),
        ServiceMode.External => Loc.Format("Service_External", Health?.Model ?? ""),
        ServiceMode.Owned => Loc.Format("Service_Owned", Health?.Model ?? ""),
        _ => Loc.Format("Service_Down", DownReason)
    };

    public void Start()
    {
        _ = Task.Run(() => RunLoopAsync(_cts.Token));
    }

    private async Task RunLoopAsync(CancellationToken ct)
    {
        await LocateOrSpawnAsync(ct);
        while (!ct.IsCancellationRequested)
        {
            try { await Task.Delay(3000, ct); }
            catch (OperationCanceledException) { break; }
            await TickAsync(ct);
        }
    }

    public async Task<ServiceHealth?> ProbeAsync(CancellationToken ct = default)
    {
        try
        {
            using var resp = await _http.GetAsync(new Uri(BaseUri, "/health"), ct);
            if (!resp.IsSuccessStatusCode) return null;
            var json = await resp.Content.ReadAsStringAsync(ct);
            var h = JsonSerializer.Deserialize<ServiceHealth>(json);
            return h?.Name == "openskydive" ? h : null;
        }
        catch { return null; }
    }

    private async Task LocateOrSpawnAsync(CancellationToken ct)
    {
        SetState(ServiceMode.Probing, "");
        for (var i = 0; i < 10 && !ct.IsCancellationRequested; i++)
        {
            var h = await ProbeAsync(ct);
            if (h != null)
            {
                Health = h;
                SetState(OwnsService ? ServiceMode.Owned : ServiceMode.External, "");
                return;
            }
            try { await Task.Delay(800, ct); } catch (OperationCanceledException) { return; }
        }
        if (!ct.IsCancellationRequested) Spawn();
    }

    private async Task TickAsync(CancellationToken ct)
    {
        if (Mode is ServiceMode.Probing or ServiceMode.Starting) return;
        var h = await ProbeAsync(ct);
        if (h != null)
        {
            Health = h;
            _failures = 0;
            SetState(OwnsService ? ServiceMode.Owned : ServiceMode.External, "");
            return;
        }
        _failures++;
        if (_failures >= 2) Health = null;
        if (!OwnsService && _failures >= 7)
        {
            _failures = 0;
            await LocateOrSpawnAsync(ct);
        }
        else
        {
            StateChanged?.Invoke();
        }
    }

    public void Spawn()
    {
        if (OwnsService) return;
        var node = FindNodeBinary();
        var script = FindServiceScript();
        if (node == null || script == null)
        {
            SetState(ServiceMode.Down, Loc.T("Service_NotFound"));
            return;
        }

        try
        {
            var workDir = Path.GetDirectoryName(Path.GetDirectoryName(script)) ?? AppContext.BaseDirectory;
            var psi = new ProcessStartInfo
            {
                FileName = node,
                Arguments = $"\"{script}\" serve --port {Port}",
                WorkingDirectory = workDir,
                CreateNoWindow = true,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            psi.Environment["OPENSKYDIVE_PORT"] = Port.ToString();

            var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
            var logPath = Path.Combine(AppPrefs.StateDir, "service-host.log");
            Directory.CreateDirectory(AppPrefs.StateDir);
            proc.OutputDataReceived += (_, e) => AppendLog(logPath, e.Data);
            proc.ErrorDataReceived += (_, e) => AppendLog(logPath, e.Data);
            proc.Exited += (_, _) => OnChildExited(proc);

            proc.Start();
            ChildJob.Adopt(proc);
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();
            _child = proc;
            SetState(ServiceMode.Starting, "");

            _ = Task.Run(async () =>
            {
                for (var i = 0; i < 20 && !_cts.IsCancellationRequested; i++)
                {
                    await Task.Delay(500, _cts.Token).ContinueWith(_ => { });
                    var h = await ProbeAsync(_cts.Token);
                    if (h != null)
                    {
                        Health = h;
                        _restartDelaySec = 2.0;
                        SetState(ServiceMode.Owned, "");
                        return;
                    }
                }
                if (OwnsService) SetState(ServiceMode.Down, Loc.T("Service_HealthTimeout"));
            });
        }
        catch (Exception ex)
        {
            SetState(ServiceMode.Down, ex.Message);
        }
    }

    private void OnChildExited(Process proc)
    {
        // A child stopped on purpose (restart, quit) may report its exit after its successor started.
        if (_stopping || !ReferenceEquals(_child, proc)) return;
        var code = 0;
        try { code = proc.ExitCode; } catch { }
        _child = null;
        if (_cts.IsCancellationRequested) return;
        SetState(ServiceMode.Down, Loc.Format("Service_Exited", code));
        var delay = code == 0 ? 0.3 : _restartDelaySec;
        if (code != 0) _restartDelaySec = Math.Min(_restartDelaySec * 2, 60.0);
        _ = Task.Run(async () =>
        {
            try { await Task.Delay(TimeSpan.FromSeconds(delay), _cts.Token); }
            catch (OperationCanceledException) { return; }
            if (await ProbeAsync(_cts.Token) == null) Spawn();
            else await LocateOrSpawnAsync(_cts.Token);
        });
    }

    public void StopOwnedService()
    {
        var proc = _child;
        if (proc == null) return;
        _stopping = true;
        try
        {
            if (!proc.HasExited)
            {
                proc.Kill(entireProcessTree: true);
                proc.WaitForExit(3000);
            }
        }
        catch { }
        _child = null;
        _stopping = false;
    }

    public void RestartOwnedService()
    {
        StopOwnedService();
        Spawn();
    }

    private void SetState(ServiceMode mode, string reason)
    {
        Mode = mode;
        DownReason = reason;
        StateChanged?.Invoke();
    }

    private static void AppendLog(string path, string? line)
    {
        if (line == null) return;
        try { File.AppendAllText(path, line + Environment.NewLine); } catch { }
    }

    public static string? FindNodeBinary()
    {
        var candidates = new List<string>();
        var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_NODE");
        if (!string.IsNullOrWhiteSpace(env)) candidates.Add(env);
        candidates.Add(Path.Combine(AppContext.BaseDirectory, "runtime", "node.exe"));
        candidates.Add(@"C:\Program Files\nodejs\node.exe");
        var pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var dir in pathEnv.Split(';', StringSplitOptions.RemoveEmptyEntries))
            candidates.Add(Path.Combine(dir.Trim(), "node.exe"));
        return candidates.FirstOrDefault(File.Exists);
    }

    public static string? FindServiceScript()
    {
        var candidates = new List<string>();
        var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_HOME");
        if (!string.IsNullOrWhiteSpace(env)) candidates.Add(Path.Combine(env, "bin", "openskydive.js"));
        if (!string.IsNullOrWhiteSpace(AppPrefs.Shared.ServiceHome))
            candidates.Add(Path.Combine(AppPrefs.Shared.ServiceHome, "bin", "openskydive.js"));
        candidates.Add(Path.Combine(AppContext.BaseDirectory, "service", "bin", "openskydive.js"));

        // Dev checkout fallback: walk up from executable directory.
        var dir = AppContext.BaseDirectory;
        for (var i = 0; i < 6 && !string.IsNullOrEmpty(dir); i++)
        {
            candidates.Add(Path.Combine(dir, "bin", "openskydive.js"));
            dir = Path.GetDirectoryName(dir);
        }
        return candidates.FirstOrDefault(File.Exists);
    }

    public void Dispose()
    {
        _cts.Cancel();
        StopOwnedService();
        _http.Dispose();
        _cts.Dispose();
    }
}
