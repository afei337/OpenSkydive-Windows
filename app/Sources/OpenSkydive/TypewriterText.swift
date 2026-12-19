// The output card's typewriter: the same reveal as Mars CRM's answers (iOS `RevealPace` and
// `StreamGlyphRenderer`). Text plays in at about 300 characters a second, over 1.2 to 4 seconds, a piece
// every 50 ms, and each piece settles from blurred and transparent to sharp over 90 ms. The whole text is
// laid out from the start, so the card keeps its size and lines never re-wrap while it plays.
import AppKit
import SwiftUI

enum RevealPace {
    static let charactersPerSecond = 300.0
    static let minimumSeconds = 1.2
    static let maximumSeconds = 4.0
    static let step = 0.05
    /// How long one piece takes to settle.
    static let entry = 0.09

    /// Characters shown per 50 ms step so `count` characters play in within the bounds.
    static func sliceLength(count: Int) -> Int {
        guard count > 0 else { return 1 }
        let seconds = min(max(Double(count) / charactersPerSecond, minimumSeconds), maximumSeconds)
        return max(1, Int((Double(count) / seconds * step).rounded()))
    }

    /// `text` in grapheme pieces, each with the delay after the start at which it appears.
    static func pieces(_ text: String) -> [(text: String, delay: Double)] {
        let length = sliceLength(count: text.count)
        var out: [(String, Double)] = []
        var rest = Substring(text)
        while !rest.isEmpty {
            out.append((String(rest.prefix(length)), Double(out.count) * step))
            rest = rest.dropFirst(length)
        }
        return out
    }

    /// When the last piece has settled.
    static func duration(_ text: String) -> Double {
        Double(max(pieces(text).count - 1, 0)) * step + entry
    }
}

struct TypewriterText: View {
    let text: String
    /// When the reveal started; a new value replays it.
    let start: Date
    var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

    var body: some View {
        if #available(macOS 15.0, *), !reduceMotion {
            let pieces = RevealPace.pieces(text)
            let stamped = pieces.reduce(Text(verbatim: "")) { all, p in
                all + Text(verbatim: p.text).customAttribute(RevealStamp(at: start.addingTimeInterval(p.delay)))
            }
            TimelineView(RevealSchedule(until: start.addingTimeInterval(RevealPace.duration(text)))) { ctx in
                stamped.textRenderer(RevealRenderer(now: ctx.date))
            }
        } else {
            Text(verbatim: text)
        }
    }
}

@available(macOS 15.0, *)
private struct RevealStamp: TextAttribute {
    let at: Date
}

/// Draws a piece not due yet as nothing, then blurred and faint, settling sharp (Mars CRM's ease-out curve).
@available(macOS 15.0, *)
private struct RevealRenderer: TextRenderer {
    let now: Date

    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        for line in layout {
            for run in line {
                guard let stamp = run[RevealStamp.self] else { context.draw(run); continue }
                let linear = min(max(now.timeIntervalSince(stamp.at) / RevealPace.entry, 0), 1)
                if linear <= 0 { continue }
                let progress = 1 - (1 - linear) * (1 - linear)
                if progress >= 1 { context.draw(run); continue }
                var glyph = context
                glyph.opacity = progress
                glyph.addFilter(.blur(radius: 4 * (1 - progress)))
                glyph.draw(run)
            }
        }
    }
}

/// Frames until the last piece has settled, then none.
private struct RevealSchedule: TimelineSchedule {
    let until: Date

    func entries(from startDate: Date, mode: TimelineScheduleMode) -> StrideThrough<Date> {
        stride(from: startDate, through: max(startDate, until.addingTimeInterval(1.0 / 60)), by: 1.0 / 60)
    }
}
