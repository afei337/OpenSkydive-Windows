// The Settings pane icons, drawn here rather than taken from SF Symbols: a rounded tile with a vertical
// gradient and a white glyph. Glyphs are laid out on a unit square (0…1, y down) and scaled to the tile.
import SwiftUI

struct SettingsIcon: View {
    @Environment(\.colorScheme) private var colorScheme
    let pane: SettingsPane
    var size: CGFloat = 22

    var body: some View {
        let rimOpacity = colorScheme == .dark ? 0.14 : 0.24
        Canvas { ctx, s in
            let r = CGRect(origin: .zero, size: s)
            let radius = s.width * 0.235
            let tile = Path(roundedRect: r, cornerRadius: radius, style: .continuous)
            ctx.clip(to: tile)
            ctx.fill(Path(r), with: .linearGradient(Gradient(colors: [pane.tint.top, pane.tint.bottom]),
                                                    startPoint: .zero, endPoint: CGPoint(x: 0, y: s.height)))
            // A faint light rim clipped strictly inside the upper edge, fading out before the sides/bottom
            // so dark mode never gets a white fringe around the rounded-square perimeter.
            let rimWidth = max(0.5, s.width / 64)
            let inset = rimWidth / 2
            let rim = Path(roundedRect: r.insetBy(dx: inset, dy: inset),
                           cornerRadius: max(0, radius - inset), style: .continuous)
            ctx.stroke(rim, with: .linearGradient(Gradient(colors: [.white.opacity(rimOpacity), .clear]),
                                                  startPoint: .zero, endPoint: CGPoint(x: 0, y: radius)),
                       lineWidth: rimWidth)
            ctx.drawLayer { layer in
                layer.translateBy(x: s.width * 0.5, y: s.height * 0.5)
                layer.scaleBy(x: s.width, y: s.height)
                layer.translateBy(x: -0.5, y: -0.5)
                Self.glyph(pane, in: &layer)
            }
        }
        .frame(width: size, height: size)
        .shadow(color: .black.opacity(0.18), radius: size / 40, y: size / 60)
        .accessibilityHidden(true)
    }

    /// Draws the white glyph; holes are cut with `destinationOut`, so the tile shows through them.
    private static func glyph(_ pane: SettingsPane, in ctx: inout GraphicsContext) {
        let white = GraphicsContext.Shading.color(.white)
        func cut(_ p: Path) { ctx.blendMode = .destinationOut; ctx.fill(p, with: white); ctx.blendMode = .normal }
        func line(_ p: Path, _ w: CGFloat) {
            ctx.stroke(p, with: white, style: StrokeStyle(lineWidth: w, lineCap: .round, lineJoin: .round))
        }
        switch pane {
        case .account:
            ctx.fill(circle(0.5, 0.38, 0.14), with: white)
            ctx.fill(Path { p in
                p.move(to: CGPoint(x: 0.24, y: 0.78))
                p.addCurve(to: CGPoint(x: 0.76, y: 0.78), control1: CGPoint(x: 0.26, y: 0.52), control2: CGPoint(x: 0.74, y: 0.52))
                p.closeSubpath()
            }, with: white)
        case .general:
            ctx.fill(gear(teeth: 8, outer: 0.34, root: 0.265), with: white)
            cut(circle(0.5, 0.5, 0.115))
        case .shortcuts:
            line(Path(roundedRect: CGRect(x: 0.2, y: 0.2, width: 0.6, height: 0.6), cornerRadius: 0.13, style: .continuous), 0.065)
            line(Path { $0.move(to: CGPoint(x: 0.37, y: 0.55)); $0.addLine(to: CGPoint(x: 0.5, y: 0.41))
                $0.addLine(to: CGPoint(x: 0.63, y: 0.55)) }, 0.07)
        case .voice:
            for (i, h) in [0.2, 0.42, 0.58, 0.42, 0.2].enumerated() {
                let x = 0.24 + Double(i) * 0.13
                ctx.fill(Path(roundedRect: CGRect(x: x - 0.04, y: 0.5 - h / 2, width: 0.08, height: h), cornerRadius: 0.04), with: white)
            }
        case .model:
            ctx.fill(sparkle(cx: 0.45, cy: 0.55, r: 0.29), with: white)
            ctx.fill(sparkle(cx: 0.72, cy: 0.27, r: 0.11), with: white)
        case .agents:
            let a = CGPoint(x: 0.5, y: 0.29), b = CGPoint(x: 0.29, y: 0.69), c = CGPoint(x: 0.71, y: 0.69)
            line(Path { $0.addLines([a, b, c, a]) }, 0.055)
            for p in [a, b, c] { ctx.fill(circle(p.x, p.y, 0.115), with: white) }
            for p in [a, b, c] { cut(circle(p.x, p.y, 0.045)) }
        case .service:
            for y in [0.21, 0.53] {
                ctx.fill(Path(roundedRect: CGRect(x: 0.19, y: y, width: 0.62, height: 0.26), cornerRadius: 0.07, style: .continuous), with: white)
                cut(circle(0.68, y + 0.13, 0.04))
                cut(Path(roundedRect: CGRect(x: 0.28, y: y + 0.11, width: 0.22, height: 0.04), cornerRadius: 0.02))
            }
        case .permissions:
            ctx.fill(shield, with: white)
            ctx.blendMode = .destinationOut
            ctx.stroke(Path { $0.addLines([CGPoint(x: 0.38, y: 0.5), CGPoint(x: 0.47, y: 0.59), CGPoint(x: 0.63, y: 0.41)]) },
                       with: white, style: StrokeStyle(lineWidth: 0.07, lineCap: .round, lineJoin: .round))
            ctx.blendMode = .normal
        }
    }

