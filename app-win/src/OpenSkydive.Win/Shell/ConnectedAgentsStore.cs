using System.Globalization;

namespace OpenSkydive.Win.Shell;

public sealed class AgentUsage
{
    public string Client { get; set; } = "";
    public int Calls { get; set; }
    public int Failures { get; set; }
    public string LastSeen { get; set; } = "";
    public string LastCall { get; set; } = "";
    public string Unit { get; set; } = "calls";
}

/// <summary>
/// Reads %LOCALAPPDATA%\OpenSkydive\openskydive.log to summarize MCP clients and built-in runs,
/// and locates the Antigravity CLI (the default Windows command bar decider).
/// </summary>
public static class ConnectedAgentsStore
{
    public static string LogPath => Path.Combine(AppPrefs.StateDir, "openskydive.log");

    public static string? FindAntigravityBinary()
    {
        var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_AGY_BIN");
        if (!string.IsNullOrWhiteSpace(env) && File.Exists(env)) return env;
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var std = Path.Combine(local, "agy", "bin", "agy.exe");
        if (File.Exists(std)) return std;
        var pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var dir in pathEnv.Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var candidate = Path.Combine(dir.Trim(), "agy.exe");
            if (File.Exists(candidate)) return candidate;
        }
        return null;
    }

    public static List<AgentUsage> Load()
    {
        if (!File.Exists(LogPath)) return [];
        try
        {
            using var fs = new FileStream(LogPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            if (fs.Length > 2_000_000) fs.Seek(-2_000_000, SeekOrigin.End);
            using var reader = new StreamReader(fs);
            return Parse(reader.ReadToEnd());
        }
        catch { return []; }
    }

    public static List<AgentUsage> Parse(string text)
    {
        var byClient = new Dictionary<string, AgentUsage>(StringComparer.Ordinal);
        var builtInRuns = new Dictionary<string, bool>(StringComparer.Ordinal);
        var builtIn = new AgentUsage { Client = Loc.T("Agents_BuiltIn") };

        foreach (var rawLine in text.Split('\n'))
        {
            var line = rawLine.TrimEnd('\r');
            var f = line.Split(' ', 7, StringSplitOptions.RemoveEmptyEntries);
            if (f.Length >= 5 && f[2] == "agent")
            {
                builtInRuns.TryAdd(f[3], true);
                if (f[4] == "status" && f.Length >= 6 && (f[5] == "error" || f[5] == "stopped"))
                    builtInRuns[f[3]] = false;
                builtIn.LastSeen = f[0];
                continue;
            }
            if (f.Length < 6 || (f[3] != "observe" && f[3] != "act")) continue;
            var client = f[2] == "unknown" ? Loc.T("Agents_Unnamed") : f[2];
            if (!byClient.TryGetValue(client, out var u))
                byClient[client] = u = new AgentUsage { Client = client };
            u.Calls++;
            if (line.Contains("ok=false", StringComparison.Ordinal) || f[4] == "error") u.Failures++;
            u.LastSeen = f[0];
            u.LastCall = $"{f[3]} {f[4]}";
        }

        if (builtInRuns.Count > 0)
        {
            builtIn.Calls = builtInRuns.Count;
            builtIn.Failures = builtInRuns.Values.Count(ok => !ok);
            builtIn.LastCall = "run";
            builtIn.Unit = "runs";
            byClient[builtIn.Client] = builtIn;
        }

        return byClient.Values.OrderByDescending(u => u.LastSeen, StringComparer.Ordinal).ToList();
    }

    public static string DisplayTime(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return "—";
        if (DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var dto))
            return dto.ToLocalTime().ToString("g", CultureInfo.CurrentCulture);
        return iso;
    }
}
