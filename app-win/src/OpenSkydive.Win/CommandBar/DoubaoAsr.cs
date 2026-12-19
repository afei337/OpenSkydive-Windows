using System.Buffers.Binary;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Streaming speech recognition with Volcengine Doubao (ASR 2.0 API v3 "sauc"),
/// matching the macOS app's wire protocol: 4-byte header, big-endian payload length, JSON config + 16 kHz s16le PCM.
/// </summary>
public sealed class DoubaoAsr : IDisposable
{
    public sealed record Credentials(string AppId, string Token);

    static readonly Uri Endpoint = new("wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async");
    const string ResourceId = "volc.seedasr.sauc.duration";
    const int ChunkBytes = 6400; // 200 ms of 16 kHz mono s16le

    readonly ClientWebSocket ws = new();
    readonly CancellationTokenSource cts = new();
    readonly MemoryStream pending = new();
    readonly SemaphoreSlim sendLock = new(1, 1);
    readonly Action<string> onPartial, onUtterance, onError;
    readonly Action onFinished;
    volatile bool finished;
    int committedUtterances;

    public DoubaoAsr(Credentials creds, IReadOnlyList<string> hotwords, Action<string> onPartial,
        Action<string> onUtterance, Action onFinished, Action<string> onError)
    {
        this.onPartial = onPartial;
        this.onUtterance = onUtterance;
        this.onFinished = onFinished;
        this.onError = onError;

        foreach (var (name, value) in AuthHeaders(creds))
            ws.Options.SetRequestHeader(name, value);
        _ = ConnectAndRunAsync(hotwords);
    }

    /// <summary>Legacy Volcengine speech console App IDs are all ASCII digits; empty or non-numeric values use API Key auth.</summary>
    public static bool IsLegacyAppId(string appId)
    {
        var trimmed = appId.Trim();
        if (trimmed.Length == 0) return false;
        foreach (var ch in trimmed)
            if (ch is < '0' or > '9') return false;
        return true;
    }

    /// <summary>
    /// WebSocket handshake headers: legacy console App ID + Access Token (X-Api-App-Key / X-Api-Access-Key),
    /// or new console API Key (X-Api-Key + X-Api-Request-Id). Never mixes the two schemes.
    /// </summary>
    public static IReadOnlyList<KeyValuePair<string, string>> AuthHeaders(Credentials creds, string? requestId = null)
    {
        var id = string.IsNullOrEmpty(requestId) ? Guid.NewGuid().ToString() : requestId;
        var appId = creds.AppId.Trim();
        if (IsLegacyAppId(appId))
        {
            return
            [
                new("X-Api-App-Key", appId),
                new("X-Api-Access-Key", creds.Token),
                new("X-Api-Resource-Id", ResourceId),
                new("X-Api-Connect-Id", id),
            ];
        }
        return
        [
            new("X-Api-Key", creds.Token),
            new("X-Api-Resource-Id", ResourceId),
            new("X-Api-Request-Id", id),
            new("X-Api-Connect-Id", id),
        ];
    }

    async Task ConnectAndRunAsync(IReadOnlyList<string> hotwords)
    {
        try
        {
            await ws.ConnectAsync(Endpoint, cts.Token);
            var req = new Dictionary<string, object>
            {
                ["model_name"] = "bigmodel",
                ["enable_itn"] = true,
                ["enable_punc"] = true,
                ["enable_ddc"] = true,
                ["enable_nonstream"] = true,
                ["show_utterances"] = true,
                ["end_window_size"] = 1000,
                ["result_type"] = "full",
            };
            if (hotwords.Count > 0)
            {
                var ctx = JsonSerializer.Serialize(new { hotwords = hotwords.Select(w => new { word = w }).ToArray() });
                req["corpus"] = new Dictionary<string, object> { ["context"] = ctx };
            }
            var cfg = new Dictionary<string, object>
            {
                ["user"] = new Dictionary<string, object> { ["uid"] = "openskydive" },
                ["audio"] = new Dictionary<string, object> { ["format"] = "pcm", ["rate"] = 16000, ["bits"] = 16, ["channel"] = 1 },
                ["request"] = req,
            };
            await SendFrameAsync(type: 1, flags: 0, isJson: true, Encoding.UTF8.GetBytes(JsonSerializer.Serialize(cfg)));
            await ReceiveLoopAsync();
        }
        catch (Exception ex) when (!finished)
        {
            onError($"Doubao: {ex.Message}");
        }
    }

