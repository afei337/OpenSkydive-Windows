// Previews for scripted screenshots: listening and running states with no audio and no service call.
import AppKit

extension HUDModel {
    func previewListening() {
        isListening = true
        text = String(ui: "Open Calculator and add 12 and 44")
        levels = [0.35, 0.8, 0.55, 0.95, 0.45]
    }

    func previewRunning() {
        phase = .running
        activity = String(ui: "Clicking “+” in Calculator")
        onStep?("preview-claude", "Claude Code", nil, activity)
        // A moment later the agent acts lower right on the screen: the output card follows its cursor there.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
            guard let self, let f = NSScreen.screens.first?.frame else { return }
            self.onStep?("preview-claude", "Claude Code", CGPoint(x: f.midX + 120, y: f.height * 0.55), self.activity)
        }
    }

    /// Two other agents acting on the Mac while the bar is idle: the task list under the status row.
    func previewTasks() {
        onStep?("mcp:claude-code", Self.displayAgent("claude-code"), nil,
                Self.describe(action: "type", app: "com.apple.Notes", label: "Milk, eggs, oats"))
        // A moment later, as a second agent joins.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.onStep?("mcp:codex", Self.displayAgent("codex"), nil,
                          Self.describe(action: "click", app: "com.apple.calculator", label: "+"))
        }
    }

    /// A failed run (or voice error) with its output card, as the user sees one.
    func previewFailed() {
        phase = .failed(String(ui: "Doubao voice needs an App ID and Access Token in Settings"))
        activity = String(ui: "Doubao voice needs an App ID and Access Token in Settings")
    }
}

extension HUDModel {
    /// The other bar states for scripted screenshots (`--show typing|steer|stopped|finished|output|thinking`).
    func preview(_ state: String) {
        let task = String(ui: "Open Calculator and add 12 and 44")
        switch state {
        case "typing":
            text = task
        case "steer":
            previewRunning()
            text = String(ui: "Also add 7")
        case "thinking":
            // Voice mode during a run: the bar steps aside and RunBadge's capsule shows the run and what is heard.
            previewRunning()
            previewListening()
            text = String(ui: "Also add 7")
            onRunStarted?()
        case "stopped":
            previewThread(lastRun: "preview-run", transcript: [String(ui: "Planning…"), String(ui: "Stopped")])
        case "finished", "output":
            previewThread(lastRun: "preview-run", transcript: [String(ui: "Planning…"),
                String(ui: "Clicking “+” in Calculator"), String(ui: "12 + 44 = 56")])
            phase = .finished(true)
            // `--preview-result <text>`: a long or CJK result, to check that the closed card wraps inside its glass.
            activity = Self.launchValue("--preview-result") ?? String(ui: "12 + 44 = 56")
            outputOpen = state == "output"
        default: break
        }
    }

    private static func launchValue(_ name: String) -> String? {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
        return args[i + 1]
    }
}
