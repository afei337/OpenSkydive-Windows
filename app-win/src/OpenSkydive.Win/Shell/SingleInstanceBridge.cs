using System.IO.Pipes;
using System.Text;
using System.Text.Json;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Enforces one running instance per user session and forwards activation arguments
/// (protocol links, --show commands) to the primary instance over a named pipe.
/// </summary>
public sealed class SingleInstanceBridge : IDisposable
{
    private readonly string _pipeName;
    private readonly Mutex _mutex;
    private readonly CancellationTokenSource _cts = new();

    public bool IsPrimary { get; }

    public SingleInstanceBridge()
    {
        var user = Sanitize(Environment.UserName);
        _pipeName = $"openskydive-win-activate-{user}";
        _mutex = new Mutex(true, $@"Local\OpenSkydive.Win.SingleInstance.{user}", out var created);
        IsPrimary = created;
    }

    public bool TryForwardToPrimary(string[] args)
    {
        try
        {
            using var client = new NamedPipeClientStream(".", _pipeName, PipeDirection.Out);
            client.Connect(1500);
            var payload = JsonSerializer.Serialize(args) + "\n";
            var bytes = Encoding.UTF8.GetBytes(payload);
            client.Write(bytes, 0, bytes.Length);
            client.Flush();
            return true;
        }
        catch
        {
            return false;
        }
    }

    public void StartListening(Action<string[]> onActivated)
    {
        if (!IsPrimary) return;
        _ = Task.Run(async () =>
        {
            while (!_cts.IsCancellationRequested)
            {
                try
                {
                    using var server = new NamedPipeServerStream(
                        _pipeName, PipeDirection.In, 4, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
                    await server.WaitForConnectionAsync(_cts.Token);
                    using var reader = new StreamReader(server, Encoding.UTF8);
                    var line = await reader.ReadLineAsync(_cts.Token);
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    var forwarded = JsonSerializer.Deserialize<string[]>(line);
                    if (forwarded != null) onActivated(forwarded);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch
                {
                    await Task.Delay(250, _cts.Token).ContinueWith(_ => { });
                }
            }
        });
    }

    public void Dispose()
    {
        _cts.Cancel();
        if (IsPrimary)
        {
            try { _mutex.ReleaseMutex(); } catch { }
        }
        _mutex.Dispose();
        _cts.Dispose();
    }

    private static string Sanitize(string raw)
    {
        var sb = new StringBuilder(raw.Length);
        foreach (var ch in raw)
            sb.Append(char.IsLetterOrDigit(ch) ? char.ToLowerInvariant(ch) : '_');
        return sb.Length > 0 ? sb.ToString() : "user";
    }
}
