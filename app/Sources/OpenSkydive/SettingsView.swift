// Settings window, laid out like System Settings: a sidebar with search and drawn pane icons
// (SettingsSidebar) beside the selected pane. The window is Liquid Glass (WindowGlass).
import SwiftUI

struct SettingsView: View {
    @ObservedObject var supervisor: ServiceSupervisor
    var onboarding: () -> Void
    @StateObject private var config = ConfigFile()
    @State private var pane = SettingsView.shownPane ?? SettingsPane.initial
    /// The open pane, kept for the rebuild a language change makes (LocalizedRoot), so the window stays on it.
    private static var shownPane: SettingsPane?
    private static let paneRequested = Notification.Name("OpenSkydiveSettingsPaneRequested")

    /// Shows `pane` in the Settings window: the open window switches to it, a new one starts on it.
    static func request(_ pane: SettingsPane) {
        shownPane = pane
        NotificationCenter.default.post(name: paneRequested, object: pane)
    }
    @State private var query = SettingsPane.initialQuery

    var body: some View {
        NavigationSplitView {
            SettingsSidebar(supervisor: supervisor, selection: $pane, query: query)
                .frame(minWidth: 230)
                .navigationSplitViewColumnWidth(min: 230, ideal: 230, max: 230)
                .toolbar(removing: .sidebarToggle)
        } detail: {
            page
                .id(pane)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .searchable(text: $query, placement: .sidebar, prompt: "Search")
        .onChange(of: pane) { _, p in Self.shownPane = p }
        .onReceive(NotificationCenter.default.publisher(for: Self.paneRequested)) { n in
            if let p = n.object as? SettingsPane { query = ""; pane = p }
        }
        .onChange(of: query, initial: true) {
            // The first match opens as you type, as in System Settings.
            if let first = SettingsPane.allCases.first(where: { $0.matches(query) }), !pane.matches(query) { pane = first }
        }
        .background(WindowGlass())
        .frame(width: 780, height: 620)
    }

    @ViewBuilder private var page: some View {
        switch pane {
        case .account: AccountSettings(supervisor: supervisor)
        case .general: GeneralSettings()
        case .shortcuts: SettingsPage(pane: .shortcuts) { ShortcutSettingsSection(settings: AppSettings.shared) }
        case .voice: SettingsPage(pane: .voice) { VoiceSettingsSection(settings: AppSettings.shared) }
        case .model: ModelSettings(config: config, supervisor: supervisor)
        case .agents: AgentsSettings()
        case .service: ServiceSettings(supervisor: supervisor)
        case .permissions: PermissionsSettings(onboarding: onboarding)
        }
    }
}

struct GeneralSettings: View {
    @ObservedObject var settings = AppSettings.shared

    var body: some View {
        SettingsPage(pane: .general) {
            Section("App") {
                Toggle("Show OpenSkydive in the Dock", isOn: $settings.showInDock)
                Text("Off: OpenSkydive runs from the menu bar only and leaves the app switcher.")
                    .font(.caption).foregroundStyle(.secondary)
                LanguagePicker()
            }
            Section("While it works") {
                LabeledContent("Command bar size") {
                    HStack {
                        Slider(value: $settings.hudScale, in: HUDScale.range, step: HUDScale.step).frame(width: 200)
                        Text(verbatim: "\(Int((settings.hudScale * 100).rounded()))%").monospacedDigit().frame(width: 44, alignment: .trailing)
                    }
                }
                Text("Text and size change together. In the bar: ⌘- smaller, ⌘= larger, ⌘0 default; or say \"make the bar smaller\".")
                    .font(.caption).foregroundStyle(.secondary)
                LabeledContent("Mouse speed") {
                    Slider(value: $settings.mouseSpeed, in: 0.5...2).frame(width: 200).disabled(true)
                }
                Text("Reserved: today every click happens in the background and the pointer never moves.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            Section("Help") {
                LabeledContent("Questions or problems?") {
                    Button("Contact Support") { SupportWindow.shared.show() }
                }
                Text("Chat with the OpenSkydive team. Signed in, support sees your account; otherwise you chat as a guest.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}
