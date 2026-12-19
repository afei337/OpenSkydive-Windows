// Mars Voice: the account's cloud voice input model, paid from the plan's credits (docs/account.md, "Mars
// Voice"). The service holds the device token and relays the audio (src/voice/mars.js); the app streams to
// /voice/stream?model=mars as for a local model. It is offered while the signed-in account's plan runs
// (account status `voice`). The first time it becomes available on this Mac it is picked for the user if they
// were still on Apple dictation, so signing in is enough; a later pick of theirs always stands. While it is
// unavailable (signed out, plan ended) a Mac that picked it listens with Apple dictation instead.
import Foundation

@MainActor
final class MarsVoice: ObservableObject {
    static let shared = MarsVoice()
    /// The engine id under AppSettings.speechEngine, and the model id the service knows it by.
    static let engine = "mars"
    private static let offeredKey = "marsVoiceOffered"
    /// The last answer, so a take right after launch, before the account is read, already uses Mars Voice.
    private static let availableKey = "marsVoiceAvailable"

    /// Signed in with a plan that includes Mars Voice.
    @Published private(set) var available = UserDefaults.standard.bool(forKey: availableKey)
    @Published private(set) var signedIn = false
    private var timer: Timer?

    private init() {}

    /// Reads the account now, then every minute (a sign-in, a purchase or a plan's end shows up by itself).
    func start() {
        refresh()
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { _ in
            MainActor.assumeIsolated { MarsVoice.shared.refresh() }
        }
    }

    func refresh() {
        Task {
            let client = AccountClient(base: URL(string: "http://127.0.0.1:\(AppSettings.shared.servicePort)")!)
            guard let status = try? await client.status() else { return }
            update(status)
        }
    }

    /// Also called by Settings > Account with every status it reads.
    func update(_ status: AccountStatus) {
        signedIn = status.signedIn
        available = status.signedIn && status.voice
        let d = UserDefaults.standard
        d.set(available, forKey: Self.availableKey)
        guard available else { return }
        guard !d.bool(forKey: Self.offeredKey) else { return }
        d.set(true, forKey: Self.offeredKey)
        if AppSettings.shared.speechEngine == "apple" { AppSettings.shared.speechEngine = Self.engine }
    }
}
