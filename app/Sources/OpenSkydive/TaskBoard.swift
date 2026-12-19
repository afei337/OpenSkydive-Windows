// Every task acting on the Mac besides the command bar's own run: an MCP agent driving apps
// directly (Claude Code, Codex, …) or a run another client started. One row per agent, fed by the
// step events HUDModel already receives. Direct MCP calls send no end event, so a task with no step
// for `idleAfter` seconds reads as done, and goes after `dropAfter`.
import CoreGraphics
import Foundation

@MainActor
final class TaskBoard: ObservableObject {
    struct Item: Identifiable, Equatable {
        let id: String
        var agent: String
        var line: String
        var started: Date
        var updated: Date
        var steps: Int
        var ended = false

        func isActive(at now: Date) -> Bool { !ended && now.timeIntervalSince(updated) < TaskBoard.idleAfter }
    }

    nonisolated static let idleAfter: TimeInterval = 6
    static let dropAfter: TimeInterval = 20
    /// Rows shown under the bar; the rest are counted in a last "+N more" row.
    nonisolated static let maxRows = 4
    /// One row of TaskList and the gap above it: Pill.height and Pill.gap (kept literal: these are nonisolated).
    nonisolated static let rowHeight: CGFloat = 40
    nonisolated static let rowSpacing: CGFloat = 8

    @Published private(set) var items: [Item] = []
    private var timer: Timer?

    /// One step of agent `id`; a new agent gets a row at the bottom, a known one keeps its place.
    func step(id: String, agent: String, line: String, at now: Date = Date()) {
        if let i = items.firstIndex(where: { $0.id == id }) {
            items[i].agent = agent
            items[i].line = line
            items[i].updated = now
            items[i].steps += 1
            items[i].ended = false
        } else {
            items.append(Item(id: id, agent: agent, line: line, started: now, updated: now, steps: 1))
        }
        startTimer()
    }

    /// The agent's run ended (a status or final event of a run the bar does not own).
    func end(id: String, line: String? = nil, at now: Date = Date()) {
        guard let i = items.firstIndex(where: { $0.id == id }) else { return }
        items[i].ended = true
        items[i].updated = now
        if let line, !line.isEmpty { items[i].line = line }
    }

    /// The bar's own run took this agent over (its steps now show in the output card).
    func remove(id: String) { items.removeAll { $0.id == id } }

    /// Rows to draw, and how many more are hidden.
    var visible: (rows: [Item], more: Int) {
        (Array(items.prefix(Self.maxRows)), max(0, items.count - Self.maxRows))
    }

    /// Height the rows of `items` take under the status row, for the panel size.
    nonisolated static func height(for items: [Item]) -> CGFloat {
        let rows = min(items.count, maxRows) + (items.count > maxRows ? 1 : 0)
        return CGFloat(rows) * (rowHeight + rowSpacing)
    }

    func prune(at now: Date = Date()) {
        let kept = items.filter { now.timeIntervalSince($0.updated) < Self.dropAfter }
        if kept.count != items.count { items = kept }
        if items.isEmpty { timer?.invalidate(); timer = nil }
    }

    private func startTimer() {
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.prune() }
        }
    }
}
