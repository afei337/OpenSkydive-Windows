// Client for the service's optional account routes (src/account/routes.js, docs/account.md):
//   GET /account, POST /account/login -> {url}, /account/refresh, /account/logout, /account/hosted {enabled}
//   GET /account/plans, POST /account/checkout {plan, currency} -> {url}
//   GET /account/logs (files to send), POST /account/logs {note} -> {id}
//   GET /account/memory, POST /account/memory {enabled}, DELETE /account/memory/<id>
//   POST /account/usage-log {enabled} (docs/usage-log.md)
import Foundation

struct AccountStatus: Decodable, Equatable {
    struct Credits: Decodable, Equatable { let used: Double?; let limit: Double? }
    /// A checkout the service watches until paid (`pending_order`), or one paid in the last minutes (`paid_order`).
    struct Order: Decodable, Equatable { let orderNo: String; let plan: String? }
    var signedIn = false
    var userId: String?
    var email: String?
    var plan: String?
    var planEndsAt: String?
    var credits: Credits?
    var hostedModel: String?
    /// Mars Voice is included (signed in, a plan runs): MarsVoice.
    var voice = false
    var useHosted = true
    var memorySync = false
    /// The usage log (docs/usage-log.md): on while signed in unless turned off.
    var usageLog = false
    var skillsSynced: Int?
    var server: String?
    var pendingOrder: Order?
    var paidOrder: Order?
}

struct AccountPlan: Decodable, Identifiable, Equatable {
    let id: String
    let name: String
    let usd: Double
    let cny: Double?
    let period: String?
    let features: [String]?
}

struct AccountFile: Decodable, Identifiable { let name: String; let bytes: Int; var id: String { name } }
struct MemoryNote: Decodable, Identifiable, Equatable { let id: String; let text: String; let createdAt: String? }

struct AccountError: LocalizedError { let message: String; var errorDescription: String? { message } }

struct AccountClient {
    let base: URL

    func status() async throws -> AccountStatus { try await call("GET", "account") }
    func refresh() async throws -> AccountStatus { try await call("POST", "account/refresh", [:]) }
    func logout() async throws -> AccountStatus { try await call("POST", "account/logout", [:]) }
    func useHosted(_ on: Bool) async throws -> AccountStatus { try await call("POST", "account/hosted", ["enabled": on]) }
    func memorySync(_ on: Bool) async throws -> AccountStatus { try await call("POST", "account/memory", ["enabled": on]) }
    func usageLog(_ on: Bool) async throws -> AccountStatus { try await call("POST", "account/usage-log", ["enabled": on]) }

    func loginURL() async throws -> URL { try url(await call("POST", "account/login", [:]) as Link) }
    func checkoutURL(plan: String, currency: String) async throws -> URL {
        try url(await call("POST", "account/checkout", ["plan": plan, "currency": currency]) as Link)
    }

    func plans() async throws -> [AccountPlan] { (try await call("GET", "account/plans") as Plans).plans }
    func logFiles() async throws -> [AccountFile] { (try await call("GET", "account/logs") as Files).files }
    func sendLogs(note: String) async throws -> String {
        (try await call("POST", "account/logs", ["note": note, "client": "macOS app"], timeout: 90) as Ticket).id
    }
    func memory() async throws -> [MemoryNote] { (try await call("GET", "account/memory") as Notes).notes }
    func deleteMemory(_ id: String) async throws {
        let _: Empty = try await call("DELETE", "account/memory/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)")
    }

    private struct Link: Decodable { let url: String }
    private struct Plans: Decodable { let plans: [AccountPlan] }
    private struct Files: Decodable { let files: [AccountFile] }
    private struct Ticket: Decodable { let id: String }
    private struct Notes: Decodable { let notes: [MemoryNote] }
    private struct Empty: Decodable {}
    private struct Failure: Decodable { let message: String? }

    private func url(_ link: Link) throws -> URL {
        guard let u = URL(string: link.url) else { throw AccountError(message: "bad URL") }
        return u
    }

    private func call<T: Decodable>(_ method: String, _ path: String, _ body: [String: Any]? = nil,
                                    timeout: TimeInterval = 20) async throws -> T {
        var req = URLRequest(url: base.appendingPathComponent(path), timeoutInterval: timeout)
        req.httpMethod = method
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "content-type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, resp) = try await URLSession.shared.data(for: req)
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            let msg = (try? decoder.decode(Failure.self, from: data))?.message
            throw AccountError(message: msg ?? String(ui: "The service did not answer."))
        }
        return try decoder.decode(T.self, from: data)
    }
}
