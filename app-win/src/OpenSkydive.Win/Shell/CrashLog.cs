using System.Diagnostics;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Records why the app ended in %LOCALAPPDATA%\OpenSkydive\crash.log: unhandled exceptions from XAML, the thread
/// pool and unobserved tasks, and every process exit with the last reason the shell noted (a quit from the tray,
/// or none). An exit with no reason and no exception before it is the silent exit to look for.
/// </summary>
public static class CrashLog
{
    static string reason = "";
    static bool installed;

    public static string FilePath => Path.Combine(AppPrefs.StateDir, "crash.log");

    public static void Install(Microsoft.UI.Xaml.Application app)
    {
        if (installed) return;
        installed = true;
        app.UnhandledException += (_, e) => Write("xaml-unhandled", e.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Write("unhandled", e.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, e) => { Write("unobserved-task", e.Exception); e.SetObserved(); };
        AppDomain.CurrentDomain.ProcessExit += (_, _) =>
            Write($"exit code {Environment.ExitCode}{(reason.Length > 0 ? " · " + reason : " · no quit requested")}", null);
        Write($"start pid {Environment.ProcessId}", null);
    }

    /// <summary>Notes why the app is about to end, for the exit line.</summary>
    public static void Note(string why) => reason = why;

    public static void Write(string what, Exception? ex)
    {
        try
        {
            Directory.CreateDirectory(AppPrefs.StateDir);
            var line = $"{DateTime.Now:O} [{Process.GetCurrentProcess().Id}] {what}";
            if (ex is not null) line += Environment.NewLine + ex;
            File.AppendAllText(FilePath, line + Environment.NewLine);
        }
        catch { }
    }
}
