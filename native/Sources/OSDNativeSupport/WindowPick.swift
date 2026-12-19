import Foundation

/// Pure window selection for `AppResolver.mainWindow` and `WindowCache` fallback.
/// When an app has on-screen windows, its AX main window (else frontmost window) wins.
/// When every window is off screen (app hidden or on another Space), prefer its AX main
/// window, then the largest titled window (including maximised screen-width windows),
/// then the largest non-screen-width untitled window, else the largest untitled window.
public struct WindowCandidate: Equatable {
    public let id: UInt32
    public let width: Double
    public let height: Double
    public let title: String
    public let onscreen: Bool

    public init(id: UInt32, width: Double, height: Double, title: String, onscreen: Bool) {
        self.id = id
        self.width = width
        self.height = height
        self.title = title
        self.onscreen = onscreen
    }

    var area: Double { width * height }
    var hasTitle: Bool { !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}

public enum WindowPick {
    /// Index of the best window in `candidates`, or nil when empty.
    public static func main(
        _ candidates: [WindowCandidate],
        axMain: UInt32?,
        screenWidths: Set<Int>
    ) -> Int? {
        guard !candidates.isEmpty else { return nil }
        if let axMain, let idx = candidates.firstIndex(where: { $0.onscreen && $0.id == axMain }) {
            return idx
        }
        if let idx = candidates.firstIndex(where: { $0.onscreen }) {
            return idx
        }
        if let axMain, let idx = candidates.firstIndex(where: { $0.id == axMain }) {
            return idx
        }
        if let idx = largestIndex(candidates, where: { $0.hasTitle }) {
            return idx
        }
        if let idx = largestIndex(candidates, where: { !screenWidths.contains(Int($0.width.rounded())) }) {
            return idx
        }
        return largestIndex(candidates, where: { _ in true })
    }

    /// Fallback window when a requested window ID is absent from ScreenCaptureKit:
    /// largest titled window, else largest window.
    public static func captureFallback(_ candidates: [WindowCandidate]) -> Int? {
        guard !candidates.isEmpty else { return nil }
        return largestIndex(candidates, where: { $0.hasTitle }) ?? largestIndex(candidates, where: { _ in true })
    }

    private static func largestIndex(_ candidates: [WindowCandidate], where pred: (WindowCandidate) -> Bool) -> Int? {
        var bestIdx: Int?
        var bestArea = -1.0
        for (i, c) in candidates.enumerated() where pred(c) {
            if c.area > bestArea {
                bestArea = c.area
                bestIdx = i
            }
        }
        return bestIdx
    }
}
