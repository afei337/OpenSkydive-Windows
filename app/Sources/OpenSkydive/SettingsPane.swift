// The Settings sidebar's panes: title, header text, tile colours and the words the sidebar search matches.
import SwiftUI

enum SettingsPane: String, CaseIterable, Identifiable, Hashable {
    case account, general, shortcuts, voice, model, agents, service, permissions
    var id: String { rawValue }

    /// Sidebar groups, separated by a gap as in System Settings.
    static let groups: [[SettingsPane]] = [[.account], [.general, .shortcuts, .voice], [.model, .agents, .service], [.permissions]]

    /// `--settings-tab <pane>` picks the first pane (for scripted screenshots); unknown names open General.
    static var initial: SettingsPane {
        guard let i = CommandLine.arguments.firstIndex(of: "--settings-tab"), i + 1 < CommandLine.arguments.count
        else { return .general }
        return SettingsPane(rawValue: CommandLine.arguments[i + 1]) ?? .general
    }

    /// `--settings-search <text>` starts with that search typed (for scripted screenshots).
    static var initialQuery: String {
        guard let i = CommandLine.arguments.firstIndex(of: "--settings-search"), i + 1 < CommandLine.arguments.count
        else { return "" }
        return CommandLine.arguments[i + 1]
    }

    var title: String {
        switch self {
        case .account: return String(ui: "Account")
        case .general: return String(ui: "General")
        case .shortcuts: return String(ui: "Shortcuts")
        case .voice: return String(ui: "Voice")
        case .model: return String(ui: "Model")
        case .agents: return String(ui: "Connected Agents")
        case .service: return String(ui: "Service")
        case .permissions: return String(ui: "Permissions")
        }
    }

    /// One sentence under the page header.
    var summary: String {
        switch self {
        case .account: return String(ui: "Optional: hosted models, plans, sending logs to support and a long-term memory across Macs.")
        case .general: return String(ui: "How OpenSkydive appears on your Mac and how it behaves while it controls apps.")
        case .shortcuts: return String(ui: "The keys that open the command bar, start voice input and stop a running task.")
        case .voice: return String(ui: "Voice models to download and use, your vocabulary and how what you say is cleaned up.")
        case .model: return String(ui: "The models that see the screen and plan each step, how the agent decides, and what it remembers.")
        case .agents: return String(ui: "Agents that have called this Mac's OpenSkydive service over MCP, and how often.")
        case .service: return String(ui: "The local service that does the work: its status, endpoint, version and log.")
        case .permissions: return String(ui: "The macOS approvals OpenSkydive needs to see and control apps for you.")
        }
    }

    /// Extra words the sidebar search matches, so a setting is found by what it is called inside its page.
    var keywords: [String] {
        switch self {
        case .account: return ["sign in", "login", "plan", "price", "buy", "subscription", "logs", "support", "memory", "hosted", "token", "登录", "套餐", "日志", "记忆"]
        case .general: return ["language", "interface", "dock", "menu bar", "focus", "mouse", "speed", "pointer", "app switcher"]
        case .shortcuts: return ["hotkey", "keyboard", "key", "control", "fn", "stop", "command bar", "esc"]
        case .voice: return ["speech", "microphone", "listen", "dictation", "language", "apple", "doubao", "volcengine",
                             "vocabulary", "rewrite", "token", "local", "offline", "model", "download", "sherpa", "本地", "模型", "下载"]
        case .model: return ["provider", "vision", "planner", "decider", "claude", "api key", "base url", "speed",
                             "instructions", "memory", "coordinates", "stream"]
        case .agents: return ["mcp", "client", "calls", "reload", "connected"]
        case .service: return ["status", "endpoint", "port", "version", "log", "restart", "health"]
        case .permissions: return ["privacy", "screen recording", "accessibility", "microphone", "approval", "grant"]
        }
    }

    func matches(_ query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return q.isEmpty || title.lowercased().contains(q) || keywords.contains { $0.contains(q) }
    }

    /// Tile gradient, top then bottom.
    var tint: (top: Color, bottom: Color) {
        switch self {
        case .account: return (Self.hex(0x7FB2FF), Self.hex(0x3D5BD9))
        case .general: return (Self.hex(0xA3A3AA), Self.hex(0x6B6B73))
        case .shortcuts: return (Self.hex(0x8187F5), Self.hex(0x4D54D9))
        case .voice: return (Self.hex(0xFF7070), Self.hex(0xE3304A))
        case .model: return (Self.hex(0xC98BFF), Self.hex(0x8A44E6))
        case .agents: return (Self.hex(0x3DD9A6), Self.hex(0x0F9E7A))
        case .service: return (Self.hex(0x5AAEFF), Self.hex(0x1D6CE6))
        case .permissions: return (Self.hex(0xFFB547), Self.hex(0xF07316))
        }
    }

    static func hex(_ v: UInt32) -> Color {
        Color(.sRGB, red: Double(v >> 16 & 0xff) / 255, green: Double(v >> 8 & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
}