    public void AppendPcm(byte[] pcm)
    {
        if (finished) return;
        _ = Task.Run(async () =>
        {
            await sendLock.WaitAsync();
            try
            {
                if (finished) return;
                pending.Write(pcm, 0, pcm.Length);
                while (pending.Length >= ChunkBytes)
                {
                    var all = pending.ToArray();
                    var chunk = all[..ChunkBytes];
                    pending.SetLength(0);
                    if (all.Length > ChunkBytes) pending.Write(all, ChunkBytes, all.Length - ChunkBytes);
                    await SendFrameAsync(type: 2, flags: 0, isJson: false, chunk);
                }
            }
            finally { sendLock.Release(); }
        });
    }

    public void Finish()
    {
        _ = Task.Run(async () =>
        {
            await sendLock.WaitAsync();
            try
            {
                if (finished) return;
                finished = true;
                var rest = pending.ToArray();
                pending.SetLength(0);
                await SendFrameAsync(type: 2, flags: 2, isJson: false, rest);
            }
            catch { }
            finally { sendLock.Release(); }
        });
    }

    public void Cancel()
    {
        finished = true;
        cts.Cancel();
        try { ws.Abort(); } catch { }
    }

    async Task SendFrameAsync(byte type, byte flags, bool isJson, byte[] payload)
    {
        if (ws.State != WebSocketState.Open) return;
        var frame = new byte[8 + payload.Length];
        frame[0] = 0x11;
        frame[1] = (byte)((type << 4) | flags);
        frame[2] = isJson ? (byte)0x10 : (byte)0x00;
        frame[3] = 0x00;
        BinaryPrimitives.WriteUInt32BigEndian(frame.AsSpan(4, 4), (uint)payload.Length);
        Buffer.BlockCopy(payload, 0, frame, 8, payload.Length);
        await ws.SendAsync(frame, WebSocketMessageType.Binary, true, cts.Token);
    }

    async Task ReceiveLoopAsync()
    {
        var buf = new byte[32768];
        using var msg = new MemoryStream();
        while (ws.State == WebSocketState.Open && !cts.IsCancellationRequested)
        {
            msg.SetLength(0);
            WebSocketReceiveResult r;
            do
            {
                r = await ws.ReceiveAsync(buf, cts.Token);
                if (r.MessageType == WebSocketMessageType.Close) return;
                msg.Write(buf, 0, r.Count);
            } while (!r.EndOfMessage);

            if (r.MessageType == WebSocketMessageType.Binary && !HandlePacket(msg.ToArray()))
                return;
        }
    }

    bool HandlePacket(byte[] b)
    {
        if (b.Length < 8) return true;
        var type = b[1] >> 4;
        var flags = b[1] & 0x0F;
        if (type == 0x0F && b.Length >= 12)
        {
            var code = BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(4, 4));
            var len = (int)BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(8, 4));
            var msg = b.Length >= 12 + len ? Encoding.UTF8.GetString(b, 12, len) : "";
            onError($"Doubao error {code}: {msg}");
            return false;
        }
        if (type != 0x09) return true;
        var offset = (flags & 0x01) != 0 ? 8 : 4;
        if (b.Length < offset + 4) return true;
        var size = (int)BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(offset, 4));
        if (b.Length < offset + 4 + size || (b[2] & 0x0F) != 0) return true;
        var isFinal = (flags & 0x02) != 0;

        try
        {
            using var doc = JsonDocument.Parse(b.AsMemory(offset + 4, size));
            if (doc.RootElement.TryGetProperty("result", out var result))
            {
                if (result.TryGetProperty("utterances", out var utts) && utts.ValueKind == JsonValueKind.Array)
                {
                    var count = utts.GetArrayLength();
                    if (count < committedUtterances) committedUtterances = count;
                    var tail = new List<string>();
                    for (var i = committedUtterances; i < count; i++)
                    {
                        var u = utts[i];
                        var text = u.TryGetProperty("text", out var tp) ? (tp.GetString() ?? "").Trim() : "";
                        var def = u.TryGetProperty("definite", out var dp) && dp.ValueKind == JsonValueKind.True;
                        if (def) { committedUtterances = i + 1; if (text.Length > 0) onUtterance(text); }
                        else if (text.Length > 0) tail.Add(text);
                    }
                    var partial = string.Join(" ", tail);
                    if (isFinal) { if (partial.Length > 0) onUtterance(partial); onPartial(""); onFinished(); }
                    else onPartial(partial);
                }
                else if (result.TryGetProperty("text", out var tp))
                {
                    var text = (tp.GetString() ?? "").Trim();
                    if (isFinal) { if (text.Length > 0 && committedUtterances == 0) onUtterance(text); onPartial(""); onFinished(); }
                    else if (text.Length > 0) onPartial(text);
                }
            }
        }
        catch { }
        return !isFinal;
    }

    public void Dispose()
    {
        Cancel();
        ws.Dispose();
        cts.Dispose();
        sendLock.Dispose();
    }
}
