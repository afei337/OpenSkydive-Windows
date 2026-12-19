// OpenSkydive addition (not in upstream VoiceGlowKit): where the layer shader comes from.
//
// Upstream loads `ShaderLibrary.bundle(.module)`, which only works when Xcode compiles the
// .metal file into the package's resource bundle. OpenSkydive.app is built with plain
// `swift build`, so app/build.sh compiles VoiceGlowShaders.metal with `xcrun metal` into
// Contents/Resources/VoiceGlowKit.metallib, and this loads it from the main bundle.
// OPENSKYDIVE_VOICEGLOW_METALLIB points at a metallib elsewhere (a `swift run` outside the app).
import Foundation
import SwiftUI

enum VoiceGlowShaderLibrary {
    static let url: URL? = {
        if let path = ProcessInfo.processInfo.environment["OPENSKYDIVE_VOICEGLOW_METALLIB"],
           FileManager.default.fileExists(atPath: path) {
            return URL(fileURLWithPath: path)
        }
        return Bundle.main.url(forResource: "VoiceGlowKit", withExtension: "metallib")
    }()

    /// False when no compiled shader was found: the shaded layers are then left out and only the
    /// band (drawn with Canvas) shows.
    static var isAvailable: Bool { url != nil }

    static let library: ShaderLibrary = {
        guard let url else {
            NSLog("VoiceGlowKit: VoiceGlowKit.metallib not found; the glow draws the band only")
            return .default
        }
        return ShaderLibrary(url: url)
    }()
}
