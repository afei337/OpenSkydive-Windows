using System.Diagnostics;
using System.Runtime.InteropServices;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// A Windows job object that kills the service the app started (and the helpers it spawned) when the app's
/// process ends for any reason: a quit, a crash, Task Manager, or a fail-fast that skips every managed handler.
/// The handle is held for the life of the process and closed only by the system at exit.
/// </summary>
internal static class ChildJob
{
    const int JobObjectExtendedLimitInformation = 9;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimits
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public nuint MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public nuint Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IoCounters { public ulong R, W, O, RB, WB, OB; }

    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimits
    {
        public BasicLimits Basic;
        public IoCounters Io;
        public nuint ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", SetLastError = true)] static extern nint CreateJobObject(nint attrs, string? name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(nint job, int cls, ref ExtendedLimits info, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(nint job, nint process);

    static readonly Lazy<nint> Job = new(Create);

    static nint Create()
    {
        var job = CreateJobObject(0, null);
        if (job == 0) return 0;
        var info = new ExtendedLimits { Basic = new BasicLimits { LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE } };
        return SetInformationJobObject(job, JobObjectExtendedLimitInformation, ref info, Marshal.SizeOf<ExtendedLimits>()) ? job : 0;
    }

    /// <summary>Puts <paramref name="proc"/> in the job; its later children join it too.</summary>
    public static void Adopt(Process proc)
    {
        try
        {
            var job = Job.Value;
            if (job == 0 || !AssignProcessToJobObject(job, proc.Handle))
                CrashLog.Write($"service pid {proc.Id} not in kill-on-close job (error {Marshal.GetLastWin32Error()})", null);
        }
        catch (Exception ex) { CrashLog.Write("service job", ex); }
    }
}
