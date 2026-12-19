// Finds or hosts the OpenSkydive JS service (`node bin/openskydive.js serve`).
// A service that already answers /health (for example a LaunchAgent) is used as is. Only when none
// answers after a patient probe does the app start its own child, so it never races a service that
// is merely restarting for the port. The child runs under the app, so macOS attributes its screen
// recording and accessibility use to OpenSkydive.app. On a development host UserDefaults
// "serviceHome" (a checkout) makes the child run that checkout's service instead of the bundled copy:
//   defaults write fun.brezza.openskydive.app serviceHome /path/to/OpenSkydive
// Restart the child by sending its node process SIGTERM (`openskydive restart`); the app starts it again.
import Foundation

struct ServiceHealth: Decodable, Equatable {
    var name: String
    var version: String?
    var started: String?
    var provider: String?
    var model: String?
    var models: ModelStatus?
    var decider: DeciderStatus?
}

@MainActor
final class ServiceSupervisor: ObservableObject {
    enum Mode: Equatable { case probing, external, owned, starting, down(String) }

    @Published private(set) var mode: Mode = .probing
    @Published private(set) var health: ServiceHealth?
    let port = AppSettings.shared.servicePort
    var baseURL: URL { URL(string: "http://127.0.0.1:\(port)")! }

    private var child: Process?
    private var stopping = false
    private var failures = 0
    private var restartDelay: Double = 2

    /// "Service: running (hosted by the app) · qwen4", for the menu bar menu.
    var summary: String { String(ui: "Service: \(status)") }

    /// The state without the "Service:" label, for places that already say what it is about.
    var status: String {
        switch mode {
        case .probing: return String(ui: "looking for it on port \(String(port))…")
        case .starting: return String(ui: "starting…")
        case .external: return String(ui: "running (managed outside the app) · \(health?.model ?? "")")
        case .owned: return String(ui: "running (hosted by the app) · \(health?.model ?? "")")
        case .down(let why): return String(ui: "not running · \(why)")
        }
    }

    func start() {
        Task { await locateOrSpawn() }
        Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.tick() }
        }
    }

    // MARK: Probing

    func probe() async -> ServiceHealth? {
        var req = URLRequest(url: baseURL.appendingPathComponent("health"), timeoutInterval: 1.5)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let h = try? JSONDecoder().decode(ServiceHealth.self, from: data), h.name == "openskydive" else { return nil }
        return h
    }

    /// Up to ~8 s of probing before deciding nobody serves the port.
    private func locateOrSpawn() async {
        mode = .probing
        for _ in 0..<10 {
            if let h = await probe() { health = h; mode = child == nil ? .external : .owned; return }
            try? await Task.sleep(nanoseconds: 800_000_000)
        }
        spawn()
    }

    private func tick() async {
        guard mode != .probing, mode != .starting else { return }
        if let h = await probe() {
            health = h
            failures = 0
            mode = child == nil ? .external : .owned
            return
        }
        failures += 1
        if failures >= 2 { health = nil }
        // An external service that stays silent for ~20 s is gone; take over.
        if child == nil, failures >= 7 { failures = 0; await locateOrSpawn() }
    }

    // MARK: Owned child

    private func spawn() {
        guard child == nil else { return }
        guard let node = Self.nodeBinary(), let script = Self.serviceScript() else {
            mode = .down(String(ui: "Node.js or the service files were not found"))
            return
        }
        let p = Process()
        p.executableURL = node
        p.arguments = [script.path, "serve", "--port", String(port)]
        p.currentDirectoryURL = script.deletingLastPathComponent().deletingLastPathComponent()
        var env = ProcessInfo.processInfo.environment
        env["OPENSKYDIVE_PORT"] = String(port)
        p.environment = env
        let log = Self.logFile()
        p.standardOutput = log
        p.standardError = log
        p.terminationHandler = { [weak self] proc in
            Task { @MainActor in self?.childExited(status: proc.terminationStatus) }
        }
        do {
            try p.run()
            child = p
            mode = .starting
            Task {
                for _ in 0..<20 {
                    try? await Task.sleep(nanoseconds: 500_000_000)
                    if let h = await probe() { health = h; mode = .owned; restartDelay = 2; return }
                }
                if child != nil { mode = .down(String(ui: "started, but /health does not answer")) }
            }
        } catch {
            mode = .down(String(ui: "could not start: \(error.localizedDescription)"))
        }
    }

    private func childExited(status: Int32) {
        child = nil
        guard !stopping else { return }
        mode = .down(String(ui: "exited with status \(String(status))"))
        // A clean exit is a restart someone asked for (SIGTERM, `openskydive restart`): start again
        // at once. A crash backs off.
        if status == 0 {
            Task {
                try? await Task.sleep(nanoseconds: 300_000_000)
                if await probe() == nil { spawn() } else { await locateOrSpawn() }
            }
            return
        }
        let delay = restartDelay
        restartDelay = min(restartDelay * 2, 60)
        Task {
            try? await Task.sleep(nanoseconds: UInt64(delay * 1e9))
            await locateOrSpawn()
        }
    }

    var ownsService: Bool { child != nil }

    /// SIGTERM, never SIGKILL: the service drops its app bindings (js_reset) on the way out.
    func stopOwnedService() {
        guard let p = child else { return }
        stopping = true
        p.terminate()
        let deadline = Date().addingTimeInterval(3)
        while p.isRunning && Date() < deadline { usleep(50_000) }
        child = nil
        stopping = false
    }

    func restartOwnedService() {
        stopOwnedService()
        spawn()
    }

    /// Switches the command bar's decider or planner provider live via POST /agent/decider.
    func setDecider(_ body: [String: Any]) async {
        var req = URLRequest(url: baseURL.appendingPathComponent("agent/decider"), timeoutInterval: 3)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        _ = try? await URLSession.shared.data(for: req)
        if let h = await probe() { health = h }
    }

    // MARK: Locations

    static func nodeBinary() -> URL? {
        let fm = FileManager.default
        var candidates: [String] = []
        if let env = ProcessInfo.processInfo.environment["OPENSKYDIVE_NODE"] { candidates.append(env) }
        if let res = Bundle.main.resourceURL { candidates.append(res.appendingPathComponent("runtime/node").path) }
        let home = fm.homeDirectoryForCurrentUser.path
        candidates += ["/opt/homebrew/bin/node", "/usr/local/bin/node", "\(home)/.local/bin/node", "\(home)/.volta/bin/node"]
        return candidates.first { fm.isExecutableFile(atPath: $0) }.map(URL.init(fileURLWithPath:))
    }

    static func serviceScript() -> URL? {
        let fm = FileManager.default
        var candidates: [URL] = []
        if let env = ProcessInfo.processInfo.environment["OPENSKYDIVE_HOME"] {
            candidates.append(URL(fileURLWithPath: env).appendingPathComponent("bin/openskydive.js"))
        }
        if let home = UserDefaults.standard.string(forKey: "serviceHome"), !home.isEmpty {
            candidates.append(URL(fileURLWithPath: (home as NSString).expandingTildeInPath).appendingPathComponent("bin/openskydive.js"))
        }
        if let res = Bundle.main.resourceURL { candidates.append(res.appendingPathComponent("service/bin/openskydive.js")) }
        return candidates.first { fm.fileExists(atPath: $0.path) }
    }

    static func logFile() -> FileHandle? {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/OpenSkydive")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("service.log")
        if !FileManager.default.fileExists(atPath: url.path) { FileManager.default.createFile(atPath: url.path, contents: nil) }
        let h = try? FileHandle(forWritingTo: url)
        h?.seekToEndOfFile()
        return h
    }
}
