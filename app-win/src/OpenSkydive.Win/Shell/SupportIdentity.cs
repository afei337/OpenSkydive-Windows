using System.Net.Http;
using System.Text.Json;

namespace OpenSkydive.Win.Shell;

public sealed record SupportIdentity(string UserId, string Token, double? ExpiresAt)
{
    public bool IsFresh => ExpiresAt == null || (ExpiresAt.Value - DateTimeOffset.UtcNow.ToUnixTimeSeconds()) > 60;

    public static async Task<SupportIdentity?> FetchAsync(int port, CancellationToken ct = default)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(4) };
            using var resp = await http.GetAsync($"http://127.0.0.1:{port}/account/support-identity", ct);
            if (!resp.IsSuccessStatusCode) return null;
            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(ct));
            var root = doc.RootElement;

            var userId = ReadStringOrNumber(root, "user_id") ?? ReadStringOrNumber(root, "userId");
            var token = ReadStringOrNumber(root, "token");
            if (string.IsNullOrWhiteSpace(userId) || string.IsNullOrWhiteSpace(token)) return null;

            double? exp = null;
            if (root.TryGetProperty("expires_at", out var e1) && e1.TryGetDouble(out var v1)) exp = v1;
            else if (root.TryGetProperty("expiresAt", out var e2) && e2.TryGetDouble(out var v2)) exp = v2;
            return new SupportIdentity(userId, token, exp);
        }
        catch { return null; }
    }

    private static string? ReadStringOrNumber(JsonElement obj, string name)
    {
        if (!obj.TryGetProperty(name, out var prop)) return null;
        return prop.ValueKind switch
        {
            JsonValueKind.String => prop.GetString(),
            JsonValueKind.Number => prop.GetRawText(),
            _ => null
        };
    }
}
