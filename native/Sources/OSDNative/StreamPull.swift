import CoreGraphics
import Foundation

/// `frame` with `stream: true`: the newest frame of the window's live video stream instead of a
/// fresh single-shot capture. The first pull starts (or upgrades) the stream; later pulls only read
/// and encode the frame ScreenCaptureKit last delivered, so a pull costs an encode, not a capture.
///
/// Request: `stream: true`, `max_width`, `fps` (default 1), `after` (the last `seq` the client has),
/// `format` ("jpeg", the default, or "png"), `quality` (JPEG, default 0.7).
/// Reply: `{seq, data, mime, width, height, streaming: true}`, or `{seq, unchanged: true}` when the
/// newest frame is the one named by `after`. When no stream frame exists yet (it is starting) or the
/// stream cannot run, the reply is one single-shot capture with `streaming: false` and `seq` 0.
/// A stream frame never changes the frame size pixel input is mapped through (`recordFrame`).
enum StreamPull {
    /// How long the first pull waits for the stream's first frame before answering with a capture.
    static let firstFrameWaitMs = 600

    static func pull(app: ResolvedApp, window: WindowInfo, req: [String: Any]) async throws -> [String: Any] {
        guard CGPreflightScreenCaptureAccess() else { throw NativeError.permission("screen-recording") }
        let maxWidth = (req["max_width"] as? NSNumber)?.intValue ?? 1024
        let fps = (req["fps"] as? NSNumber)?.intValue ?? 1
        let after = (req["after"] as? NSNumber)?.intValue
        let jpeg = (req["format"] as? String ?? "jpeg") != "png"
        let quality = (req["quality"] as? NSNumber)?.doubleValue ?? 0.7
        do {
            let frames = try await ShareIndicator.shared.video(pid: app.pid, window: window, size: size(window, maxWidth: maxWidth), fps: fps)
            var snap = frames.snapshot
            var waited = 0
            while snap == nil, waited < firstFrameWaitMs {
                try await Task.sleep(nanoseconds: 20_000_000)
                waited += 20
                snap = frames.snapshot
            }
            if let snap {
                if let after, after == snap.seq { return ["seq": snap.seq, "unchanged": true, "streaming": true] }
                return reply(seq: snap.seq, data: try LiveFrames.encode(snap.image, jpeg: jpeg, quality: quality), jpeg: jpeg,
                             width: snap.image.width, height: snap.image.height, streaming: true)
            }
        } catch let e as NativeError {
            if case .permission = e { throw e }
            fputs("OSDNative live video, pid \(app.pid): \(e.localizedDescription); single-shot capture\n", stderr)
        } catch {
            fputs("OSDNative live video, pid \(app.pid): \(error.localizedDescription); single-shot capture\n", stderr)
        }
        let cap = try await FrameCapture.capture(pid: app.pid, window: window, maxWidth: maxWidth)
        return reply(seq: 0, data: try LiveFrames.encode(cap.image, jpeg: jpeg, quality: quality), jpeg: jpeg,
                     width: cap.width, height: cap.height, streaming: false)
    }

    /// The window's pixel size on its display, capped to `maxWidth` wide (the same size a
    /// single-shot `frame` with that `max_width` returns).
    static func size(_ window: WindowInfo, maxWidth: Int) -> CGSize {
        let frame = window.frame
        var scale = Double(AppResolver.scaleFactor(for: frame))
        if maxWidth > 0, frame.width * scale > Double(maxWidth) { scale = Double(maxWidth) / Double(frame.width) }
        return CGSize(width: (frame.width * scale).rounded(), height: (frame.height * scale).rounded())
    }

    private static func reply(seq: Int, data: Data, jpeg: Bool, width: Int, height: Int, streaming: Bool) -> [String: Any] {
        ["seq": seq, "data": data.base64EncodedString(), "mime": jpeg ? "image/jpeg" : "image/png",
         "width": width, "height": height, "streaming": streaming]
    }
}
