using System.Text.Json;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// App-only preferences stored in %LOCALAPPDATA%\OpenSkydive\app-settings.json.
/// Shared service/model settings live in ConfigStore (%APPDATA%\OpenSkydive\config.json).
/// </summary>
public sealed class AppPrefs
{
    public static AppPrefs Shared { get; } = Load();

    private static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = true };

    public event Action? Changed;

    public int StoredServicePort { get; set; } = 18790;
    public string ServiceHome { get; set; } = "";
    public bool StartAtLogin { get; set; }
    public bool OnboardingDone { get; set; }
    public string LastSeenWhatsNewVersion { get; set; } = "";
    public string Language { get; set; } = "";
    public string LauncherHotkey { get; set; } = "Ctrl+Space";
    public string StopHotkey { get; set; } = "Ctrl+Alt+Esc";
    public string VoiceKey { get; set; } = "LeftCtrl";
    public bool ListenOnOpen { get; set; }
    public double HudScale { get; set; } = 1.0;
    public string SpeechEngine { get; set; } = "windows";
    public string SpeechLanguage { get; set; } = "";
    public string DoubaoAppId { get; set; } = "";
    public string Vocabulary { get; set; } = "";
    public bool VoiceRewrite { get; set; } = true;
    /// <summary>Mars Voice was picked once for this PC (MarsVoice): a later pick of the user's stands.</summary>
    public bool MarsVoiceOffered { get; set; }
    /// <summary>The last account answer (MarsVoice), so a take right after launch already uses Mars Voice.</summary>
    public bool MarsVoiceAvailable { get; set; }

    public int ServicePort
    {
        get
        {
            var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_PORT");
            if (int.TryParse(env, out var p) && p > 0) return p;
            return StoredServicePort > 0 ? StoredServicePort : 18790;
        }
    }

    public static string StateDir
    {
        get
        {
            var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_LOG_DIR");
            if (!string.IsNullOrWhiteSpace(env)) return env;
            var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return Path.Combine(local, "OpenSkydive");
        }
    }

    public static string PrefsPath => Path.Combine(StateDir, "app-settings.json");

    public static double ClampScale(double value) => Math.Round(Math.Clamp(value, 0.7, 1.6), 2);

    public void Save()
    {
        try
        {
            Directory.CreateDirectory(StateDir);
            var tmp = PrefsPath + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(this, JsonOpts));
            File.Move(tmp, PrefsPath, overwrite: true);
        }
        catch { }
        Changed?.Invoke();
    }

    public void RestoreDefaultShortcuts()
    {
        LauncherHotkey = "Ctrl+Space";
        StopHotkey = "Ctrl+Alt+Esc";
        VoiceKey = "LeftCtrl";
        Save();
    }

    private static AppPrefs Load()
    {
        try
        {
            if (File.Exists(PrefsPath))
            {
                var loaded = JsonSerializer.Deserialize<AppPrefs>(File.ReadAllText(PrefsPath));
                if (loaded != null)
                {
                    loaded.HudScale = ClampScale(loaded.HudScale);
                    return loaded;
                }
            }
        }
        catch { }
        // First launch: the installer's "Start OpenSkydive when I sign in" choice (the Run value) is the default, so
        // StartupRegistrar.Apply at launch keeps it instead of removing it.
        return new AppPrefs { StartAtLogin = StartupRegistrar.IsEnabled() };
    }
}
