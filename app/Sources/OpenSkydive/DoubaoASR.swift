// Streaming speech recognition with Volcengine Doubao (Doubao streaming ASR 2.0, API v3 "sauc").
// Audio goes to Volcengine's servers. The App ID is a setting; the Access Token lives in the Keychain.
// Wire format: a 4-byte header (version/size, message type/flags, serialization/compression, reserved),
// a big-endian payload size, then the payload. We send uncompressed JSON and raw 16 kHz s16le PCM.
import AVFoundation
import Foundation
import Security

final class DoubaoASR: @unchecked Sendable {
    struct Credentials { let appID: String; let token: String }

    static let keychainService = "volcengine-speech-access-token"
    static let apiKeyAccount = "api-key"
    static let endpoint = URL(string: "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async")!
    static let resourceID = "volc.seedasr.sauc.duration"
    private static let chunkBytes = 6400 // 200 ms of 16 kHz mono s16le

    private let task: URLSessionWebSocketTask
    private let onPartial: (String) -> Void
    private let onUtterance: (String) -> Void
    private let onFinished: () -> Void
    private let onError: (String) -> Void
    private let queue = DispatchQueue(label: "openskydive.doubao-asr")
    private let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
    private var converter: AVAudioConverter?
    private var pending = Data()
    private var finished = false
    private var committedUtterances = 0

    /// Callbacks arrive on a background queue.
    /// `onUtterance` fires once per server-finalized (dual-pass) utterance (`definite == true`),
    /// `onPartial` carries the live in-progress text after the last committed utterance, and
    /// `onFinished` fires when the server closes the stream after `finish()`.
    init(credentials: Credentials, hotwords: [String] = [], endWindowMs: Int = 1000,
         onPartial: @escaping (String) -> Void, onUtterance: @escaping (String) -> Void,
         onFinished: @escaping () -> Void, onError: @escaping (String) -> Void) {
        self.onPartial = onPartial
        self.onUtterance = onUtterance
        self.onFinished = onFinished
        self.onError = onError
        var request = URLRequest(url: Self.endpoint)
        for (name, value) in Self.authHeaders(for: credentials) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        task = URLSession.shared.webSocketTask(with: request)
        task.resume()
        var req: [String: Any] = [
            "model_name": "bigmodel",
            "enable_itn": true,
            "enable_punc": true,
            "enable_ddc": true,
            "enable_nonstream": true,
            "show_utterances": true,
            "end_window_size": endWindowMs,
            "result_type": "full",
        ]
        if !hotwords.isEmpty,
           let ctxData = try? JSONSerialization.data(withJSONObject: ["hotwords": hotwords.map { ["word": $0] }]),
           let ctx = String(data: ctxData, encoding: .utf8) {
            req["corpus"] = ["context": ctx]
        }
        let config: [String: Any] = [
            "user": ["uid": "openskydive"],
            "audio": ["format": "pcm", "rate": 16000, "bits": 16, "channel": 1],
            "request": req,
        ]
        send(type: 1, flags: 0, json: true, payload: (try? JSONSerialization.data(withJSONObject: config)) ?? Data())
        receive()
    }

