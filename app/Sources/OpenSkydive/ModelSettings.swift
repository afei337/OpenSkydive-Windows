// Model settings: the vision/agent provider (written to config.json), speed, custom instructions
// and resetting the agent's memory.
import SwiftUI

struct ModelSettings: View {
    @ObservedObject var config: ConfigFile
    @ObservedObject var supervisor: ServiceSupervisor
    @State private var memoryNote = ""

    var body: some View {
        SettingsPage(pane: .model) {
            Section("Provider") {
                Picker("Active provider", selection: $config.active) {
                    ForEach(config.providers) { Text($0.name).tag($0.name) }
                }
                if let i = config.activeIndex {
                    TextField("Name", text: Binding(
                        get: { config.providers[i].name },
                        set: { config.renameActive(to: $0) }
                    ))
                    TextField("Base URL", text: $config.providers[i].baseUrl)
                    TextField("Model", text: $config.providers[i].model)
                    Picker("Coordinates", selection: $config.providers[i].convention) {
                        ForEach(ConfigFile.conventions, id: \.self) { Text($0).tag($0) }
                    }
                    Toggle("Stream responses", isOn: $config.providers[i].stream)
                    TextField("API key environment variable", text: $config.providers[i].apiKeyEnv, prompt: Text("none (local)"))
                }
                HStack {
                    Button("Add provider") { config.addProvider() }
                    Button("Remove") { config.removeActive() }.disabled(config.providers.count < 2)
                }
            }
            Section("Agent") {
                Picker("Decider", selection: $config.decider) {
                    Text("Auto (attached MCP agent, else built-in)").tag("auto")
                    Text("Attached MCP agent").tag("mcp")
                    Text("Built-in planner").tag("local")
                }
                Picker("Planner provider", selection: $config.agentProvider) {
                    Text("Same as vision provider").tag("")
                    ForEach(config.providers) { Text("\($0.name) (\($0.model))").tag($0.name) }
                }
                Picker("Claude Code model", selection: $config.claudeModel) {
                    Text("Default (Claude Code setting)").tag("")
                    Text("Sonnet (faster)").tag("sonnet")
                    Text("Opus").tag("opus")
                    Text("Haiku (fastest)").tag("haiku")
                }
                Text("Decider and planner provider take effect on the next task after Save. Claude Code model applies when launching `openskydive claude` (use `/model sonnet` inside a running session).")
                    .font(.caption).foregroundStyle(.secondary)
                Picker("Model speed", selection: $config.speed) {
                    Text("Fast").tag("fast")
                    Text("Balanced").tag("balanced")
                    Text("Thorough").tag("thorough")
                }
                .pickerStyle(.segmented)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Custom instructions")
                    TextEditor(text: $config.instructions)
                        .font(.system(size: 12))
                        .frame(height: 72)
                        .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color.primary.opacity(0.12)))
                }
                HStack {
                    Button("Reset memory…", role: .destructive, action: resetMemory)
                    if !memoryNote.isEmpty { Text(memoryNote).font(.caption).foregroundStyle(.secondary) }
                }
            }
            Section {
                HStack {
                    Button("Save") { config.save() }.keyboardShortcut("s")
                    Button("Save and restart service") {
                        config.save()
                        supervisor.restartOwnedService()
                    }
                    .disabled(!supervisor.ownsService)
                    Spacer()
                    if let e = config.error { Text(e).foregroundStyle(.red).font(.caption) }
                    else if config.savedAt != nil { Text("Saved").foregroundStyle(.secondary).font(.caption) }
                }
            } footer: {
                Text("Written to \(config.url.path). The service reads it when it starts. Only local-qwen4 has been measured; check a new model's coordinate convention before relying on it.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    /// Asks the agent loop to forget, then removes its memory file if one exists.
    private func resetMemory() {
        let alert = NSAlert()
        alert.messageText = String(ui: "Reset what OpenSkydive remembers?")
        alert.informativeText = String(ui: "Learned preferences and past task notes are deleted. Settings stay.")
        alert.addButton(withTitle: String(ui: "Reset"))
        alert.addButton(withTitle: String(ui: "Cancel"))
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        Task {
            var req = URLRequest(url: supervisor.baseURL.appendingPathComponent("agent/memory/reset"))
            req.httpMethod = "POST"
            let status = (try? await URLSession.shared.data(for: req))?.1 as? HTTPURLResponse
            let file = ConnectedAgents.logURL.deletingLastPathComponent().appendingPathComponent("agent-memory.json")
            let removed = (try? FileManager.default.removeItem(at: file)) != nil
            memoryNote = status?.statusCode == 200 || removed ? String(ui: "Memory cleared") : String(ui: "Nothing to clear yet")
        }
    }
}
