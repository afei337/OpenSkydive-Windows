import SwiftUI

// MARK: - Band

/// The band: an organic bell along the glow's ceiling, traced by a core light
/// with a red fringe above and a blue one below that split further and
/// thicken with the voice — a port of `bandPoints` / `drawBand`.
struct VoiceGlowBand: View {
    let frame: VoiceGlowFrame
    let config: VoiceGlowConfig
    let size: CGSize

    private static let samples = 56

    var body: some View {
        Canvas { ctx, canvasSize in
            let pts = points(cw: Double(canvasSize.width), ch: Double(canvasSize.height))
            drawBand(&ctx, pts)
            drawCoreWash(&ctx, pts, ch: Double(canvasSize.height))
        }
        .frame(width: size.width, height: size.height)
    }

    // MARK: Line

    private func points(cw: Double, ch: Double) -> [CGPoint] {
        let g = config.g
        let f = frame
        let centre = cw / 2 + f.cx * f.w
        let half = VoiceGlowStyle.ceilingHalfWidth * g.rangeWidth * f.w * f.maskWidth
        let apexCap = ch * 0.82 * min(1, g.scale)
        let apex = min(apexCap, (VoiceGlowStyle.ceilingHeight * g.rangeHeight * f.h + f.lift) * g.bandPosition)
        let base = ch - g.bandOffset
        let tailT = min(1, f.morph * 4)
        let tail = g.bandTail * (1 - tailT * tailT * (3 - 2 * tailT))
        let withTail = tail > 0.001
        let over = withTail ? g.bandTailOverflow : 0
        let x0 = withTail ? -over : centre - half
        let x1 = withTail ? cw + over : centre + half
        let radius = VoiceGlowEngine.paintedRadius(config.cornerRadius, cw, ch)
        return (0...Self.samples).map { i in
            let x = x0 + (x1 - x0) * Double(i) / Double(Self.samples)
            let t = max(-1, min(1, (x - centre) / max(1, half)))
            let edge = (x < centre ? centre : cw - centre) + over
            let y = Self.bell(t, g.bandCurve, g.bandSpread, g.bandSkew)
                + Self.tailLift(abs(x - centre), edge, tail, g.bandTailPosition, g.bandTailCurve)
            let arc = f.morph > 0 ? VoiceGlowEngine.cornerLift(x, cw, radius) * f.morph : 0
            return CGPoint(x: x, y: base - apex * y - arc)
        }
    }

    /// exp(-(|t| / σ)^p), 1 at the centre and exactly 0 at the ends.
    static func bell(_ t: Double, _ p: Double, _ sigma: Double, _ skew: Double) -> Double {
        let side = t < 0 ? 1 - skew : 1 + skew
        let s = max(0.05, sigma * side)
        let v = exp(-pow(abs(t) / s, p))
        let tail = exp(-pow(1 / s, p))
        return max(0, (v - tail) / (1 - tail))
    }

    /// The ends rise again toward the corners.
    static func tailLift(_ dist: Double, _ edge: Double, _ lift: Double, _ position: Double, _ curve: Double) -> Double {
        if lift <= 0 || edge <= 0 { return 0 }
        let start = edge * max(0, min(0.98, position))
        if dist <= start { return 0 }
        let u = min(1, (dist - start) / max(1, edge - start))
        return lift * pow(u, max(0.5, curve))
    }

    // MARK: Drawing

