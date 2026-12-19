using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace OpenSkydive.Win.Shell;

public sealed class RequirementsReport
{
    public bool HelperFound { get; set; }
    public string HelperPath { get; set; } = "";
    public bool HelperAnswers { get; set; }
    public string HelperVersion { get; set; } = "";
    public bool InteractiveSession { get; set; }
    public int SessionId { get; set; }
    public bool NormalIntegrity { get; set; }
    public string IntegrityLevel { get; set; } = "unknown";
    public bool AntigravityFound { get; set; }
    public string AntigravityPath { get; set; } = "";

    public bool AllReady => HelperFound && InteractiveSession && NormalIntegrity;
}

/// <summary>
/// Checks Windows runtime requirements (no TCC on Windows): native helper presence and pipe health,
/// interactive desktop session, normal (medium) integrity level, and Antigravity CLI availability.
/// </summary>
public static class RequirementsChecker
{
    public static async Task<RequirementsReport> CheckAsync(CancellationToken ct = default)
    {
        var report = new RequirementsReport();
        var helper = FindHelper();
        report.HelperFound = helper != null;
        report.HelperPath = helper ?? "";

        var agy = ConnectedAgentsStore.FindAntigravityBinary();
        report.AntigravityFound = agy != null;
        report.AntigravityPath = agy ?? "";

        var pipeHealth = await ProbeHelperPipeAsync(ct);
        if (pipeHealth != null)
        {
            report.HelperAnswers = true;
            report.HelperVersion = pipeHealth.Version ?? "";
            report.InteractiveSession = pipeHealth.Interactive;
            report.SessionId = pipeHealth.Session;
            report.IntegrityLevel = pipeHealth.Integrity ?? "unknown";
            report.NormalIntegrity = string.Equals(report.IntegrityLevel, "medium", StringComparison.OrdinalIgnoreCase);
            return report;
        }

        // Fall back to checking the current desktop app's own session & integrity when helper isn't running yet.
        report.SessionId = GetCurrentSessionId();
        report.InteractiveSession = report.SessionId > 0;
        report.IntegrityLevel = GetCurrentIntegrityLevel();
        report.NormalIntegrity = report.IntegrityLevel == "medium";
        return report;
    }

    public static string? FindHelper()
    {
        var candidates = new List<string>();
        var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_NATIVE_APP");
        if (!string.IsNullOrWhiteSpace(env)) candidates.Add(env);

        var script = ServiceSupervisor.FindServiceScript();
        if (!string.IsNullOrEmpty(script))
        {
            var repoRoot = Path.GetDirectoryName(Path.GetDirectoryName(script));
            if (!string.IsNullOrEmpty(repoRoot))
                candidates.Add(Path.Combine(repoRoot, "native-win", "target", "release", "openskydive-native.exe"));
        }

        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        candidates.Add(Path.Combine(local, "Programs", "OpenSkydive", "openskydive-native.exe"));
        candidates.Add(Path.Combine(AppContext.BaseDirectory, "openskydive-native.exe"));
        return candidates.FirstOrDefault(File.Exists);
    }

    private sealed class HelperHealthDto
    {
        public bool Ok { get; set; }
        public string? Version { get; set; }
        public int Session { get; set; }
        public bool Interactive { get; set; }
        public string? Integrity { get; set; }
    }

    private static async Task<HelperHealthDto?> ProbeHelperPipeAsync(CancellationToken ct)
    {
        var pipeName = $"openskydive-native-{Environment.UserName}";
        try
        {
            using var pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
            await pipe.ConnectAsync(500, ct);
            var req = Encoding.UTF8.GetBytes("{\"id\":1,\"op\":\"health\"}\n");
            await pipe.WriteAsync(req, ct);
            await pipe.FlushAsync(ct);
            using var reader = new StreamReader(pipe, Encoding.UTF8, leaveOpen: true);
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(1000);
            var line = await reader.ReadLineAsync(timeoutCts.Token);
            if (string.IsNullOrWhiteSpace(line)) return null;
            var dto = JsonSerializer.Deserialize<HelperHealthDto>(line, new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            return dto?.Ok == true ? dto : null;
        }
        catch { return null; }
    }

    private static int GetCurrentSessionId()
    {
        return ProcessIdToSessionId((uint)Environment.ProcessId, out var sid) ? (int)sid : 0;
    }

    private static string GetCurrentIntegrityLevel()
    {
        if (!OpenProcessToken(GetCurrentProcess(), 0x0008 /* TOKEN_QUERY */, out var token))
            return "unknown";
        try
        {
            GetTokenInformation(token, 25 /* TokenIntegrityLevel */, 0, 0, out var len);
            if (len == 0) return "unknown";
            var buf = Marshal.AllocHGlobal((int)len);
            try
            {
                if (!GetTokenInformation(token, 25, buf, len, out _)) return "unknown";
                var sidPtr = Marshal.ReadIntPtr(buf);
                var subAuthCount = Marshal.ReadByte(GetSidSubAuthorityCount(sidPtr));
                var rid = (uint)Marshal.ReadInt32(GetSidSubAuthority(sidPtr, (uint)(subAuthCount - 1)));
                return rid switch
                {
                    < 0x2000 => "low",
                    < 0x3000 => "medium",
                    < 0x4000 => "high",
                    _ => "system"
                };
            }
            finally { Marshal.FreeHGlobal(buf); }
        }
        finally { CloseHandle(token); }
    }

    [DllImport("kernel32.dll")] private static extern bool ProcessIdToSessionId(uint pid, out uint sessionId);
    [DllImport("kernel32.dll")] private static extern nint GetCurrentProcess();
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(nint handle);
    [DllImport("advapi32.dll", SetLastError = true)] private static extern bool OpenProcessToken(nint proc, uint access, out nint token);
    [DllImport("advapi32.dll", SetLastError = true)] private static extern bool GetTokenInformation(nint token, int infoClass, nint buf, uint len, out uint retLen);
    [DllImport("advapi32.dll")] private static extern nint GetSidSubAuthorityCount(nint sid);
    [DllImport("advapi32.dll")] private static extern nint GetSidSubAuthority(nint sid, uint subAuthority);
}
