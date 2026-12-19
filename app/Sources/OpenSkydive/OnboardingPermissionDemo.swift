// The permissions page's demo, 9 seconds in a loop: a System Settings privacy list with the helper
// panel docked under it; your pointer drags the OpenSkydive tile into the list and switches it on.
import SwiftUI

struct PermissionDemo: View {
    let t: Double
    static let period = 9.0
    static let size = CGSize(width: 440, height: 340)
    static let window = CGRect(x: 20, y: 18, width: 400, height: 250)
    static let panel = CGRect(x: 110, y: 280, width: 310, height: 48)
    static let tile = CGPoint(x: 372, y: 304)
    static let drop = CGPoint(x: 270, y: 179)
    static let toggle = CGPoint(x: 380, y: 179)
    static let rest = CGPoint(x: 300, y: 226)

    private var added: Double { ramp(t, 2.4, 2.7) * reset }
    private var on: Double { ramp(t, 3.7, 3.95) }
    private var reset: Double { 1 - ramp(t, 8.3, 8.8) }

    var body: some View {
        DemoStage(size: Self.size) {
            DemoWindow(title: "", frame: Self.window) {
                HStack(spacing: 0) { sidebar; pane }
            }
            helperPanel
            if t > 1.15 && t < 2.45 {
                DemoTile().scaleEffect(0.9).opacity(0.85).position(x: pointer.x - 4, y: pointer.y + 4)
            }
            ClickRipple(t: t, clicks: [(3.7, Self.toggle)])
            DemoPointer(kind: .you, at: pointer)
        }
    }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach([70, 54, 62], id: \.self) { w in
                Capsule().fill(Color.black.opacity(0.1)).frame(width: CGFloat(w), height: 7)
            }
            HStack(spacing: 6) {
                RoundedRectangle(cornerRadius: 4).fill(Color(hex: 0x2f7cf6)).frame(width: 14, height: 14)
                    .overlay(Image(systemName: "hand.raised.fill").font(.system(size: 8)).foregroundStyle(.white))
                Text("Privacy & Security").font(.system(size: 10, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.7)
            }
            .padding(.horizontal, 5)
            .frame(height: 24)
            .background(RoundedRectangle(cornerRadius: 6).fill(Color.black.opacity(0.08)))
            ForEach([58, 66], id: \.self) { w in
                Capsule().fill(Color.black.opacity(0.1)).frame(width: CGFloat(w), height: 7)
            }
        }
        .padding(.horizontal, 8)
        .padding(.top, 12)
        .frame(width: 124, alignment: .topLeading)
        .frame(maxHeight: .infinity, alignment: .topLeading)
        .background(Color(hex: 0xe6e9f0))
    }

    private var pane: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Accessibility").font(.system(size: 13, weight: .bold)).foregroundStyle(.black.opacity(0.8))
                .frame(height: 24)
            VStack(spacing: 0) {
                listRow(icon: Color(hex: 0x9aa4b5), name: nil, on: 1)
                Divider()
                listRow(icon: Color(hex: 0xc0a58a), name: nil, on: 0)
                if added > 0 {
                    Divider()
                    listRow(icon: nil, name: "OpenSkydive", on: on * reset)
                        .opacity(added)
                        .background(Onb.ember.opacity(0.12 * (1 - ramp(t, 4.4, 5.4)) * added))
                }
                Spacer(minLength: 0)
            }
            .background(RoundedRectangle(cornerRadius: 8).fill(Color.black.opacity(0.035)))
            .padding(.top, 14)
        }
        .padding(.horizontal, 14)
        .padding(.top, 8)
        .padding(.bottom, 12)
    }

    private func listRow(icon: Color?, name: String?, on: Double) -> some View {
        HStack(spacing: 8) {
            if let icon {
                RoundedRectangle(cornerRadius: 5).fill(icon).frame(width: 18, height: 18)
            } else {
                BrandBadge(size: 20)
            }
            if let name {
                Text(verbatim: name).font(.system(size: 11, weight: .medium)).foregroundStyle(.black.opacity(0.85))
            } else {
                Capsule().fill(Color.black.opacity(0.12)).frame(width: 80, height: 7)
            }
            Spacer()
            DemoSwitch(on: on)
        }
        .padding(.horizontal, 10)
        .frame(height: 34)
    }

    /// The drag helper as it docks under System Settings: what to do, and the tile to drag.
    private var helperPanel: some View {
        HStack(spacing: 10) {
            Text("Drop **OpenSkydive** onto the list above, then switch it on")
                .font(.system(size: 10)).foregroundStyle(.white.opacity(0.85))
                .lineLimit(2).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            DemoTile()
        }
        .padding(.horizontal, 12)
        .frame(width: Self.panel.width, height: Self.panel.height)
        .background(RoundedRectangle(cornerRadius: 14).fill(Color(white: 0.13, opacity: 0.92)))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Color.white.opacity(0.16)))
        .environment(\.colorScheme, .dark)
        .position(x: Self.panel.midX, y: Self.panel.midY)
    }

    private var pointer: CGPoint {
        track(t, [(0, Self.rest), (0.4, Self.rest), (1.0, Self.tile), (1.2, Self.tile), (2.3, Self.drop),
                  (2.6, Self.drop), (3.5, Self.toggle), (3.8, Self.toggle), (4.6, Self.rest)])
    }
}

/// The small OpenSkydive tile the demo drags.
private struct DemoTile: View {
    var body: some View {
        HStack(spacing: 5) {
            BrandBadge(size: 18)
            Text(verbatim: "OpenSkydive").font(.system(size: 10, weight: .semibold)).foregroundStyle(.white)
        }
        .padding(.horizontal, 7)
        .frame(height: 28)
        .background(RoundedRectangle(cornerRadius: 7).fill(Color.white.opacity(0.12)))
        .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Color.white.opacity(0.2)))
        .background(RoundedRectangle(cornerRadius: 7).fill(Color(white: 0.18)))
    }
}
