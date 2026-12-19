using System.Net.WebSockets;
using System.Text;
using System.Text.Json;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Streaming speech recognition with a local model the service runs (sherpa-onnx, Settings &gt; Voice): no audio
/// leaves this PC. Mirrors the macOS LocalASR.swift: 16 kHz mono Float32 LE samples go to
/// ws://127.0.0.1:&lt;port&gt;/voice/stream?model=&lt;id&gt;, 100 ms per frame, then the text "Done". The service answers
/// {text, segment, is_final, is_eof}: the segment in progress as a partial, the whole segment at a pause
/// (is_final), and is_eof after "Done". Same callbacks as <see cref="DoubaoAsr"/>: each final segment is an utterance.
/// </summary>
public sealed class LocalAsr : IDisposable
{
    const int ChunkSamples = 1600; // 100 ms at 16 kHz

    readonly ClientWebSocket ws = new();
    readonly CancellationTokenSource cts = new();
    readonly SemaphoreSlim sendLock = new(1, 1);
    readonly TaskCompletionSource connected = new(TaskCreationOptions.RunContinuationsAsynchronously);
    readonly List<float> pending = [];
    readonly Action<string> onPartial, onUtterance, onError;
    readonly Action onFinished;
    volatile bool finished, over;
    int lastSegment = -1;
    /// <summary>Mars Voice: errors read "Mars Voice: …" with the service's words looked up; null for a local model.</summary>
    readonly string? label;

    /// <summary>Callbacks arrive on a background thread. <paramref name="query"/>: more parameters for the service
    /// (Mars Voice: locale and phrases); <paramref name="label"/>: what errors are prefixed with (Mars Voice).</summary>
    public LocalAsr(string serviceUrl, string model, Action<string> onPartial, Action<string> onUtterance,
        Action onFinished, Action<string> onError, IReadOnlyDictionary<string, string>? query = null, string? label = null)
    {
        this.label = label;
        this.onPartial = onPartial;
        this.onUtterance = onUtterance;
        this.onFinished = onFinished;
        this.onError = onError;
        var b = new UriBuilder(serviceUrl) { Path = "/voice/stream", Query = BuildQuery(model, query) };
        b.Scheme = b.Scheme == "https" ? "wss" : "ws";
        ws.Options.KeepAliveInterval = TimeSpan.Zero;
        _ = RunAsync(b.Uri);
    }

    static string BuildQuery(string model, IReadOnlyDictionary<string, string>? extra) =>
        string.Join("&", new[] { "model=" + Uri.EscapeDataString(model) }.Concat((extra ?? new Dictionary<string, string>())
            .Where(p => p.Value.Length > 0).OrderBy(p => p.Key, StringComparer.Ordinal)
            .Select(p => Uri.EscapeDataString(p.Key) + "=" + Uri.EscapeDataString(p.Value))));

    async Task RunAsync(Uri uri)
    {
        try
        {
            await ws.ConnectAsync(uri, cts.Token);
            connected.TrySetResult();
            await ReceiveLoopAsync();
        }
        catch (Exception ex)
        {
            connected.TrySetResult();
            Fail(ex.Message);
        }
    }

    /// <summary>16 kHz mono s16le PCM from <see cref="MicCapture"/>; sent once the socket is open, so the start is never lost.</summary>
    public void AppendPcm(byte[] pcm)
    {
        if (finished) return;
        var samples = new float[pcm.Length / 2];
        for (var i = 0; i < samples.Length; i++) samples[i] = BitConverter.ToInt16(pcm, i * 2) / 32768f;
        _ = Task.Run(async () =>
        {
            await connected.Task;
            await sendLock.WaitAsync();
            try
            {
                if (finished) return;
                pending.AddRange(samples);
                while (pending.Count >= ChunkSamples)
                {
                    var chunk = pending.GetRange(0, ChunkSamples).ToArray();
                    pending.RemoveRange(0, ChunkSamples);
                    await SendSamplesAsync(chunk);
                }
            }
            catch (Exception ex) { Fail(ex.Message); }
            finally { sendLock.Release(); }
        });
    }

    /// <summary>Sends the rest of the audio and "Done"; the last segment and is_eof follow.</summary>
    public void Finish()
    {
        _ = Task.Run(async () =>
        {
            await connected.Task;
            await sendLock.WaitAsync();
            try
            {
                if (finished) return;
                finished = true;
                if (pending.Count > 0) await SendSamplesAsync([.. pending]);
                pending.Clear();
                if (ws.State == WebSocketState.Open)
                    await ws.SendAsync(Encoding.UTF8.GetBytes("Done"), WebSocketMessageType.Text, true, cts.Token);
            }
            catch (Exception ex) { Fail(ex.Message); }
            finally { sendLock.Release(); }
        });
    }

    async Task SendSamplesAsync(float[] samples)
    {
        if (ws.State != WebSocketState.Open) return;
        var bytes = new byte[samples.Length * 4];
        Buffer.BlockCopy(samples, 0, bytes, 0, bytes.Length); // little-endian on every Windows PC
        await ws.SendAsync(bytes, WebSocketMessageType.Binary, true, cts.Token);
    }

    async Task ReceiveLoopAsync()
    {
        var buf = new byte[16384];
        using var msg = new MemoryStream();
        while (ws.State == WebSocketState.Open && !cts.IsCancellationRequested)
        {
            msg.SetLength(0);
            WebSocketReceiveResult r;
            do
            {
                r = await ws.ReceiveAsync(buf, cts.Token);
                if (r.MessageType == WebSocketMessageType.Close)
                {
                    if (!over) Fail("the service closed the stream");
                    return;
                }
                msg.Write(buf, 0, r.Count);
            } while (!r.EndOfMessage);
            if (r.MessageType == WebSocketMessageType.Text && !Handle(Encoding.UTF8.GetString(msg.ToArray()))) return;
        }
    }

    /// <summary>Returns false once the stream is over (is_eof or an error).</summary>
    bool Handle(string message)
    {
        JsonElement root;
        try { root = JsonDocument.Parse(message).RootElement; } catch { return true; }
        if (root.TryGetProperty("error", out var err) && err.ValueKind == JsonValueKind.String)
        {
            Fail(err.GetString() ?? "error", fromService: true);
            return false;
        }
        var text = (root.TryGetProperty("text", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() ?? "" : "").Trim();
        var segment = root.TryGetProperty("segment", out var s) && s.TryGetInt32(out var n) ? n : 0;
        var isFinal = root.TryGetProperty("is_final", out var f) && f.ValueKind == JsonValueKind.True;
        var isEof = root.TryGetProperty("is_eof", out var e) && e.ValueKind == JsonValueKind.True;
        if (isFinal)
        {
            if (text.Length > 0 && (segment != lastSegment || !isEof))
            {
                lastSegment = segment;
                onUtterance(text);
            }
            if (isEof) { over = true; onFinished(); return false; }
            onPartial("");
        }
        else onPartial(text);
        return true;
    }

    void Fail(string message, bool fromService = false)
    {
        if (over || cts.IsCancellationRequested) return;
        over = true;
        if (label is null) onError(OpenSkydive.Win.Shell.Loc.Format("Voice_LocalError", message));
        else onError(OpenSkydive.Win.Shell.Loc.Format("Voice_PrefixedError", label,
            fromService ? OpenSkydive.Win.Shell.Loc.Runtime(message) : message));
    }

    public void Cancel()
    {
        finished = true;
        over = true;
        cts.Cancel();
        try { ws.Abort(); } catch { }
    }

    public void Dispose()
    {
        Cancel();
        ws.Dispose();
    }
}
