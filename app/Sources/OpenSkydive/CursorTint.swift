// Agent cursor colours. Each agent family has a theme colour it takes first: Claude coral red,
// DeepSeek blue, GPT/Codex purple, WorkBuddy green, Grok a rainbow gradient. A cursor falls back
// to another colour only when its theme colour is already on screen on another active cursor.
import SwiftUI

struct CursorTint: Equatable {
    /// Stable identity used to tell whether a colour is already taken.
    let id: String
    /// Solid colour for the glow and shadows; the fill too, unless `gradient` is set.
    let color: Color
    /// Multi-colour fill for the pointer and name tag (the rainbow tint).
    let gradient: [Color]?

    static func == (a: CursorTint, b: CursorTint) -> Bool { a.id == b.id }

    /// Fill for the pointer and the name tag.
    var fill: AnyShapeStyle {
        guard let gradient else { return AnyShapeStyle(color) }
        return AnyShapeStyle(LinearGradient(colors: gradient, startPoint: .topLeading, endPoint: .bottomTrailing))
    }

    private static func rgb(_ r: Double, _ g: Double, _ b: Double) -> Color { Color(red: r, green: g, blue: b) }

    static let claude = CursorTint(id: "claude", color: rgb(0.88, 0.42, 0.28), gradient: nil)
    static let deepseek = CursorTint(id: "deepseek", color: rgb(0.30, 0.42, 0.98), gradient: nil)
    static let gpt = CursorTint(id: "gpt", color: rgb(0.56, 0.32, 0.86), gradient: nil)
    static let workbuddy = CursorTint(id: "workbuddy", color: rgb(0.13, 0.64, 0.36), gradient: nil)
    static let rainbow = CursorTint(id: "rainbow", color: rgb(0.70, 0.36, 0.84), gradient: [
        rgb(0.93, 0.27, 0.33), rgb(0.95, 0.55, 0.12), rgb(0.22, 0.70, 0.36), rgb(0.20, 0.52, 0.95), rgb(0.62, 0.34, 0.90),
    ])

    /// Second-choice colours, in order, for a cursor whose theme colour is taken or that has none.
    static let fallbacks: [CursorTint] = [
        CursorTint(id: "teal", color: rgb(0.06, 0.60, 0.62), gradient: nil),
        CursorTint(id: "pink", color: rgb(0.86, 0.30, 0.56), gradient: nil),
        CursorTint(id: "amber", color: rgb(0.86, 0.58, 0.10), gradient: nil),
        CursorTint(id: "sky", color: rgb(0.07, 0.58, 0.84), gradient: nil),
        CursorTint(id: "bronze", color: rgb(0.62, 0.45, 0.30), gradient: nil),
        CursorTint(id: "slate", color: rgb(0.42, 0.48, 0.58), gradient: nil),
    ]

    /// The theme colour of the agent's family, or nil for an agent without one.
    static func theme(for agent: String) -> CursorTint? {
        let name = agent.lowercased()
        if name.contains("claude") { return .claude }
        if name.contains("deepseek") { return .deepseek }
        if name.contains("gpt") || name.contains("codex") || name.contains("openai") { return .gpt }
        if name.contains("workbuddy") || name.contains("work buddy") { return .workbuddy }
        if name.contains("grok") { return .rainbow }
        return nil
    }

    /// The colour for a new cursor of `agent` while `taken` colours are on other active cursors:
    /// its preferred colour when free, else the first free fallback, else (all taken) the preferred one.
    static func assign(agent: String, taken: [CursorTint]) -> CursorTint {
        let first = preferred(for: agent)
        if !taken.contains(first) { return first }
        let order = fallbacks + [.claude, .deepseek, .gpt, .workbuddy]
        return order.first(where: { !taken.contains($0) }) ?? first
    }

    /// The colour an agent shows when it is alone on screen.
    static func preferred(for agent: String) -> CursorTint {
        if let theme = theme(for: agent) { return theme }
        let hash = agent.unicodeScalars.reduce(0) { ($0 &* 31) &+ Int($1.value) }
        return fallbacks[abs(hash) % fallbacks.count]
    }
}
