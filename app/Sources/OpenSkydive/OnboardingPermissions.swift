// Onboarding page 2: the three macOS approvals with live status and a Grant action each, beside a demo
// of the part people get stuck on: dragging OpenSkydive from the helper panel into a System Settings
// list and switching it on. Continue unlocks once everything is granted; Set up later moves on anyway.
import SwiftUI

struct PermissionsPage: View {
    @ObservedObject var status: PermissionStatus
    var next: () -> Void
    @State private var start = Date()

    var body: some View {
        HStack(alignment: .center, spacing: 48) {
            TimelineView(.animation) { ctx in
                PermissionDemo(t: loopTime(ctx.date, since: start, period: PermissionDemo.period))
            }
            VStack(alignment: .leading, spacing: 0) {
                Text("Give OpenSkydive a hand").font(.system(size: 36, weight: .bold)).tracking(-1.2)
                    .foregroundStyle(Onb.headline).lineLimit(2).minimumScaleFactor(0.8)
                Text("Three macOS approvals let it see, click and listen while it works in the background. You can take them back any time in System Settings.")
                    .font(.system(size: 14)).foregroundStyle(Onb.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 10)
                VStack(spacing: 0) {
                    ForEach(Array(Permission.allCases.enumerated()), id: \.element) { i, p in
                        if i > 0 { Divider().overlay(Color.white.opacity(0.08)) }
                        PermissionRow(permission: p, granted: status.granted[p] == true)
                    }
                }
                .background(RoundedRectangle(cornerRadius: 18).fill(Color.white.opacity(0.07)))
                .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Color.white.opacity(0.1)))
                .padding(.top, 22)
                HStack(spacing: 12) {
                    Text("Not in the list?").font(.system(size: 12, weight: .semibold))
                    Text("Drag this tile into it.").font(.system(size: 12)).foregroundStyle(Onb.secondary)
                    Spacer()
                    AppTile().fixedSize()
                }
                .padding(.top, 14)
                Spacer(minLength: 16)
                OnbPrimaryButton(title: String(ui: "Continue"), wide: true, action: next)
                    .disabled(!status.allGranted)
                Button(action: next) {
                    Text("Set up later").font(.system(size: 15, weight: .medium)).foregroundStyle(Onb.secondary)
                        .frame(maxWidth: .infinity).frame(height: 36).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.top, 6)
            }
            .frame(width: 450)
        }
        .padding(.top, 64)
        .padding(.horizontal, 48)
        .padding(.bottom, 28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// One approval: its symbol, name and purpose, and Grant access or a granted check.
struct PermissionRow: View {
    let permission: Permission
    let granted: Bool

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: permission.symbol)
                .font(.system(size: 17, weight: .semibold))
                .frame(width: 38, height: 38)
                .background(RoundedRectangle(cornerRadius: 10).fill(Color.white.opacity(0.1)))
            VStack(alignment: .leading, spacing: 2) {
                Text(permission.title).font(.system(size: 15, weight: .semibold))
                Text(permission.detail).font(.system(size: 11)).foregroundStyle(Onb.secondary)
                    .lineLimit(3).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            if granted {
                Label("Granted", systemImage: "checkmark.circle.fill")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Color(hex: 0x5fd88a))
            } else {
                Button { permission.request() } label: {
                    HStack(spacing: 5) {
                        Text("Grant access")
                        Image(systemName: "arrow.up.right")
                    }
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Onb.peach)
                    .padding(.horizontal, 12)
                    .frame(height: 30)
                    .background(Capsule().fill(Onb.ember.opacity(0.22)))
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }
}

/// The app bundle as a draggable tile; dropping it on a System Settings privacy list adds the app.
struct AppTile: View {
    var body: some View {
        HStack(spacing: 8) {
            BrandBadge(size: 28)
            Text(verbatim: "OpenSkydive").font(.system(size: 13, weight: .semibold))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color.primary.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.primary.opacity(0.12)))
        .onDrag { NSItemProvider(object: Bundle.main.bundleURL as NSURL) }
        .help("Drag into the list in System Settings")
    }
}
