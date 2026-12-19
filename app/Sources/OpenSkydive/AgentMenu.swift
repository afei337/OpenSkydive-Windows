// The Agent capsule in the command bar's status row: a GlassDropdown whose card picks, with checkmarks,
// the decider mode, the attached MCP agent, the Claude Code model (applied when that session next starts)
// and the built-in planner model (POST /agent/decider). Hovering its last row, "Thinking · <level> ›",
// opens a second card to its right: the thinking levels of whoever decides now (Claude Code, or the
// planner model in use), also picked with a checkmark.
import SwiftUI

struct AgentMenu: View {
    @ObservedObject var model: HUDModel
    @ObservedObject var supervisor: ServiceSupervisor
    let models: ModelStatus
    let decider: DeciderStatus
    @State private var open = false
    /// The thinking levels card is shown beside the main card.
    @State private var levelsShown = false

    var body: some View {
        // The panel grows by HUDController.menuExtra while `expanded` and `menuOpen` are set: the card needs that room.
        GlassDropdown(isOpen: $open, onRoomNeeded: { model.menu("agent", needsRoom: $0) },
                      side: levelsShown && thinking != nil ? { dismiss in AnyView(levelCard(dismiss)) } : nil) {
            HStack(spacing: Pill.spacing) {
                Image(systemName: models.agentSymbol)
                Text("Agent · \(HUDView.agentTitle(models.agentLabel))").lineLimit(1)
                    // Fill the row up to the gear: the chevron sits at the capsule's right end.
                    .frame(maxWidth: .infinity, alignment: .leading)
                PillChevron(open: open).animation(.spring(duration: 0.3), value: open)
            }
        } rows: { dismiss in
            VStack(alignment: .leading, spacing: 0) {
                main(dismiss)
            }
            .padding(6)
            .frame(minWidth: 250, alignment: .leading)
        }
        // A run (or anything else) that collapses the panel closes the card with it.
        .onChange(of: model.expanded) { _, e in if !e && open { open = false } }
        .onChange(of: open) { _, o in if !o { levelsShown = false } }
        // `--agent-menu-open` opens the card once after launch (`--agent-menu-levels` with the levels card
        // beside it), for scripted screenshots.
        .onAppear {
            guard CommandLine.arguments.contains("--agent-menu-open") else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                levelsShown = CommandLine.arguments.contains("--agent-menu-levels")
                open = true
            }
        }
    }

    @ViewBuilder private func main(_ dismiss: @escaping () -> Void) -> some View {
        header("Decider mode")
        item(Text("Auto (MCP agent if attached)"), decider.decider == "auto", dismiss) { ["decider": "auto"] }
        item(Text("MCP agent only"), decider.decider == "mcp", dismiss) { ["decider": "mcp"] }
        item(Text("Built-in planner"), decider.decider == "local", dismiss) { ["decider": "local"] }
        if !decider.bridges.isEmpty {
            separator
            header("Attached MCP agents")
            ForEach(decider.bridges) { b in
                item(Text(verbatim: b.label), decider.delegating && b.active, dismiss) { ["decider": "auto", "bridge_id": b.id] }
            }
        }
        if claudeAttached, let names = decider.claude_models, !names.isEmpty {
            separator
            header("Claude Code model · next start")
            ForEach(names, id: \.self) { m in
                item(Text(verbatim: MenuNames.label(m)), decider.claude_model == m, dismiss) { ["claude_model": m] }
            }
        }
        if !decider.providers.isEmpty {
            separator
            header("Built-in planner model")
            ForEach(decider.providers) { p in
                item(Text(verbatim: "\(p.model) · \(p.kind) (\(p.name))"), !decider.delegating && decider.provider == p.name, dismiss) {
                    ["decider": "local", "provider": p.name]
                }
            }
        }
        if let t = thinking {
            separator
            GlassMenuRow(title: Text("Thinking"), checked: false, detail: Text(verbatim: MenuNames.label(t.picked)), chevron: true,
                         hovered: { if $0 { levelsShown = true } }) {
                levelsShown.toggle()
            }
        }
    }

    /// The card beside the main one: whose levels these are, then the levels with a checkmark.
    @ViewBuilder private func levelCard(_ dismiss: @escaping () -> Void) -> some View {
        if let t = thinking {
            VStack(alignment: .leading, spacing: 0) {
                Text(verbatim: t.target)
                    .font(.system(size: 12, weight: .semibold)).foregroundStyle(.secondary).lineLimit(1)
                    .padding(.horizontal, 10).padding(.top, 6).padding(.bottom, 3)
                ForEach(t.options, id: \.self) { o in
                    item(Text(verbatim: MenuNames.label(o)), o == t.picked, dismiss, inLevels: true) { t.body(o) }
                }
            }
            .padding(6)
            .frame(minWidth: 140, alignment: .leading)
        }
    }

    /// Whose thinking level the menu sets: Claude Code while it decides, else the planner model in use.
    private struct Thinking {
        let target: String
        let options: [String]
        let picked: String
        let body: (String) -> [String: Any]
    }

    private var claudeAttached: Bool { decider.bridges.contains { $0.client.lowercased().contains("claude") } }

    private var thinking: Thinking? {
        if decider.delegating, claudeAttached, let efforts = decider.claude_efforts, !efforts.isEmpty {
            return Thinking(target: String(ui: "Claude Code · next start"), options: efforts,
                            picked: decider.claude_effort ?? "") { ["claude_effort": $0] }
        }
        guard !decider.delegating, let p = decider.providers.first(where: { $0.name == decider.provider }),
              let levels = p.levels, !levels.isEmpty else { return nil }
        return Thinking(target: p.model, options: levels, picked: p.level ?? "") { ["provider": p.name, "reasoning": $0] }
    }

    private func header(_ title: LocalizedStringKey) -> some View {
        Text(title)
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(.secondary)
            .padding(.horizontal, 10)
            .padding(.top, 6)
            .padding(.bottom, 3)
    }

    private var separator: some View {
        Rectangle().fill(Color.white.opacity(0.14)).frame(height: 1).padding(.horizontal, 10).padding(.vertical, 5)
    }

    /// A row that acts and closes the menu. Hovering a main-card row folds the levels card away.
    private func item(_ title: Text, _ checked: Bool, _ dismiss: @escaping () -> Void, inLevels: Bool = false, body: @escaping () -> [String: Any]) -> some View {
        GlassMenuRow(title: title, checked: checked, hovered: { if $0 && !inLevels { levelsShown = false } }) {
            dismiss()
            Task { await supervisor.setDecider(body()) }
        }
    }
}
