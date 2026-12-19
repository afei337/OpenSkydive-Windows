import Foundation

/// Pure geometry helper for `AXScrollToVisible` scrolling: selects the nearest off-screen
/// descendant in the requested scroll direction relative to the scroll container's viewport.
public struct ScrollRect: Equatable {
    public let minX: Double
    public let minY: Double
    public let maxX: Double
    public let maxY: Double

    public init(minX: Double, minY: Double, maxX: Double, maxY: Double) {
        self.minX = minX
        self.minY = minY
        self.maxX = maxX
        self.maxY = maxY
    }
}

public enum ScrollDirection: String {
    case up, down, left, right
}

public enum ScrollPick {
    private static let edgeSlop = 4.0
    private static let partialMargin = 2.0

    /// Index of the nearest off-screen candidate in `direction`, or nil when none lies past the edge.
    /// Prefers elements completely past the viewport edge; falls back to partially clipped elements
    /// while skipping giant wrappers that already span the entire viewport.
    public static func nextOffscreen(
        viewport: ScrollRect,
        candidates: [ScrollRect],
        direction: ScrollDirection
    ) -> Int? {
        var bestStrict: (Int, Double)?
        var bestPartial: (Int, Double)?

        for (i, c) in candidates.enumerated() {
            guard c.maxX > c.minX, c.maxY > c.minY else { continue }
            switch direction {
            case .down:
                if c.minY >= viewport.maxY - edgeSlop {
                    let dist = c.minY - viewport.maxY
                    if bestStrict == nil || dist < bestStrict!.1 { bestStrict = (i, dist) }
                } else if c.minY > viewport.minY + edgeSlop && c.maxY > viewport.maxY + partialMargin {
                    let dist = c.maxY - viewport.maxY
                    if bestPartial == nil || dist < bestPartial!.1 { bestPartial = (i, dist) }
                }
            case .up:
                if c.maxY <= viewport.minY + edgeSlop {
                    let dist = viewport.minY - c.maxY
                    if bestStrict == nil || dist < bestStrict!.1 { bestStrict = (i, dist) }
                } else if c.maxY < viewport.maxY - edgeSlop && c.minY < viewport.minY - partialMargin {
                    let dist = viewport.minY - c.minY
                    if bestPartial == nil || dist < bestPartial!.1 { bestPartial = (i, dist) }
                }
            case .right:
                if c.minX >= viewport.maxX - edgeSlop {
                    let dist = c.minX - viewport.maxX
                    if bestStrict == nil || dist < bestStrict!.1 { bestStrict = (i, dist) }
                } else if c.minX > viewport.minX + edgeSlop && c.maxX > viewport.maxX + partialMargin {
                    let dist = c.maxX - viewport.maxX
                    if bestPartial == nil || dist < bestPartial!.1 { bestPartial = (i, dist) }
                }
            case .left:
                if c.maxX <= viewport.minX + edgeSlop {
                    let dist = viewport.minX - c.maxX
                    if bestStrict == nil || dist < bestStrict!.1 { bestStrict = (i, dist) }
                } else if c.maxX < viewport.maxX - edgeSlop && c.minX < viewport.minX - partialMargin {
                    let dist = viewport.minX - c.minX
                    if bestPartial == nil || dist < bestPartial!.1 { bestPartial = (i, dist) }
                }
            }
        }
        return bestStrict?.0 ?? bestPartial?.0
    }
}