    private func drawBand(_ ctx: inout GraphicsContext, _ pts: [CGPoint]) {
        let g = config.g
        let f = frame
        let alpha = min(1, 0.6 * g.bandStrength * f.bendA)
        guard alpha >= 0.005, g.bandWidth > 0, let first = pts.first, let last = pts.last else { return }

        let colors = VoiceGlowStyle.bandColors(config.dark)
        func rgb(_ c: VoiceGlowColor) -> SIMD3<Float> { VoiceColorMatrix.apply(f.colorMatrix, c) }
        // A confident mood tints the fringes (not the white core), so the
        // band reads in the mood's colour along with the glow.
        func fringe(_ c: VoiceGlowColor, _ i: Int) -> SIMD3<Float> {
            guard f.moodAmount > 0.001, i < f.moodColors.count else { return rgb(c) }
            return rgb(OKLab(c).mixed(with: OKLab(f.moodColors[i]), 0.75 * f.moodAmount).color)
        }
        let bw = g.bandWidth * (1 + 0.35 * f.level)
        let split = g.bandAberration * (0.35 + 0.65 * f.level)
        let dy = (4 + 12 * split) * g.scale
        let dx = 4 * split * g.scale
        let base = (config.dark ? 0.42 : 0.4) * alpha
        let thickness = 14 * bw
        let blur = 3.5 * g.bandWidth / 2
        let fadeStop = g.bandTail > 0 ? 0.015 : 0.18

        func path(_ ox: Double, _ oy: Double) -> Path {
            var p = Path()
            p.move(to: CGPoint(x: first.x + ox, y: first.y + oy))
            for pt in pts.dropFirst() { p.addLine(to: CGPoint(x: pt.x + ox, y: pt.y + oy)) }
            return p
        }
        func shading(_ c: SIMD3<Float>, _ a: Double) -> GraphicsContext.Shading {
            let col = Color(.sRGB, red: Double(c.x), green: Double(c.y), blue: Double(c.z), opacity: a)
            let clear = col.opacity(0)
            return .linearGradient(
                Gradient(stops: [
                    .init(color: clear, location: 0),
                    .init(color: col, location: fadeStop),
                    .init(color: col, location: 1 - fadeStop),
                    .init(color: clear, location: 1),
                ]),
                startPoint: CGPoint(x: first.x, y: 0), endPoint: CGPoint(x: last.x, y: 0)
            )
        }

        // Halo: wide and hazy, three times the ridge's blur.
        ctx.drawLayer { layer in
            layer.addFilter(.blur(radius: blur * 3))
            layer.stroke(path(0, 0), with: shading(rgb(colors.core), base * 0.3),
                         style: StrokeStyle(lineWidth: thickness * 2.2, lineCap: .round, lineJoin: .round))
        }

        // The ridge: stacked strokes of shrinking width — a linear ramp across
        // its thickness — red riding above, blue below, a faint green between.
        let ramp: [(Double, Double)] = [(1, 0.16), (0.72, 0.2), (0.46, 0.26), (0.22, 0.34)]
        let ridges: [(SIMD3<Float>, Double, Double, Double)] = [
            (fringe(colors.above, 1), 1, dx, -dy),
            (fringe(colors.mid, 0), 0.55, dx * 0.35, -dy * 0.35),
            (fringe(colors.below, 2), 1, -dx, dy),
            (rgb(colors.core), 0.9, 0, 0),
        ]
        ctx.drawLayer { layer in
            layer.addFilter(.blur(radius: blur))
            for (col, a, ox, oy) in ridges {
                let p = path(ox, oy)
                for (wm, am) in ramp {
                    layer.stroke(p, with: shading(col, base * a * am),
                                 style: StrokeStyle(lineWidth: max(0.6, thickness * wm), lineCap: .round, lineJoin: .round))
                }
            }
        }
    }

    /// The epicentre (light theme): a soft white wash at the source, under
    /// the band line, so the centre reads lighter than the band.
    private func drawCoreWash(_ ctx: inout GraphicsContext, _ pts: [CGPoint], ch: Double) {
        let g = config.g
        let f = frame
        let coreLight = max(0, min(3, g.coreLight))
        guard coreLight > 0, let first = pts.first, let last = pts.last else { return }
        let boost = max(0, min(2, coreLight - 1))
        let b1 = min(1, boost), b2 = max(0, boost - 1)
        let grow = 1 + 0.3 * boost
        let solid = (45 * b1 + 27 * b2) / 100
        let midStop = (40 + 25 * b1 + 15 * b2) / 100
        let midAlpha = min(1, 0.55 + 0.35 * b1 + 0.1 * b2)
        let endStop = (72 + 14 * b1 + 8 * b2) / 100
        let opacity = f.presence * min(1, f.glow * min(1, coreLight) * (1.6 + 1.4 * boost))
        guard opacity > 0.005 else { return }

        let cx = Double(size.width) / 2 + f.cx * f.w
        let cy = ch + f.cy
        let rx = 120 * g.coreLightWidth * grow * g.scale * f.w
        let ry = 70 * g.coreLightHeight * grow * g.scale * f.h + f.lift
        guard rx > 0, ry > 0 else { return }

        var below = Path()
        below.move(to: CGPoint(x: first.x, y: ch + 40))
        for pt in pts { below.addLine(to: pt) }
        below.addLine(to: CGPoint(x: last.x, y: ch + 40))
        below.closeSubpath()

        ctx.drawLayer { layer in
            layer.opacity = opacity
            layer.addFilter(.blur(radius: max(0.5, 8 * g.glowSize)))
            layer.clip(to: below)
            layer.translateBy(x: cx, y: cy)
            layer.scaleBy(x: 1, y: ry / rx)
            let white = Color.white
            layer.fill(
                Path(ellipseIn: CGRect(x: -rx, y: -rx, width: 2 * rx, height: 2 * rx)),
                with: .radialGradient(
                    Gradient(stops: [
                        .init(color: white, location: 0),
                        .init(color: white, location: solid),
                        .init(color: white.opacity(midAlpha), location: midStop),
                        .init(color: white.opacity(0), location: endStop),
                    ]),
                    center: .zero, startRadius: 0, endRadius: rx
                )
            )
        }
    }
}
