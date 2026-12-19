// swift-tools-version: 5.10
// OpenSkydive macOS app: menu bar, permission onboarding, control HUD, settings and the
// supervisor of the local JS service. Built into OpenSkydive.app by build.sh.
import PackageDescription

let package = Package(
    name: "OpenSkydive",
    platforms: [.macOS(.v14)],
    targets: [
        // The command bar's voice glow, vendored from Libraries.dev (MIT; see its README.md).
        // build.sh compiles its .metal file into the app's VoiceGlowKit.metallib.
        .target(
            name: "VoiceGlowKit",
            path: "Sources/VoiceGlowKit",
            exclude: ["VoiceGlowShaders.metal", "LICENSE", "README.md"]
        ),
        .executableTarget(
            name: "OpenSkydive",
            dependencies: ["VoiceGlowKit"],
            path: "Sources/OpenSkydive",
            linkerSettings: [
                .linkedFramework("Carbon"),
                .linkedFramework("Speech"),
                .linkedFramework("AVFoundation"),
            ]
        ),
    ]
)
