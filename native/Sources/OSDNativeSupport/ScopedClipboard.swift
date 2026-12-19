import AppKit
import Foundation

/// Temporarily places text on an `NSPasteboard` marked transient/concealed so clipboard managers
/// ignore it, and restores the prior contents on exit only if `changeCount` is still ours.
public enum ScopedClipboard {
    public static let transientType = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")
    public static let concealedType = NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType")

    public static func withTemporaryText(
        _ text: String,
        on pb: NSPasteboard = .general,
        body: () throws -> Void
    ) rethrows {
        let saved: [[NSPasteboard.PasteboardType: Data]] = (pb.pasteboardItems ?? []).map { item in
            var dict: [NSPasteboard.PasteboardType: Data] = [:]
            for t in item.types { if let d = item.data(forType: t) { dict[t] = d } }
            return dict
        }

        pb.clearContents()
        let temp = NSPasteboardItem()
        temp.setString(text, forType: .string)
        temp.setData(Data(), forType: transientType)
        temp.setData(Data(), forType: concealedType)
        pb.writeObjects([temp])
        let expectedChangeCount = pb.changeCount

        defer {
            if pb.changeCount == expectedChangeCount {
                pb.clearContents()
                if !saved.isEmpty {
                    let items: [NSPasteboardItem] = saved.map { dict in
                        let item = NSPasteboardItem()
                        for (t, d) in dict { item.setData(d, forType: t) }
                        return item
                    }
                    pb.writeObjects(items)
                }
            }
        }

        try body()
    }
}
