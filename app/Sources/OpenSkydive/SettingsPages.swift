// Settings panes for Connected Agents, Service and Permissions.
import SwiftUI

struct AgentsSettings: View {
    @State private var agents: [AgentUsage] = []

    var body: some View {
        SettingsPage(pane: .agents) {
            Section {
                if agents.isEmpty {
                    Text("No agent has called the service yet.").foregroundStyle(.secondary)
                }
                ForEach(agents) { a in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(a.client).font(.system(size: 13, weight: .semibold))
                            Text("Last: \(a.lastCall) · \(ConnectedAgents.display(a.lastSeen))")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(a.unit == "runs" ? "\(a.calls) runs" : "\(a.calls) calls").monospacedDigit()
                        if a.failures > 0 { Text("· \(a.failures) failed").foregroundStyle(.orange).monospacedDigit() }
                    }
                }
            } header: {
                HStack {
                    Text("Connected agents")
                    Spacer()
                    Button { agents = ConnectedAgents.load() } label: { Image(systemName: "arrow.clockwise") }
                        .buttonStyle(.borderless)
                        .help("Reload the connected agents")
                        .accessibilityLabel("Reload")
                }
            } footer: {
                Text("From \(ConnectedAgents.logURL.path). Register an agent with its MCP config pointing at http://127.0.0.1:\(String(AppSettings.shared.servicePort))/mcp.")
                    .font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .onAppear { agents = ConnectedAgents.load() }
    }
}

struct ServiceSettings: View {
    @ObservedObject var supervisor: ServiceSupervisor

    var body: some View {
        SettingsPage(pane: .service) {
            Section("Service") {
                LabeledContent("Status", value: supervisor.status)
                LabeledContent("Endpoint", value: supervisor.baseURL.appendingPathComponent("mcp").absoluteString)
                LabeledContent("Version", value: supervisor.health?.version ?? "—")
                LabeledContent("Vision provider", value: supervisor.health?.provider ?? "—")
                LabeledContent("Model", value: supervisor.health?.model ?? "—")
                LabeledContent("MCP tools", value: supervisor.health?.models?.mcpLabel ?? "—")
                    .help(supervisor.health?.models?.mcpHelp ?? "")
                LabeledContent("Started", value: supervisor.health?.started.map(ConnectedAgents.display) ?? "—")
            }
            Section {
                HStack {
                    Button("Restart service") { supervisor.restartOwnedService() }.disabled(!supervisor.ownsService)
                    Button("Open service log") { NSWorkspace.shared.open(ConnectedAgents.logURL) }
                }
            } footer: {
                Text(supervisor.ownsService
                     ? "The app hosts this service and stops it when you quit."
                     : "Another process (for example a LaunchAgent) runs this service; restart it there to apply changes.")
                    .font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

/// Live status of each macOS approval, with a way to ask for the missing ones.
struct PermissionsSettings: View {
    var onboarding: () -> Void
    @StateObject private var status = PermissionStatus()

    var body: some View {
        SettingsPage(pane: .permissions) {
            Section {
                ForEach(Permission.allCases) { p in
                    let granted = status.granted[p] == true
                    HStack(alignment: .top, spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.title)
                            Text(p.detail).font(.caption).foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer()
                        if granted {
                            Label("Granted", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                        } else {
                            Button("Allow…") { p.request() }
                        }
                    }
                }
            } footer: {
                Text("macOS ties each approval to OpenSkydive.app. Turning one off in System Settings takes effect at once.")
                    .font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            Section { Button("Review permissions…", action: onboarding) }
        }
    }
}
