// Brand drawing. The bundle carries the rendered assets from design/; this code draws a fallback
// (the split ring with a white pointer on a black tile, after design/src/ring.js)
// when they are absent, and renders the placeholder iconset. Pure Core Graphics, so it works offscreen.
import AppKit

enum BrandMark {
    /// Moves the origin to `c` and scales mark units by `scale`, y pointing down as in the SVG.
    static func enterMark(_ ctx: CGContext, center c: CGPoint, scale: CGFloat) {
        ctx.translateBy(x: c.x, y: c.y)
        ctx.scaleBy(x: scale, y: -scale)
    }

    static func image(size: CGSize, draw: @escaping (CGContext, CGRect) -> Void) -> NSImage {
        NSImage(size: size, flipped: false) { rect in
            guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
            draw(ctx, rect)
            return true
        }
    }

    /// Full icon, after design/src/concepts.js iconSvg: black tile on the 824/1024 grid, ring at 0.86 × ringScale,
    /// soft grey bevel inside the edge.
    static func appIcon(size: CGFloat) -> NSImage {
        image(size: CGSize(width: size, height: size)) { ctx, r in
            let u = r.width / 1024, tileRect = r.insetBy(dx: 100 * u, dy: 100 * u)
            let tile = CGPath(roundedRect: tileRect, cornerWidth: 185 * u, cornerHeight: 185 * u, transform: nil)
            ctx.saveGState()
            ctx.setShadow(offset: CGSize(width: 0, height: -10 * u), blur: 20 * u, color: rgb(0, 0.3))
            ctx.addPath(tile)
            ctx.setFillColor(rgb(0x111213))
            ctx.fillPath()
            ctx.restoreGState()
            ctx.saveGState()
            ctx.addPath(tile)
            ctx.clip()
            ctx.drawLinearGradient(gradient([(0, 0x151618, 1), (1, 0x111213, 1)]),
                                   start: CGPoint(x: 0, y: tileRect.maxY), end: CGPoint(x: 0, y: tileRect.minY), options: [])
            ctx.addPath(tile)
            ctx.setStrokeColor(rgb(0x7a7a7a, 0.8))
            ctx.setLineWidth(14 * u)
            ctx.strokePath()
            enterMark(ctx, center: CGPoint(x: r.midX, y: r.midY), scale: u * 0.86 * ringScale)
            drawRing(ctx)
            ctx.restoreGState()
            ctx.addPath(tile)
            ctx.setStrokeColor(rgb(0x9a9a9a, 0.9))
            ctx.setLineWidth(max(0.5, 2 * u))
            ctx.strokePath()
        }
    }

    /// Menu-bar template after ring.js splitRingMenubar: the split ring with wider cuts and the pointer.
    static func menuBarImage() -> NSImage {
        if let img = Bundle.main.image(forResource: "MenuBarTemplate") {
            img.isTemplate = true
            return img
        }
        let img = image(size: CGSize(width: 18, height: 18)) { ctx, r in
            let s = 0.5 * 16.4 / R
            enterMark(ctx, center: CGPoint(x: r.midX, y: r.midY), scale: s)
            ctx.saveGState()
            clipRing(ctx, cutWidth: 1.3 / s)
            ctx.setFillColor(.black)
            ctx.fill(CGRect(x: -R, y: -R, width: 2 * R, height: 2 * R))
            ctx.restoreGState()
            ctx.addPath(pointer)
            ctx.setFillColor(.black)
            ctx.fillPath()
        }
        img.isTemplate = true
        return img
    }

    /// Cursor-companion glyph after concepts.js glyphSvg: the mark on a dark coin, at 1.06 × ringScale.
    static func companionImage(diameter d: CGFloat) -> NSImage {
        if let img = Bundle.main.image(forResource: "companion-256") { return img }
        return image(size: CGSize(width: d, height: d)) { ctx, r in
            enterMark(ctx, center: CGPoint(x: r.midX, y: r.midY), scale: d / 1024 * 1.06 * ringScale)
            ctx.addEllipse(in: CGRect(x: -452, y: -452, width: 904, height: 904))
            ctx.setFillColor(rgb(0x141516))
            ctx.fillPath()
            drawRing(ctx)
        }
    }

    /// Writes AppIcon.iconset (16…1024 px) for iconutil.
    static func writeIconset(to dir: URL) throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        for base in [16, 32, 128, 256, 512] {
            for scale in [1, 2] {
                let px = base * scale
                let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8,
                                           samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                           colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
                NSGraphicsContext.saveGraphicsState()
                NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
                appIcon(size: CGFloat(px)).draw(in: NSRect(x: 0, y: 0, width: px, height: px))
                NSGraphicsContext.restoreGraphicsState()
                let name = scale == 1 ? "icon_\(base)x\(base).png" : "icon_\(base)x\(base)@2x.png"
                try rep.representation(using: .png, properties: [:])!.write(to: dir.appendingPathComponent(name))
            }
        }
    }
}
