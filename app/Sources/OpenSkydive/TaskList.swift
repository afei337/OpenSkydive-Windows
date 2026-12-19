// The other tasks acting on the Mac, one glass capsule each under the command bar's status row:
// the agent, what it is doing now (with a text shimmer while it acts) and how long it has run.
import SwiftUI

struct TaskList: View {
    @ObservedObject var board: TaskBoard

    var body: some View {
        if !board.visible.rows.isEmpty {
            // Once a second, so a quiet agent turns "done" and the elapsed time moves. The rows are read inside
            // the timeline: a TimelineView keeps the content it built until its next tick, so rows captured
            // outside it missed an agent that joined after the first.
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                let v = board.visible
                VStack(spacing: TaskBoard.rowSpacing) {
                    ForEach(v.rows) { TaskRow(item: $0, now: ctx.date) }
                    if v.more > 0 {
                        Text("+\(v.more) more running")
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity)
                            .pill()
                    }
                }
                .frame(width: Pill.width)
            }
            .transition(.opacity)
        }
    }
}

struct TaskRow: View {
    let item: TaskBoard.Item
    let now: Date

    var body: some View {
        let active = item.isActive(at: now)
        HStack(spacing: Pill.spacing) {
            Image(systemName: active ? "sparkle" : "checkmark.circle")
                .foregroundStyle(active ? Color.primary : Color.secondary)
            Text(item.agent).lineLimit(1).fixedSize()
            Text(item.line)
                .lineLimit(1).truncationMode(.tail)
                .foregroundStyle(active ? Color.primary : Color.secondary)
                .shimmer(active)
            Spacer(minLength: 0)
            // A quiet agent reads as done (direct MCP calls send no end event).
            Text(active ? Self.elapsed(from: item.started, to: now) : String(ui: "Done"))
                .monospacedDigit().foregroundStyle(.secondary)
        }
        .frame(maxWidth: Pill.width - 2 * Pill.inset)
        .pill()
        .help(item.steps == 1 ? "\(item.agent): \(item.line) · 1 step" : "\(item.agent): \(item.line) · \(item.steps) steps")
    }

    static func elapsed(from a: Date, to b: Date) -> String {
        let s = max(0, Int(b.timeIntervalSince(a)))
        return s < 60 ? "\(s)s" : "\(s / 60)m \(s % 60)s"
    }
}