    /// Converts a microphone buffer to 16 kHz mono PCM and streams it in 200 ms packets.
    func append(_ buffer: AVAudioPCMBuffer) {
        if converter == nil || converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: target)
        }
        guard let converter else { return }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * 16000 / buffer.format.sampleRate) + 16
        guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
        var fed = false
        converter.convert(to: out, error: nil) { _, status in
            if fed { status.pointee = .noDataNow; return nil }
            fed = true
            status.pointee = .haveData
            return buffer
        }
        guard out.frameLength > 0, let samples = out.int16ChannelData?[0] else { return }
        let data = Data(bytes: samples, count: Int(out.frameLength) * 2)
        queue.async {
            guard !self.finished else { return }
            self.pending.append(data)
            while self.pending.count >= Self.chunkBytes {
                self.send(type: 2, flags: 0, json: false, payload: self.pending.prefix(Self.chunkBytes))
                self.pending.removeFirst(Self.chunkBytes)
            }
        }
    }

    /// Sends the rest of the audio as the last packet; the final text follows.
    func finish() {
        queue.async {
            guard !self.finished else { return }
            self.finished = true
            self.send(type: 2, flags: 2, json: false, payload: self.pending)
            self.pending = Data()
        }
    }

    func cancel() {
        queue.async { self.finished = true }
        task.cancel(with: .goingAway, reason: nil)
    }

    private func send(type: UInt8, flags: UInt8, json: Bool, payload: Data) {
        var frame = Data([0x11, type << 4 | flags, json ? 0x10 : 0x00, 0x00])
        withUnsafeBytes(of: UInt32(payload.count).bigEndian) { frame.append(contentsOf: $0) }
        frame.append(payload)
        task.send(.data(frame)) { [weak self] error in
            if let error, self?.finished == false { self?.onError("Doubao: \(error.localizedDescription)") }
        }
    }

    private func receive() {
        task.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .failure(let error):
                if !self.finished { self.onError("Doubao: \(error.localizedDescription)") }
            case .success(.data(let data)):
                if self.handle(data) { self.receive() }
            case .success:
                self.receive()
            }
        }
    }

    /// Returns false once the stream is over (final result or server error).
    private func handle(_ data: Data) -> Bool {
        let b = [UInt8](data)
        guard b.count >= 8 else { return true }
        let type = b[1] >> 4, flags = b[1] & 0x0F
        func u32(_ at: Int) -> Int { at + 4 <= b.count ? Int(b[at]) << 24 | Int(b[at + 1]) << 16 | Int(b[at + 2]) << 8 | Int(b[at + 3]) : 0 }
        if type == 0x0F {
            let size = u32(8)
            let message = b.count >= 12 + size ? String(decoding: b[12..<12 + size], as: UTF8.self) : ""
            onError(String(ui: "Doubao error \(String(u32(4))): \(message)"))
            return false
        }
        guard type == 0x09 else { return true }
        let offset = flags & 0x01 != 0 ? 8 : 4
        let size = u32(offset)
        guard b.count >= offset + 4 + size, b[2] & 0x0F == 0 else { return true }
        let payload = Data(b[(offset + 4)..<(offset + 4 + size)])
        let isFinal = flags & 0x02 != 0
        let json = (try? JSONSerialization.jsonObject(with: payload)) as? [String: Any]
        let result = json?["result"] as? [String: Any]
        if let utterances = result?["utterances"] as? [[String: Any]] {
            if utterances.count < committedUtterances { committedUtterances = utterances.count }
            var tail: [String] = []
            for i in committedUtterances..<utterances.count {
                let text = (utterances[i]["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let definite = utterances[i]["definite"] as? Bool ?? false
                if definite {
                    committedUtterances = i + 1
                    if !text.isEmpty { onUtterance(text) }
                } else if !text.isEmpty {
                    tail.append(text)
                }
            }
            let partial = tail.joined(separator: " ")
            if isFinal {
                if !partial.isEmpty { onUtterance(partial) }
                onPartial("")
                onFinished()
            } else {
                onPartial(partial)
            }
        } else {
            let text = (result?["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if isFinal {
                if !text.isEmpty, committedUtterances == 0 { onUtterance(text) }
                onPartial("")
                onFinished()
            } else if !text.isEmpty {
                onPartial(text)
            }
        }
        return !isFinal
    }

    // MARK: Credentials

    /// Legacy Volcengine speech console App IDs are all ASCII digits; empty or non-numeric values use API Key auth.
    static func isLegacyAppID(_ appID: String) -> Bool {
        let trimmed = appID.trimmingCharacters(in: .whitespacesAndNewlines)
        return !trimmed.isEmpty && trimmed.unicodeScalars.allSatisfy { ("0"..."9").contains($0) }
    }

    /// Keychain account name: the trimmed App ID, or a fixed slot when using a new-console API Key alone.
    static func accountKey(appID: String) -> String {
        let trimmed = appID.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? apiKeyAccount : trimmed
    }

    /// WebSocket handshake headers: legacy console App ID + Access Token, or new console API Key. Never mixes both.
    static func authHeaders(for credentials: Credentials, requestID: String = UUID().uuidString) -> [(String, String)] {
        let appID = credentials.appID.trimmingCharacters(in: .whitespacesAndNewlines)
        if isLegacyAppID(appID) {
            return [
                ("X-Api-App-Key", appID),
                ("X-Api-Access-Key", credentials.token),
                ("X-Api-Resource-Id", resourceID),
                ("X-Api-Connect-Id", requestID),
            ]
        }
        return [
            ("X-Api-Key", credentials.token),
            ("X-Api-Resource-Id", resourceID),
            ("X-Api-Request-Id", requestID),
            ("X-Api-Connect-Id", requestID),
        ]
    }

    static func credentials(appID: String) -> Credentials? {
        let trimmed = appID.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let token = readToken(appID: trimmed) else { return nil }
        return Credentials(appID: trimmed, token: token)
    }

    static func readToken(appID: String) -> String? {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainService,
                                    kSecAttrAccount as String: accountKey(appID: appID), kSecReturnData as String: true]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func saveToken(_ token: String, appID: String) {
        let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainService,
                                   kSecAttrAccount as String: accountKey(appID: appID)]
        SecItemDelete(base as CFDictionary)
        var add = base
        add[kSecValueData as String] = Data(trimmed.utf8)
        SecItemAdd(add as CFDictionary, nil)
    }
}
