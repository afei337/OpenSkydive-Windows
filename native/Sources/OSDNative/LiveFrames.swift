import CoreGraphics
import CoreImage
import CoreMedia
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

/// The newest frame of a window's live video stream (`ShareIndicator.video`), kept between the
/// client's pulls. A single-window stream reports a complete frame about every interval even when
/// nothing changed (measured on an idle Calculator: 19 of 20), so each frame's pixels are hashed and
/// only a different picture gets a new sequence number: the client never compares images. Frames
/// arrive on the stream's queue and are read from requests: a lock guards them.
final class LiveFrames: @unchecked Sendable {
    struct Snapshot { let seq: Int; let image: CGImage }

    private let lock = NSLock()
    private var latest: Snapshot?
    private var seq = 0
    private var on = false
    private var lastHash: UInt64 = 0
    private static let context = CIContext(options: [.cacheIntermediates: false])

    /// Frames are kept only while video is on: the indicator-only stream's 2x2 frames are dropped.
    var enabled: Bool {
        get { lock.withLock { on } }
        set { lock.withLock { on = newValue; if !newValue { latest = nil; lastHash = 0 } } }
    }

    var snapshot: Snapshot? { lock.withLock { latest } }

    /// Called on the stream's queue for every sample buffer.
    func take(_ sample: CMSampleBuffer) {
        guard enabled, Self.isComplete(sample), let pixels = CMSampleBufferGetImageBuffer(sample) else { return }
        let hash = Self.hash(pixels)
        if lock.withLock({ hash == lastHash }) { return }
        // A copy: the pixel buffer goes back to the stream's small pool as soon as this returns.
        let ci = CIImage(cvPixelBuffer: pixels)
        guard let image = Self.context.createCGImage(ci, from: ci.extent) else { return }
        lock.withLock {
            guard on else { return }
            seq += 1
            lastHash = hash
            latest = Snapshot(seq: seq, image: image)
        }
    }

    /// Only frames whose content changed carry a picture; idle, blank and suspended frames do not.
    static func isComplete(_ sample: CMSampleBuffer) -> Bool {
        guard let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let raw = attachments.first?[.status] as? Int, let status = SCFrameStatus(rawValue: raw) else { return false }
        return status == .complete
    }

    /// FNV-1a over the frame's 64-bit words (about 3 MB for a 1024 px frame, a few ms at 1 fps).
    static func hash(_ pixels: CVPixelBuffer) -> UInt64 {
        CVPixelBufferLockBaseAddress(pixels, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(pixels) else { return 0 }
        let words = CVPixelBufferGetBytesPerRow(pixels) * CVPixelBufferGetHeight(pixels) / 8
        let p = base.bindMemory(to: UInt64.self, capacity: words)
        var h: UInt64 = 0xcbf29ce484222325
        for i in 0..<words { h = (h ^ p[i]) &* 0x100000001b3 }
        return h == 0 ? 1 : h
    }

    /// Stream settings for a window shown `size` pixels big, at most `fps` frames a second.
    static func configuration(size: CGSize, fps: Int) -> SCStreamConfiguration {
        let cfg = SCStreamConfiguration()
        cfg.width = max(2, Int(size.width.rounded()))
        cfg.height = max(2, Int(size.height.rounded()))
        cfg.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(max(1, min(fps, 30))))
        cfg.queueDepth = 3
        cfg.pixelFormat = kCVPixelFormatType_32BGRA
        cfg.showsCursor = false
        cfg.capturesAudio = false
        cfg.ignoreShadowsSingleWindow = true
        return cfg
    }

    /// JPEG (default, about a fifth of a PNG's size, so it reaches a model session sooner) or PNG.
    static func encode(_ image: CGImage, jpeg: Bool, quality: Double) throws -> Data {
        let data = NSMutableData()
        let type = (jpeg ? UTType.jpeg : UTType.png).identifier as CFString
        guard let dest = CGImageDestinationCreateWithData(data, type, 1, nil) else {
            throw NativeError.failed("failed to create image encoder")
        }
        let props = jpeg ? [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary : nil
        CGImageDestinationAddImage(dest, image, props)
        guard CGImageDestinationFinalize(dest) else { throw NativeError.failed("failed to encode frame") }
        return data as Data
    }
}
