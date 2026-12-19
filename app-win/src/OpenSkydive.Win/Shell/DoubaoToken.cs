using Windows.Security.Credentials;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// The Doubao Access Token in Windows Credential Manager (the macOS app keeps it in the Keychain), under the App ID;
/// never in app-settings.json.
/// </summary>
public static class DoubaoToken
{
    const string Resource = "OpenSkydive Doubao ASR";
    const string ApiKeyAccount = "api-key";
    static readonly Dictionary<string, bool> ready = [];

    /// <summary>Credential Manager account name: the trimmed App ID, or a fixed slot when using a new-console API Key alone.</summary>
    public static string AccountKey(string appId) =>
        string.IsNullOrWhiteSpace(appId) ? ApiKeyAccount : appId.Trim();

    /// <summary>Whether this App ID (or the blank-App-ID API Key slot) has a saved key; cached, since the command bar asks on every redraw.</summary>
    public static bool IsReady(string appId)
    {
        var key = AccountKey(appId);
        if (!ready.TryGetValue(key, out var ok)) ready[key] = ok = Read(appId) is not null;
        return ok;
    }

    public static string? Read(string appId)
    {
        try
        {
            var c = new PasswordVault().Retrieve(Resource, AccountKey(appId));
            c.RetrievePassword();
            return string.IsNullOrEmpty(c.Password) ? null : c.Password;
        }
        catch { return null; }
    }

    public static void Save(string token, string appId)
    {
        if (string.IsNullOrWhiteSpace(token)) return;
        try { new PasswordVault().Add(new PasswordCredential(Resource, AccountKey(appId), token.Trim())); } catch { }
        ready.Clear();
    }

    /// <summary>Saved credentials (new-console API Key with blank/non-numeric App ID, or legacy App ID + Access Token), else null.</summary>
    public static global::OpenSkydive.CommandBar.DoubaoAsr.Credentials? Credentials(string appId) =>
        Read(appId) is { } token ? new global::OpenSkydive.CommandBar.DoubaoAsr.Credentials(appId.Trim(), token) : null;
}
