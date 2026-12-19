// The signed support identity, read from the local service. The service proxies the account server's
// `GET /api/openskydive/support/identity` (docs/account.md) with the device token; the Intercom JWT is
// signed there, never here. Signed out, or a service without the route, answers 401 or 404: the
// messenger then opens as a visitor.
import Foundation

struct SupportIdentity: Equatable, Sendable {
    let userId: String
    let token: String
    /// Unix seconds when the token expires, when the server says.
    let expiresAt: Double?

    /// Whether the token still has more than a minute left (no expiry given counts as fresh).
    var isFresh: Bool {
        guard let expiresAt else { return true }
        return expiresAt - Date().timeIntervalSince1970 > 60
    }

    /// Accepts the documented snake_case answer and the camelCase one the Mars CRM route uses.
    init?(json: [String: Any]) {
        let user = (json["user_id"] ?? json["userId"]).flatMap { value -> String? in
            if let s = value as? String { return s }
            return (value as? NSNumber)?.stringValue
        }
        guard let user, !user.isEmpty, let token = json["token"] as? String, !token.isEmpty else { return nil }
        userId = user
        self.token = token
        expiresAt = ((json["expires_at"] ?? json["expiresAt"]) as? NSNumber)?.doubleValue
    }

    /// The current identity, or nil for a visitor: signed out, no route yet, a bad answer or no service.
    static func fetch(port: Int) async -> SupportIdentity? {
        guard let url = URL(string: "http://127.0.0.1:\(port)/account/support-identity") else { return nil }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }
        return SupportIdentity(json: json)
    }
}
