// The onboarding backdrop: a dark stage with a warm glow rising from the bottom edge, drawn in ASCII
// glyphs by OnboardingASCII.metal (a port of React Bits GradientASCII, `rise` shape) through
// `colorEffect`. The glow slides to a new place on each page. app/build.sh compiles the shader into
// Contents/Resources/OnboardingASCII.metallib; OPENSKYDIVE_ONBOARDING_METALLIB points at one elsewhere
// (a `swift run` outside the app). Without it the stage keeps a plain blurred glow.
import SwiftUI

struct OnboardingBackdrop: View {
    var page: Int
    /// Where the glow's centre sits on each page, in field units (the field is aspect wide, 1 high).
    /// Page 2 keeps it under the demo, off the approvals and their buttons.
    private static let centres: [Double] = [0.15, -0.7, 0.45]
    /// The glow fills the lower part of the window only, under the content rows.
    private static let glowHeight = 0.6

    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .bottom) {
                Color(hex: 0x0b0b0d)
                if let library = ASCIIGlow.library {
                    ASCIIGlow(library: library, centreX: Self.centres[min(page, 2)])
                        .frame(height: g.size.height * Self.glowHeight)
                } else {
                    FallbackGlow()
                }
            }
        }
        .animation(.easeInOut(duration: 1.1), value: page)
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The shader layer. Its centre is animatable, so a page change slides the glow instead of jumping.
private struct ASCIIGlow: View, Animatable {
    let library: ShaderLibrary
    var centreX: Double
    var animatableData: Double {
        get { centreX }
        set { centreX = newValue }
    }

    /// The glyphs, sparse to dense; the first is blank.
    static let characters = Array(" 01")
    /// The brand ring's flame, ember and peach, out to a cream core, as OKLab.
    static let ramp = [0xfd3717, 0xfd6c26, 0xfdc799, 0xfff3e6].map(oklab)
    /// The intro's decode reveal, in seconds.
    static let introSeconds: Float = 2.4

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var start = Date()

    var body: some View {
        GeometryReader { proxy in
            let size = proxy.size
            TimelineView(.animation(minimumInterval: 1.0 / 60, paused: reduceMotion)) { context in
                let elapsed = reduceMotion ? 0 : Float(context.date.timeIntervalSince(start))
                Rectangle().colorEffect(library.onboardingASCII(
                    .float2(Float(size.width), Float(size.height)),
                    .float3(elapsed * 0.45, elapsed * 0.9, reduceMotion ? 1 : min(1, elapsed / Self.introSeconds)),
                    // scale, softness, flow, variation
                    .float4(1.0, 0.5, 1, 10),
                    // cell size, density, glyph opacity, flicker
                    .float4(22, 0.8, 0.85, reduceMotion ? 0 : 0.2),
                    // gradient opacity, glow, glyph count, centre
                    .float4(0.9, 0.2, Float(Self.characters.count), Float(centreX)),
                    .float3(Self.ramp[0].x, Self.ramp[0].y, Self.ramp[0].z),
                    .float3(Self.ramp[1].x, Self.ramp[1].y, Self.ramp[1].z),
                    .float3(Self.ramp[2].x, Self.ramp[2].y, Self.ramp[2].z),
                    .float3(Self.ramp[3].x, Self.ramp[3].y, Self.ramp[3].z),
                    .image(Self.atlas)))
            }
        }
        .onAppear { start = Date() }
    }

    static let library: ShaderLibrary? = {
        let env = ProcessInfo.processInfo.environment["OPENSKYDIVE_ONBOARDING_METALLIB"]
        if let env, FileManager.default.fileExists(atPath: env) { return ShaderLibrary(url: URL(fileURLWithPath: env)) }
        guard let url = Bundle.main.url(forResource: "OnboardingASCII", withExtension: "metallib") else {
            NSLog("OpenSkydive: OnboardingASCII.metallib not found; onboarding draws a plain glow")
            return nil
        }
        return ShaderLibrary(url: url)
    }()

    /// One 60 × 100 cell per character, light monospaced at 78% height, white on clear.
    @MainActor static let atlas: Image = {
        let cells = HStack(spacing: 0) {
            ForEach(Array(characters.enumerated()), id: \.offset) { _, character in
                Text(String(character))
                    .font(.system(size: 78, weight: .light, design: .monospaced))
                    .foregroundStyle(.white)
                    .offset(y: 3)
                    .frame(width: 60, height: 100)
            }
        }
        let renderer = ImageRenderer(content: cells)
        renderer.scale = 2
        return renderer.cgImage.map { Image(decorative: $0, scale: 2) } ?? Image(systemName: "circle")
    }()

    /// sRGB hex to OKLab.
    static func oklab(_ hex: Int) -> SIMD3<Float> {
        func linear(_ v: Float) -> Float { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
        let r = linear(Float(hex >> 16 & 0xff) / 255)
        let g = linear(Float(hex >> 8 & 0xff) / 255)
        let b = linear(Float(hex & 0xff) / 255)
        let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        return SIMD3(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
                     1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
                     0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s)
    }
}

/// The stage without the shader: one blurred warm glow at the bottom.
private struct FallbackGlow: View {
    var body: some View {
        GeometryReader { g in
            Ellipse().fill(Onb.ember.opacity(0.45)).frame(width: g.size.width, height: g.size.height * 0.7)
                .blur(radius: 110).offset(y: g.size.height * 0.55)
        }
    }
}
