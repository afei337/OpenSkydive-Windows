// The local voice models the service manages (src/voice): the list Settings > Voice and the command
// bar's Voice capsule show, and the actions on it (download, cancel, delete, add by link or folder).
// While a download runs the list is polled every second; otherwise it is read when a view appears.
import Foundation

struct LocalVoiceModel: Decodable, Identifiable, Equatable {
    var id: String
    var name: String
    var detail: String
    var languages: [String]
    var size: Int
    var builtin: Bool
    var recommended: Bool?
    /// The card's highlight from the catalog ("Most languages"), in English; Runtime.strings translates it.
    var badge: String?
    /// False for a whole-utterance model (Whisper, SenseVoice): its text appears after each pause.
    var streaming: Bool?
    /// 1-5 dots in the model card; 0 or missing for a model the user added.
    var accuracy: Int?
    var speed: Int?
    var punctuation: Bool?
    /// The maker's mark in the app's Brands resources (k2-fsa), nil for a model the user added.
    var brand: String?
    var installed: Bool
    var state: String
    var progress: Double
    var error: String?

    var downloading: Bool { state == "downloading" }
    /// A built-in model's name and detail come from the service in English (Runtime.strings); an added one is the user's.
    var displayName: String { builtin ? localizedLookup(name) : name }
    var displayDetail: String { builtin ? localizedLookup(detail) : detail }
}

struct LocalVoiceList: Decodable, Equatable {
    struct Runtime: Decodable, Equatable { var supported: Bool; var installed: Bool; var size: Int }
    var runtime: Runtime
    var active: String?
    var models: [LocalVoiceModel]
}

@MainActor
final class LocalVoiceModels: ObservableObject {
    static let shared = LocalVoiceModels()
    /// The engine id a local model is chosen under in AppSettings.speechEngine.
    static let prefix = "local:"

    @Published private(set) var list: LocalVoiceList?
    /// The last refused action or unreachable service, for Settings to show.
    @Published var problem: String?
    private var poll: Timer?
    private var retry: Timer?

    var installed: [LocalVoiceModel] { list?.models.filter(\.installed) ?? [] }

    func model(_ id: String) -> LocalVoiceModel? { list?.models.first { $0.id == id } }

    static func modelID(engine: String) -> String? {
        engine.hasPrefix(prefix) ? String(engine.dropFirst(prefix.count)) : nil
    }

    private var base: URL { URL(string: "http://127.0.0.1:\(AppSettings.shared.servicePort)/voice/models")! }

    func refresh() {
        Task { await request(nil, nil) }
    }

    func install(_ id: String) { post("install", ["id": id]) }
    func cancel(_ id: String) { post("cancel", ["id": id]) }
    func remove(_ id: String) { post("remove", ["id": id]) }

    /// Adds a model by download link or folder; returns its id, or nil with `problem` set.
    func add(name: String, url: String = "", sha256: String = "", path: String = "") async -> String? {
        var body: [String: Any] = ["name": name]
        if path.isEmpty { body["url"] = url; if !sha256.isEmpty { body["sha256"] = sha256 } } else { body["path"] = path }
        return await request("add", body)
    }

    private func post(_ action: String, _ body: [String: Any]) {
        Task { await request(action, body) }
    }

    /// GET the list (action nil) or POST an action; the answer is the new list either way.
    @discardableResult
    private func request(_ action: String?, _ body: [String: Any]?) async -> String? {
        var req = URLRequest(url: action.map { base.appendingPathComponent($0) } ?? base, timeoutInterval: 5)
        if let body {
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "content-type")
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        do {
            let (data, response) = try await URLSession.shared.data(for: req)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if status == 404 {
                // A service started before local models existed: it answers every /voice path with 404.
                problem = String(ui: "The running service has no local voice models yet. Restart it in Settings > Service.")
                return nil
            }
            if status != 200 {
                problem = (try? JSONDecoder().decode([String: String].self, from: data))?["error"] ?? String(ui: "The service refused the request")
                return nil
            }
            struct Added: Decodable { var id: String? }
            let next = try JSONDecoder().decode(LocalVoiceList.self, from: data)
            if next != list { list = next }
            problem = nil
            schedulePoll()
            return (try? JSONDecoder().decode(Added.self, from: data))?.id ?? ""
        } catch {
            problem = String(ui: "The OpenSkydive service is not reachable")
            retryLater()
            return nil
        }
    }

    /// The service restarts in about a second, so ask again until it answers; otherwise the error
    /// stays on screen after the service is back.
    private func retryLater() {
        guard retry == nil else { return }
        retry = Timer.scheduledTimer(withTimeInterval: 2, repeats: false) { _ in
            MainActor.assumeIsolated { self.retry = nil; self.refresh() }
        }
    }

    private func schedulePoll() {
        let busy = list?.models.contains(where: \.downloading) == true
        if busy, poll == nil {
            poll = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
                MainActor.assumeIsolated { self.refresh() }
            }
        } else if !busy {
            poll?.invalidate()
            poll = nil
        }
    }
}
