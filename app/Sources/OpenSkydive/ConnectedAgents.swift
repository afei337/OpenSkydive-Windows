// Which agents have used the service, read from its log
// (OPENSKYDIVE_LOG_DIR/openskydive.log, default ~/.local/state/openskydive/openskydive.log).
// A request line reads "<ISO time> <pid> <client> <tool> <app> ok=<bool> <ms>ms".
import Foundation

struct AgentUsage: Identifiable {
    var id: String { client }
    var client: String
    var calls = 0
    var failures = 0
    var lastSeen = ""
    var lastCall = ""
    var unit = "calls"
}

enum ConnectedAgents {
    static var logURL: URL {
        if let dir = ProcessInfo.processInfo.environment["OPENSKYDIVE_LOG_DIR"] {
            return URL(fileURLWithPath: dir).appendingPathComponent("openskydive.log")
        }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".local/state/openskydive/openskydive.log")
    }

    /// Reads the last 2 MB of the log; most recent client first.
    static func load() -> [AgentUsage] {
        guard let h = try? FileHandle(forReadingFrom: logURL) else { return [] }
        defer { try? h.close() }
        let size = (try? h.seekToEnd()) ?? 0
        try? h.seek(toOffset: size > 2_000_000 ? size - 2_000_000 : 0)
        guard let data = try? h.readToEnd(), let text = String(data: data, encoding: .utf8) else { return [] }
        return parse(text)
    }

    static func parse(_ text: String) -> [AgentUsage] {
        var byClient: [String: AgentUsage] = [:]
        var builtInRuns: [String: Bool] = [:] // run id -> finished ok
        var builtIn = AgentUsage(client: String(ui: "OpenSkydive command bar (built-in agent)"))
        for line in text.split(separator: "\n") {
            let f = line.split(separator: " ", maxSplits: 6).map(String.init)
            // Built-in agent: "<time> <pid> agent <run id> <event> …"
            if f.count >= 5, f[2] == "agent" {
                if builtInRuns[f[3]] == nil { builtInRuns[f[3]] = true }
                if f[4] == "status", f.count >= 6, ["error", "stopped"].contains(f[5]) { builtInRuns[f[3]] = false }
                builtIn.lastSeen = f[0]
                continue
            }
            guard f.count >= 6, ["observe", "act"].contains(f[3]) else { continue }
            let client = f[2] == "unknown" ? String(ui: "Unnamed MCP client") : f[2]
            var u = byClient[client] ?? AgentUsage(client: client)
            u.calls += 1
            if line.contains("ok=false") || f[4] == "error" { u.failures += 1 }
            u.lastSeen = f[0]
            u.lastCall = "\(f[3]) \(f[4])"
            byClient[client] = u
        }
        if !builtInRuns.isEmpty {
            builtIn.calls = builtInRuns.count
            builtIn.failures = builtInRuns.values.filter { !$0 }.count
            builtIn.lastCall = "run"
            builtIn.unit = "runs"
            byClient[builtIn.client] = builtIn
        }
        return byClient.values.sorted { $0.lastSeen > $1.lastSeen }
    }

    /// "2026-12-15T12:03:47.377Z" as a short local time.
    static func display(_ iso: String) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let d = f.date(from: iso) else { return iso }
        return d.formatted(date: .abbreviated, time: .shortened)
    }
}
