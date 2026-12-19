import CoreGraphics
import Foundation
import Vision

/// On-device text recognition (Apple Vision) for windows whose accessibility tree carries no
/// content, such as WeChat 4.x, canvases and games. Runs locally; nothing leaves the Mac.
enum TextRecognizer {
    static let languages = ["zh-Hans", "zh-Hant", "en-US"]

    /// Each recognized line as `{text, x, y, width, height, confidence}`, in pixels of `image`
    /// with a top-left origin (the same space as a frame, so `[x + width/2, y + height/2]` is a
    /// coordinate click on that text).
    static func recognize(_ image: CGImage) throws -> [[String: Any]] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = languages
        request.usesLanguageCorrection = true
        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        do {
            try handler.perform([request])
        } catch {
            throw NativeError.failed("text recognition failed: \(error.localizedDescription)")
        }
        let w = Double(image.width), h = Double(image.height)
        return (request.results ?? []).compactMap { obs in
            guard let best = obs.topCandidates(1).first else { return nil }
            let text = best.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { return nil }
            let box = obs.boundingBox  // normalized, bottom-left origin
            return [
                "text": text,
                "x": (box.minX * w).rounded(),
                "y": ((1 - box.maxY) * h).rounded(),
                "width": (box.width * w).rounded(),
                "height": (box.height * h).rounded(),
                "confidence": (Double(best.confidence) * 100).rounded() / 100,
            ]
        }
    }
}
