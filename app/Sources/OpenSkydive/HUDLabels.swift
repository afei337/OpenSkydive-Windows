// Display labels for the command bar's activity line: a friendly agent name from an MCP client id, and a
// short phrase for one executor step.
import AppKit

extension HUDModel {
    static func displayAgent(_ raw: String?) -> String {
        let s = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty || s == "unknown" { return "MCP Agent" }
        let base = s.split(separator: "/", maxSplits: 1).first.map(String.init)?.lowercased() ?? s.lowercased()
        switch base {
        case "claude-code", "claude-code-channel", "claude": return "Claude Code"
        case "codex", "codex-cli", "openai-codex": return "Codex"
        case "grok", "grok-cli": return "Grok"
        case "grok-bot": return "Grok Bot"
        case "workbuddy", "work-buddy": return "WorkBuddy"
        case "doubao", "doubao-work": return "Doubao"
        case "dsh", "dsh-mcp-client", "deepseek-harness": return "DeepSeek"
        case "opencode", "opencode-cli": return "OpenCode"
        case "omp", "omp-coding-agent", "oh-my-pi": return "Oh My Pi"
        case "openclaw", "openclaw-bundle-mcp", "openclaw-mcp": return "OpenClaw"
        case "hermes", "hermes-agent": return "Hermes"
        case "cindy", "cindy-desktop": return "Cindy"
        case "antigravity", "agy": return "Antigravity"
        default: return s
        }
    }

    /// "Click in TextEdit", or the step's own label when it says more than an element index.
    static func describe(action: String?, app: String?, label: String?) -> String {
        let verb = localizedLookup((action ?? "step").replacingOccurrences(of: "_", with: " ").capitalized)
        let shown = label.flatMap { $0.isEmpty || $0.hasPrefix("element ") ? nil : $0 }
        switch (shown, app.map(appName)) {
        case (nil, nil): return verb
        case (nil, let app?): return String(ui: "\(verb) in \(app)")
        case (let label?, nil) where action == "type": return String(ui: "Typing “\(label)”")
        case (let label?, let app?) where action == "type": return String(ui: "Typing “\(label)” in \(app)")
        case (let label?, nil): return String(ui: "\(verb) “\(label)”")
        case (let label?, let app?): return String(ui: "\(verb) “\(label)” in \(app)")
        }
    }

    private static var appNames: [String: String] = [:]

    /// "com.apple.calculator" -> "Calculator" (the installed app's display name); a plain name stays.
    static func appName(_ app: String) -> String {
        guard app.contains("."), !app.contains(" ") else { return app }
        if let known = appNames[app] { return known }
        let name = NSWorkspace.shared.urlForApplication(withBundleIdentifier: app).map {
            FileManager.default.displayName(atPath: $0.path).replacingOccurrences(of: ".app", with: "")
        } ?? app
        appNames[app] = name
        return name
    }
}
