// SFSpeechRecognizer behind the StreamingRecognizer contract: the Apple engine on macOS before 26, or
// for a language on-device dictation (AppleASR) does not support. It recognizes on this Mac when the
// recognizer can, and takes the vocabulary as contextual strings. Its text is final only at the end of
// the take, so it reports partials and one utterance, then onFinished.
import AVFoundation
import Speech

final class LegacyASR: StreamingRecognizer, @unchecked Sendable {
    private let request = SFSpeechAudioBufferRecognitionRequest()
    private var task: SFSpeechRecognitionTask?

    /// Nil when the recognizer for `locale` is unavailable. Callbacks arrive on the recognizer's queue.
    init?(locale: Locale, vocabulary: [String], onPartial: @escaping (String) -> Void,
          onUtterance: @escaping (String) -> Void, onFinished: @escaping () -> Void) {
        guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.isAvailable else { return nil }
        request.shouldReportPartialResults = true
        request.contextualStrings = vocabulary
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        task = recognizer.recognitionTask(with: request) { result, error in
            let text = result?.bestTranscription.formattedString ?? ""
            // An error (no speech, recognizer gone) ends the take with what it has, possibly nothing.
            if (result?.isFinal ?? false) || error != nil {
                if !text.isEmpty { onUtterance(text) }
                onFinished()
            } else if !text.isEmpty {
                onPartial(text)
            }
        }
    }

    func append(_ buffer: AVAudioPCMBuffer) { request.append(buffer) }
    func cut() {}
    func finish() { request.endAudio() }
    func cancel() { task?.cancel(); task = nil }
}
