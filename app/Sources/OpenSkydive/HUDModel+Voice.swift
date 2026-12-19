// Voice input for the command bar. Voice mode (the mic button, a voice-key tap, listen-on-open) stays
// on until the user stops it: each take ends after a pause, the next one starts at once, and the take
// is sent only if the service says it is meant for the agent (POST /agent/intent), so talk with
// other people and filler words are left out. A voice-key hold is push-to-talk: one take, never left out.
// Every take is corrected with the user's fixed vocabulary fixes as it is heard and, with "Rewrite"
// on, sent as the service's rewrite (recognition errors fixed, fillers dropped) from the same call.
// Listening runs beside the run phase: a running task keeps receiving events while the user speaks,
// and a take is sent like typed text (a steer while a run is going, a follow-up after it ends).
import Foundation
import CoreGraphics

/// Voice-mode state the model keeps beside its published fields.
@MainActor
final class VoiceSession {
    let speech = SpeechInput()
    /// Voice mode: a new take follows each one until the user stops.
    var continuous = false
    /// Takes are checked with the service before they are sent (voice mode, not push-to-talk).
    var checksIntent = false
    var takeStarted = Date()
    /// Takes in a row that ended empty within a moment of starting: a recognizer that cannot run.
    var quickEmptyTakes = 0
    /// The last take being checked; the next one waits for it, so takes are sent in the order spoken.
    var delivery: Task<Void, Never>?
    /// The vocabulary of the take in progress, also given to the rewrite.
    var vocabulary: [String] = []
}

extension HUDModel {
    /// The user typed in the field while voice mode listens: typing takes over, voice mode ends and what is in
    /// the field (a take heard so far plus the keystroke) stays to be edited and sent.
    func typed(_ value: String) {
        if isListening, value != text { endVoice(send: false) }
        text = value
    }

    /// The mic button, a voice-key tap and listen-on-open: starts voice mode, or ends it and sends what was heard.
    func toggleListening() {
        isListening ? endVoice(send: true) : startVoice(continuous: true)
    }

    /// `continuous` false is push-to-talk (a voice-key hold): one take, sent without the intent check.
    func startVoice(continuous: Bool) {
        guard !isListening else { return }
        voice.continuous = continuous
        voice.checksIntent = continuous
        voice.quickEmptyTakes = 0
        isListening = true
        listeningLanguage = languageLine
        listen()
    }

    /// Ends voice mode. `send` delivers the take in progress (stop button, voice key); Esc discards it.
    func endVoice(send: Bool) {
        voice.continuous = false
        guard isListening else { return }
        // A take that has heard nothing yet is dropped: finishing it only earns a "no audio" error.
        if send, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { voice.speech.finishNow(); return }
        voice.speech.stop()
        isListening = false
    }

    private var languageLine: String {
        if case .doubao = engine { return String(ui: "Listening · Doubao (Volcengine)") }
        if case .mars = engine { return String(ui: "Listening · Mars Voice · cloud") }
        if case .local(let id, _) = engine {
            return String(ui: "Listening · \(LocalVoiceModels.shared.model(id)?.displayName ?? id) · on this computer")
        }
        let locale = SpeechLanguage.locale(for: settings.speechLanguage)
        return locale.map { String(ui: "Listening in \(SpeechLanguage.displayName($0)) · on this Mac") } ?? ""
    }

    /// Doubao when it is chosen and has credentials, Mars Voice when chosen and included in the account, a local
    /// model when it is chosen and installed (or the
    /// list is not read yet: the service then says what is wrong); otherwise Apple's recognizer on this
    /// Mac, so a choice that cannot run still listens instead of failing.
    private var engine: SpeechEngine {
        if let id = LocalVoiceModels.modelID(engine: settings.speechEngine),
           LocalVoiceModels.shared.list == nil || LocalVoiceModels.shared.model(id)?.installed == true {
            return .local(model: id, port: settings.servicePort)
        }
        if settings.speechEngine == "doubao", let credentials = DoubaoASR.credentials(appID: settings.doubaoAppID) {
            return .doubao(credentials)
        }
        // Mars Voice while the account includes it; signed out or after the plan, Apple below.
        if settings.speechEngine == MarsVoice.engine, MarsVoice.shared.available {
            return .mars(port: settings.servicePort, locale: SpeechLanguage.locale(for: settings.speechLanguage) ?? Locale(identifier: "en-US"))
        }
        return .apple(SpeechLanguage.locale(for: settings.speechLanguage) ?? Locale(identifier: "en-US"))
    }

