// On-device streaming speech recognition with Apple's SpeechAnalyzer (macOS 26 and later); no audio
// leaves the Mac. It runs DictationTranscriber, not SpeechTranscriber: measured on 2026-12-16 (zh-CN),
// only the dictation model honours the vocabulary given as AnalysisContext contextual strings
// ("OpenSkydive", "Claude Code", "Antigravity" came out right with it and garbled without it), while
// SpeechTranscriber returned the same text with or without. Volatile results stream as partials; each
// finalized result is an utterance, the same contract as DoubaoASR. `cut()` finalizes at once at a pause,
// so an utterance is delivered without waiting for the model's own ~2 s end of speech.
import AVFoundation
import Speech

/// A streaming recognizer the voice input drives: DoubaoASR, AppleASR or LegacyASR.
protocol StreamingRecognizer: AnyObject {
    func append(_ buffer: AVAudioPCMBuffer)
    /// Finalizes what has been heard so far (a pause); the take goes on.
    func cut()
    /// Ends the audio; the last utterance and then onFinished follow.
    func finish()
    func cancel()
}

extension DoubaoASR: StreamingRecognizer {
    func cut() {} // Doubao's server VAD ends each utterance itself
}

@available(macOS 26, *)
final class AppleASR: StreamingRecognizer, @unchecked Sendable {
    private let transcriber: DictationTranscriber
    private let analyzer: SpeechAnalyzer
    private let input: AsyncStream<AnalyzerInput>.Continuation
    private let onPartial: (String) -> Void
    private let onUtterance: (String) -> Void
    private let onFinished: () -> Void
    private let onError: (String) -> Void
    private let lock = NSLock()
    /// The analyzer's input format; 16 kHz mono Int16 on the Macs measured, checked in run().
    private let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
    private var converter: AVAudioConverter?
    private var ended = false
    private var reader: Task<Void, Never>?

    /// Callbacks arrive on a background task. `locale` should come from `supportedLocale(for:)`.
    init(locale: Locale, vocabulary: [String], onPartial: @escaping (String) -> Void,
         onUtterance: @escaping (String) -> Void, onFinished: @escaping () -> Void, onError: @escaping (String) -> Void) {
        self.onPartial = onPartial
        self.onUtterance = onUtterance
        self.onFinished = onFinished
        self.onError = onError
        transcriber = DictationTranscriber(locale: locale, contentHints: [.shortForm], transcriptionOptions: [.punctuation],
                                           reportingOptions: [.volatileResults, .frequentFinalization], attributeOptions: [])
        // lingering: the model stays loaded for a while after a take, so the next take starts at once.
        analyzer = SpeechAnalyzer(modules: [transcriber], options: .init(priority: .userInitiated, modelRetention: .lingering))
        let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
        self.input = input
        // Audio appended before the analyzer is ready waits in the stream's buffer.
        Task { await self.run(stream: stream, vocabulary: vocabulary) }
    }

    /// The dictation locale for a recognizer locale, or nil when on-device dictation does not support it.
    static func supportedLocale(for locale: Locale) async -> Locale? {
        await DictationTranscriber.supportedLocale(equivalentTo: locale)
    }

    private func run(stream: AsyncStream<AnalyzerInput>, vocabulary: [String]) async {
        do {
            if await AssetInventory.status(forModules: [transcriber]) != .installed,
               let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                NSLog("OpenSkydive: downloading the on-device speech model for \(transcriber.selectedLocales)")
                try await request.downloadAndInstall()
            }
            let best = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber], considering: target)
            guard best == target else { throw ASRError("unexpected audio format \(best?.description ?? "none")") }
            if !vocabulary.isEmpty {
                let context = AnalysisContext()
                context.contextualStrings[.general] = vocabulary
                try await analyzer.setContext(context)
            }
            try await analyzer.prepareToAnalyze(in: target)
            reader = Task { await self.read() }
            try await analyzer.start(inputSequence: stream)
        } catch {
            if !isEnded { onError(String(ui: "On-device speech: \(error.localizedDescription)")) }
        }
    }

    private func read() async {
        var shown = ""
        do {
            for try await result in transcriber.results {
                let text = Self.clean(String(result.text.characters))
                if result.isFinal {
                    shown = ""
                    if !text.isEmpty { onUtterance(text) }
                } else if text != shown {
                    shown = text
                    onPartial(text)
                }
            }
            onFinished()
        } catch {
            if !isEnded { onError(String(ui: "On-device speech: \(error.localizedDescription)")) } else { onFinished() }
        }
    }

    /// Converts a microphone buffer to the analyzer's format at once (the tap reuses its buffers).
    func append(_ buffer: AVAudioPCMBuffer) {
        if converter == nil || converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: target)
        }
        guard let converter else { return }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * target.sampleRate / buffer.format.sampleRate) + 16
        guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
        var fed = false
        converter.convert(to: out, error: nil) { _, status in
            if fed { status.pointee = .noDataNow; return nil }
            fed = true
            status.pointee = .haveData
            return buffer
        }
        guard out.frameLength > 0, !isEnded else { return }
        input.yield(AnalyzerInput(buffer: out))
    }

    func cut() {
        Task { try? await analyzer.finalize(through: nil) }
    }

    func finish() {
        guard markEnded() else { return }
        input.finish()
        Task { try? await analyzer.finalizeAndFinishThroughEndOfInput() }
    }

    func cancel() {
        _ = markEnded()
        input.finish()
        reader?.cancel()
        Task { await analyzer.cancelAndFinishNow() }
    }

    private var isEnded: Bool { lock.withLock { ended } }

    private func markEnded() -> Bool {
        lock.withLock { defer { ended = true }; return !ended }
    }

    /// A finalized segment after the first starts with the punctuation that closed the one before.
    static func clean(_ text: String) -> String {
        let body = String(text.drop { ",，、;；".contains($0) || $0.isWhitespace })
        return body.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(.punctuationCharacters)).isEmpty ? "" : body
    }

    private struct ASRError: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }
}
