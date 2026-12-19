// The Settings sidebar, laid out like System Settings: the app row on top, then the panes in groups with
// their drawn icons. Also the page frame every pane uses: a header card (large icon, title, one sentence)
// above the pane's grouped form.
import SwiftUI

struct SettingsSidebar: View {
    @ObservedObject var supervisor: ServiceSupervisor
    @Binding var selection: SettingsPane
    let query: String

    var body: some View {
        List(selection: Binding(get: { selection }, set: { if let p = $0 { selection = p } })) {
            if query.isEmpty {
                // Not a tagged row: a second selectable row for Service would highlight with it.
                Section { Button { selection = .service } label: { appRow }.buttonStyle(.plain) }
            }
            ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
                Section {
                    ForEach(group) { pane in
                        Label { Text(pane.title) } icon: { SettingsIcon(pane: pane, size: 22) }
                            .labelStyle(SidebarRowLabel())
                            .tag(pane)
                    }
                }
            }
            if groups.isEmpty {
                Text("No results for “\(query)”").foregroundStyle(.secondary)
            }
        }
        .listStyle(.sidebar)
    }

    private var groups: [[SettingsPane]] {
        SettingsPane.groups.map { $0.filter { $0.matches(query) } }.filter { !$0.isEmpty }
    }

    /// The app in place of System Settings' account row: icon, name, service state. Selecting it opens Service.
    private var appRow: some View {
        HStack(spacing: 10) {
            AppIconTile(size: 30)
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: "OpenSkydive").font(.system(size: 13, weight: .semibold))
                Text(serviceLine).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .padding(.vertical, 3)
    }

    private var serviceLine: String {
        let version = supervisor.health?.version.map { " · v\($0)" } ?? ""
        switch supervisor.mode {
        case .probing: return String(ui: "Looking for the service…")
        case .starting: return String(ui: "Service starting…")
        case .external, .owned: return String(ui: "Service running") + version
        case .down: return String(ui: "Service stopped")
        }
    }
}

/// Icon and title with System Settings' spacing.
private struct SidebarRowLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 8) { configuration.icon; configuration.title }.padding(.vertical, 1)
    }
}

/// A pane's page: the header card, then the pane's sections in one grouped form on the window glass.
struct SettingsPage<Content: View>: View {
    let pane: SettingsPane
    @ViewBuilder var content: Content

    var body: some View {
        Form {
            Section { SettingsPageHeader(pane: pane) }
            content
        }
        .formStyle(.grouped)
        .scrollContentBackground(.hidden)
    }
}

struct SettingsPageHeader: View {
    let pane: SettingsPane

    var body: some View {
        VStack(spacing: 8) {
            SettingsIcon(pane: pane, size: 60)
            Text(pane.title).font(.system(size: 22, weight: .bold))
            Text(pane.summary)
                .font(.system(size: 13)).foregroundStyle(.secondary)
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 12)
        .padding(.horizontal, 8)
    }
}