    private static func circle(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> Path {
        Path(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r))
    }

    /// A gear: flat-topped teeth between `root` and `outer`, centred in the unit square.
    private static func gear(teeth: Int, outer: CGFloat, root: CGFloat) -> Path {
        Path { p in
            let step = 2 * CGFloat.pi / CGFloat(teeth)
            func pt(_ a: CGFloat, _ r: CGFloat) -> CGPoint { CGPoint(x: 0.5 + r * cos(a), y: 0.5 + r * sin(a)) }
            for i in 0..<teeth {
                let a = CGFloat(i) * step
                let pts = [pt(a - step * 0.3, root), pt(a - step * 0.17, outer), pt(a + step * 0.17, outer), pt(a + step * 0.3, root)]
                if i == 0 { p.move(to: pts[0]) } else { p.addLine(to: pts[0]) }
                for q in pts.dropFirst() { p.addLine(to: q) }
                p.addArc(center: CGPoint(x: 0.5, y: 0.5), radius: root, startAngle: .radians(a + step * 0.3),
                         endAngle: .radians(a + step * 0.7), clockwise: false)
            }
            p.closeSubpath()
        }
    }

    /// A four-point star with concave sides.
    private static func sparkle(cx: CGFloat, cy: CGFloat, r: CGFloat) -> Path {
        Path { p in
            let c = CGPoint(x: cx, y: cy), k = r * 0.12
            let tips = [CGPoint(x: cx, y: cy - r), CGPoint(x: cx + r, y: cy), CGPoint(x: cx, y: cy + r), CGPoint(x: cx - r, y: cy)]
            p.move(to: tips[0])
            for i in 0..<4 {
                let next = tips[(i + 1) % 4]
                let ctrl = CGPoint(x: c.x + (tips[i].x + next.x - 2 * c.x) * k / r, y: c.y + (tips[i].y + next.y - 2 * c.y) * k / r)
                p.addQuadCurve(to: next, control: ctrl)
            }
            p.closeSubpath()
        }
    }

    private static let shield = Path { p in
        p.move(to: CGPoint(x: 0.5, y: 0.17))
        p.addCurve(to: CGPoint(x: 0.79, y: 0.29), control1: CGPoint(x: 0.6, y: 0.25), control2: CGPoint(x: 0.7, y: 0.28))
        p.addCurve(to: CGPoint(x: 0.5, y: 0.85), control1: CGPoint(x: 0.8, y: 0.58), control2: CGPoint(x: 0.68, y: 0.76))
        p.addCurve(to: CGPoint(x: 0.21, y: 0.29), control1: CGPoint(x: 0.32, y: 0.76), control2: CGPoint(x: 0.2, y: 0.58))
        p.addCurve(to: CGPoint(x: 0.5, y: 0.17), control1: CGPoint(x: 0.3, y: 0.28), control2: CGPoint(x: 0.4, y: 0.25))
        p.closeSubpath()
    }
}