    private func listen() {
        capturePointer()
        text = ""
        voice.takeStarted = Date()
        voice.vocabulary = Vocabulary.collect(extra: settings.vocabulary)
        let fixes = settings.vocabulary
        voice.speech.start(
            engine: engine,
            vocabulary: voice.vocabulary,
            continuous: voice.continuous,
            onPartial: { [weak self] in self?.text = Vocabulary.correct($0, extra: fixes) },
            onUtterance: { [weak self] in self?.utteranceHeard($0) },
            onLevel: { [weak self] in self?.push(level: $0) },
            onEnd: { [weak self] final, error in self?.takeEnded(final, error: error) })
    }

    /// A finished utterance in continuous mode (Doubao's server VAD, or AppleASR segments joined at a pause):
    /// deliver while the mic stays live.
    private func utteranceHeard(_ raw: String) {
        let heard = Vocabulary.correct(raw, extra: settings.vocabulary).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !heard.isEmpty else { return }
        capturePointer()
        voice.quickEmptyTakes = 0
        deliver(heard)
    }

    private func takeEnded(_ final: String?, error: String?) {
        let heard = Vocabulary.correct(final ?? "", extra: settings.vocabulary).trimmingCharacters(in: .whitespacesAndNewlines)
        let age = Date().timeIntervalSince(voice.takeStarted)
        voice.quickEmptyTakes = heard.isEmpty && age < 1.5 ? voice.quickEmptyTakes + 1 : 0
        if !heard.isEmpty { deliver(heard) }
        // A dropped connection after a while is retried; one that fails at once ends voice mode.
        let recoverable = error == nil ? voice.quickEmptyTakes < 3 : age > 5
        if voice.continuous, recoverable {
            listen()
            return
        }
        isListening = false
        voice.continuous = false
        text = ""
        if let error { voiceFailed(error) } else if voice.quickEmptyTakes >= 3 { voiceFailed(String(ui: "Voice input keeps stopping")) }
    }

    /// In voice mode the service first says whether the take is meant for the agent; push-to-talk is
    /// always sent. With Rewrite on, both send the rewrite from that call (push-to-talk waits at most 3 s).
    private func deliver(_ heard: String) {
        NSLog("OpenSkydive: voice take heard: \(heard)")
        let rewrite = settings.voiceRewrite, vocabulary = voice.vocabulary
        guard voice.checksIntent else {
            guard rewrite else { submit(heard); return }
            listeningLanguage = String(ui: "Rewriting: \(heard)")
            let previous = voice.delivery
            voice.delivery = Task {
                await previous?.value
                let verdict = await client.intent(heard, rewrite: true, vocabulary: vocabulary, timeout: 3)
                submit(verdict?.text ?? heard)
            }
            return
        }
        listeningLanguage = String(ui: "Checking: \(heard)")
        let previous = voice.delivery
        voice.delivery = Task {
            await previous?.value
            var verdict = await client.intent(heard, rewrite: rewrite, vocabulary: vocabulary)
            // The service restarts with the app: wait for it rather than send a take nobody checked.
            var waited = 0
            while verdict == nil, waited < 20 {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                waited += 1
                verdict = await client.intent(heard, rewrite: rewrite, vocabulary: vocabulary)
            }
            if verdict?.instruction == false {
                listeningLanguage = String(ui: "Not for me: \(heard)")
                NSLog("OpenSkydive: voice take left out (\(verdict?.reason ?? ""))")
                return
            }
            let sent = verdict?.text ?? heard
            listeningLanguage = String(ui: "Sent: \(sent)")
            if sent != heard { NSLog("OpenSkydive: voice take rewritten: \(heard) -> \(sent)") }
            submit(sent)
        }
    }

    /// A voice error never ends a running task: it only shows in the activity line.
    private func voiceFailed(_ message: String) {
        if phase != .running { phase = .failed(message) }
        activity = message
    }

    private func push(level: CGFloat) {
        levels = Array(levels.dropFirst()) + [max(0.12, min(1, level))]
    }
}
