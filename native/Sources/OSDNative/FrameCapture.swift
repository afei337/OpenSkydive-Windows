import CoreGraphics
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

struct CapturedFrame {
    let pngBase64: String
    let width: Int
    let height: Int
    let scale: Double
    let window: WindowInfo
    let image: CGImage
}

enum FrameCapture {
    /// Capture one window using ScreenCaptureKit's single-shot `SCScreenshotManager`.
    /// No `SCStream` is created or left alive after the call returns. The `SCWindow` comes from
    /// `WindowCache` (one host-wide window enumeration per window per request, not per capture);
    /// the window's size comes from `window`, read per request, so a moved or resized window is
    /// captured at its current size.
    /// `maxWidth` caps the frame width (ScreenCaptureKit scales the capture itself, so a smaller frame is
    /// also cheaper to take and encode); the frame size returned is the coordinate space for input.
    static func capture(pid: pid_t, window: WindowInfo, lowRes: Bool = false, maxWidth: Int? = nil) async throws -> CapturedFrame {
        guard CGPreflightScreenCaptureAccess() else {
            throw NativeError.permission("screen-recording")
        }
        return try await WindowCache.shared.with(pid: pid, window: window) { scWin in
            let frame = currentFrame(scWin, window)
            var scale = lowRes ? 1.0 : Double(AppResolver.scaleFactor(for: frame))
            if let maxWidth, maxWidth > 0, frame.width * scale > Double(maxWidth) {
                scale = Double(maxWidth) / Double(frame.width)
            }
            let image = try await captureImage(scWin: scWin, config: config(frame, scale: scale))
            let pngData = try encodePNG(image)
            return CapturedFrame(
                pngBase64: pngData.base64EncodedString(),
                width: image.width,
                height: image.height,
                scale: scale,
                window: WindowInfo(id: scWin.windowID, frame: frame, title: scWin.title ?? window.title),
                image: image
            )
        }
    }

    /// Cheap FNV-1a 32-bit hex hash of a 1x single-window screenshot.
    static func hash(pid: pid_t, window: WindowInfo) async throws -> String {
        guard CGPreflightScreenCaptureAccess() else {
            throw NativeError.permission("screen-recording")
        }
        return try await WindowCache.shared.with(pid: pid, window: window) { scWin in
            let image = try await captureImage(scWin: scWin, config: config(currentFrame(scWin, window), scale: 1))
            guard let provider = image.dataProvider, let data = provider.data as Data? else {
                return fnv1aHex(try encodePNG(image))
            }
            return fnv1aHex(data)
        }
    }

    /// The window's frame now: the request's own reading when the cached window is the one asked
    /// for, else (the app's fallback window) the frame ScreenCaptureKit enumerated.
    static func currentFrame(_ scWin: SCWindow, _ window: WindowInfo) -> CGRect {
        scWin.windowID == window.id && window.frame.width > 0 && window.frame.height > 0 ? window.frame : scWin.frame
    }

    /// Single-shot capture with one brief retry for momentary blips; turns opaque ScreenCaptureKit
    /// errors on unrendered off-screen/other-Space windows into an actionable message.
    private static func captureImage(scWin: SCWindow, config: SCStreamConfiguration) async throws -> CGImage {
        let filter = SCContentFilter(desktopIndependentWindow: scWin)
        do {
            return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        } catch {
            try? await Task.sleep(nanoseconds: 150_000_000)
            do {
                return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
            } catch let retryErr {
                let title = (scWin.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let label = title.isEmpty ? "window \(scWin.windowID)" : "window \(scWin.windowID) (\"\(title)\")"
                throw NativeError.failed(
                    "\(label) could not be captured: macOS is not rendering it (it may be off screen, hidden, or on another Space); bring it on screen once to resume rendering (\(retryErr.localizedDescription))"
                )
            }
        }
    }

    private static func config(_ frame: CGRect, scale: Double) -> SCStreamConfiguration {
        let config = SCStreamConfiguration()
        config.width = max(1, Int((frame.width * scale).rounded()))
        config.height = max(1, Int((frame.height * scale).rounded()))
        config.showsCursor = false
        config.capturesAudio = false
        config.ignoreShadowsSingleWindow = true
        return config
    }

    static func fnv1aHex(_ data: Data) -> String {
        var h: UInt32 = 0x811c9dc5
        data.withUnsafeBytes { raw in
            for b in raw {
                h ^= UInt32(b)
                h = h &* 0x01000193
            }
        }
        return String(h, radix: 16)
    }

    private static func encodePNG(_ image: CGImage) throws -> Data {
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else {
            throw NativeError.failed("failed to create PNG encoder")
        }
        CGImageDestinationAddImage(dest, image, nil)
        guard CGImageDestinationFinalize(dest) else {
            throw NativeError.failed("failed to finalize PNG data")
        }
        return data as Data
    }
}
