using System.Net.Http;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;

namespace OpenSkydive.CommandBar;

public readonly record struct ScreenPoint(double X, double Y);

public abstract record AgentEvent(string? RunId)
{
    public sealed record Status(string? RunId, string State, string? Message) : AgentEvent(RunId);
    public sealed record Step(string? RunId, string? AgentId, string? Agent, string? App, string? Action, string? Label, ScreenPoint? Point) : AgentEvent(RunId);
    public sealed record Text(string? RunId, string Delta) : AgentEvent(RunId);
    public sealed record Final(string? RunId, bool Ok, string Result) : AgentEvent(RunId);
}

public readonly record struct AgentStartResult(bool Started, string Value);
public readonly record struct IntentVerdict(bool Instruction, string Reason, string? Text);

/// <summary>HTTP and SSE client for the local OpenSkydive service (<c>127.0.0.1:18790</c>).</summary>
public sealed class AgentClient
{
    static readonly HttpClient SharedHttp = new() { Timeout = Timeout.InfiniteTimeSpan };
    readonly Uri baseUri;

    public AgentClient(string baseUrl = "http://127.0.0.1:18790")
    {
        baseUri = new Uri(baseUrl.EndsWith('/') ? baseUrl : baseUrl + "/");
    }

    public async Task<HealthStatus?> HealthAsync(CancellationToken ct = default)
    {
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(TimeSpan.FromSeconds(3));
            using var resp = await SharedHttp.GetAsync(new Uri(baseUri, "health"), cts.Token);
            if (!resp.IsSuccessStatusCode) return null;
            var json = await resp.Content.ReadAsStringAsync(cts.Token);
            return JsonSerializer.Deserialize<HealthStatus>(json);
        }
        catch { return null; }
    }

    public async Task<AgentStartResult> RunAsync(string instruction, Dictionary<string, object?>? context = null, string? thread = null)
    {
        var body = new Dictionary<string, object?> { ["instruction"] = instruction };
        if (context is not null) body["context"] = context;
        if (thread is not null) body["thread"] = thread;
        try
        {
            var (status, doc) = await PostAsync("agent", body, TimeSpan.FromSeconds(10));
            if (status == 404) return new(false, "the agent loop is not in this service yet");
            if (status is < 200 or >= 300) return new(false, $"HTTP {status}");
            var id = GetString(doc, "run_id") ?? GetString(doc, "id") ?? "run";
            return new(true, id);
        }
        catch (Exception ex) { return new(false, ex.Message); }
    }

    public async Task<string?> SteerAsync(string? runId, string text, Dictionary<string, object?>? context = null)
    {
        var body = new Dictionary<string, object?> { ["text"] = text };
        if (runId is not null) body["run_id"] = runId;
        if (context is not null) body["context"] = context;
        try
        {
            var (status, doc) = await PostAsync("agent/steer", body, TimeSpan.FromSeconds(10));
            return status is >= 200 and < 300 ? GetString(doc, "run_id") : null;
        }
        catch { return null; }
    }

    public async Task<IntentVerdict?> IntentAsync(string text, bool rewrite = false, IReadOnlyList<string>? vocabulary = null, int timeoutSeconds = 10)
    {
        var body = new Dictionary<string, object?>
        {
            ["text"] = text,
            ["rewrite"] = rewrite,
            ["vocabulary"] = vocabulary ?? [],
        };
        try
        {
            var (status, doc) = await PostAsync("agent/intent", body, TimeSpan.FromSeconds(timeoutSeconds));
            if (status is < 200 or >= 300 || !doc.RootElement.TryGetProperty("instruction", out var inst) || inst.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                return new(true, $"HTTP {status}", null);
            return new(inst.GetBoolean(), GetString(doc, "reason") ?? "", GetString(doc, "text"));
        }
        catch { return null; }
    }

    public async Task StopAsync(string? runId)
    {
        try
        {
            var body = runId is null ? new Dictionary<string, object?>() : new Dictionary<string, object?> { ["run_id"] = runId };
            await PostAsync("agent/stop", body, TimeSpan.FromSeconds(5));
        }
        catch { }
    }

    public async Task SetDeciderAsync(Dictionary<string, object?> body)
    {
        try { await PostAsync("agent/decider", body, TimeSpan.FromSeconds(5)); }
        catch { }
    }

    public async IAsyncEnumerable<AgentEvent> EventsAsync([EnumeratorCancellation] CancellationToken ct)
    {
        string? lastEventId = null;
        while (!ct.IsCancellationRequested)
        {
            HttpResponseMessage? resp = null;
            Stream? stream = null;
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, new Uri(baseUri, "events"));
                req.Headers.Accept.ParseAdd("text/event-stream");
                if (!string.IsNullOrEmpty(lastEventId)) req.Headers.TryAddWithoutValidation("Last-Event-ID", lastEventId);
                resp = await SharedHttp.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
                if (resp.IsSuccessStatusCode)
                    stream = await resp.Content.ReadAsStreamAsync(ct);
            }
            catch { }

            if (stream is not null)
            {
                using var reader = new StreamReader(stream, Encoding.UTF8);
                while (!ct.IsCancellationRequested)
                {
                    string? line;
                    try { line = await reader.ReadLineAsync(ct); }
                    catch { break; }
                    if (line is null) break;
                    if (line.StartsWith("id:", StringComparison.Ordinal)) { lastEventId = line[3..].Trim(); continue; }
                    if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
                    var ev = DecodeEvent(line[5..].Trim());
                    if (ev is not null) yield return ev;
                }
                stream.Dispose();
            }
            resp?.Dispose();

            try { await Task.Delay(TimeSpan.FromSeconds(3), ct); }
            catch (OperationCanceledException) { yield break; }
        }
    }

    public static AgentEvent? DecodeEvent(string payload)
    {
        try
        {
            using var doc = JsonDocument.Parse(payload);
            var root = doc.RootElement;
            if (!root.TryGetProperty("type", out var tProp) || tProp.ValueKind != JsonValueKind.String) return null;
            var type = tProp.GetString();
            var run = GetString(root, "run_id") ?? GetString(root, "run");
            return type switch
            {
                "status" => new AgentEvent.Status(run, GetString(root, "state") ?? GetString(root, "status") ?? "", GetString(root, "message")),
                "step" => DecodeStep(root, run),
                "text" or "delta" => new AgentEvent.Text(run, GetString(root, "delta") ?? GetString(root, "text") ?? ""),
                "final" or "done" or "answer" => new AgentEvent.Final(run, GetBool(root, "ok", true), GetString(root, "text") ?? GetString(root, "answer") ?? ""),
                _ => null,
            };
        }
        catch { return null; }
    }

    static AgentEvent.Step DecodeStep(JsonElement root, string? run)
    {
        var agent = GetString(root, "agent") ?? GetString(root, "client");
        var agentId = GetString(root, "agent_id") ?? agent ?? run;
        var action = GetString(root, "action") ?? GetString(root, "tool");
        var label = GetString(root, "label") ?? GetString(root, "description");
        return new AgentEvent.Step(run, agentId, agent, GetString(root, "app"), action, label, ParsePoint(root));
    }

    static ScreenPoint? ParsePoint(JsonElement o)
    {
        if (o.TryGetProperty("point", out var p) && p.ValueKind == JsonValueKind.Array && p.GetArrayLength() == 2)
            if (p[0].TryGetDouble(out var px) && p[1].TryGetDouble(out var py)) return new(px, py);
        if (o.TryGetProperty("x", out var x) && o.TryGetProperty("y", out var y) && x.TryGetDouble(out var vx) && y.TryGetDouble(out var vy))
            return new(vx, vy);
        if (o.TryGetProperty("target", out var target) && target.ValueKind == JsonValueKind.Object)
            return ParsePoint(target);
        if (o.TryGetProperty("window_frame", out var wf) && wf.ValueKind == JsonValueKind.Object
            && wf.TryGetProperty("x", out var fx) && wf.TryGetProperty("y", out var fy)
            && wf.TryGetProperty("width", out var fw) && wf.TryGetProperty("height", out var fh)
            && fx.TryGetDouble(out var rx) && fy.TryGetDouble(out var ry) && fw.TryGetDouble(out var rw) && fh.TryGetDouble(out var rh))
            return new(rx + rw / 2, ry + rh / 2);
        return null;
    }

    async Task<(int Status, JsonDocument Doc)> PostAsync(string path, Dictionary<string, object?> body, TimeSpan timeout)
    {
        using var cts = new CancellationTokenSource(timeout);
        var json = JsonSerializer.Serialize(body);
        using var content = new StringContent(json, Encoding.UTF8, "application/json");
        using var resp = await SharedHttp.PostAsync(new Uri(baseUri, path), content, cts.Token);
        var text = await resp.Content.ReadAsStringAsync(cts.Token);
        JsonDocument doc;
        try { doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(text) ? "{}" : text); }
        catch { doc = JsonDocument.Parse("{}"); }
        return ((int)resp.StatusCode, doc);
    }

    static string? GetString(JsonDocument doc, string key) => GetString(doc.RootElement, key);
    static string? GetString(JsonElement el, string key) =>
        el.TryGetProperty(key, out var p) && p.ValueKind == JsonValueKind.String ? p.GetString() : null;
    static bool GetBool(JsonElement el, string key, bool fallback) =>
        el.TryGetProperty(key, out var p) && p.ValueKind is JsonValueKind.True or JsonValueKind.False ? p.GetBoolean() : fallback;
}
