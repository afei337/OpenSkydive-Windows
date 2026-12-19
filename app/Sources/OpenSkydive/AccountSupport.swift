// Settings > Account > Troubleshooting: the User ID a user quotes to support, the usage-log switch
// (docs/usage-log.md) and the log upload sheet.
import AppKit
import SwiftUI

struct AccountSupportSection: View {
    @ObservedObject var model: AccountModel
    @Binding var showLogs: Bool
    @State private var copied = false

    var body: some View {
        Section {
            if let id = model.status.userId {
                LabeledContent("User ID") {
                    HStack(spacing: 6) {
                        Text(id).font(.system(.callout, design: .monospaced)).textSelection(.enabled)
                            .lineLimit(1).truncationMode(.middle)
                        Button(copied ? String(ui: "Copied") : String(ui: "Copy")) { copy(id) }
                    }
                }
            }
            Toggle("Share usage log", isOn: Binding(
                get: { model.status.usageLog },
                set: { on in Task { await model.run { try await model.client.usageLog(on) } } }))
            Button("Send logs to support…") { showLogs = true }
        } header: {
            Text("Troubleshooting")
        } footer: {
            Text("Give support your User ID to have a problem looked at. The usage log records which kind of action ran on which app and whether it worked; it never sends what you type or say, what is on screen, or any file.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    private func copy(_ id: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(id, forType: .string)
        copied = true
        Task { try? await Task.sleep(for: .seconds(2)); copied = false }
    }
}
