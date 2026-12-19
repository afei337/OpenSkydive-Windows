import Foundation

/// Evaluates AX text readback after a typing attempt so we never resend text that already landed.
public enum PartialLanding {
    public enum Outcome: Equatable {
        /// All wanted text is present in the field.
        case complete
        /// Nothing landed at all (`after == before`).
        case unchanged
        /// A strict prefix of `wanted` landed; only `suffix` remains to be sent.
        case sendSuffix(String)
        /// Partial or corrupted text landed (not a strict prefix); do not resend.
        case corrupted(inserted: String)
    }

    public static func evaluate(before: String, after: String, wanted: String) -> Outcome {
        if wanted.isEmpty { return .complete }
        if after == before { return .unchanged }

        let inserted: String
        if !before.isEmpty, after.hasPrefix(before) {
            inserted = String(after.dropFirst(before.count))
        } else if before.isEmpty {
            inserted = after
        } else {
            // Check if all non-empty lines of wanted appear anywhere in after (e.g. cursor in middle).
            let lines = wanted.split(whereSeparator: \.isNewline).map(String.init).filter { !$0.isEmpty }
            if !lines.isEmpty && lines.allSatisfy({ after.contains($0) }) {
                return .complete
            }
            return .corrupted(inserted: after)
        }

        if inserted == wanted || normalized(inserted) == normalized(wanted) {
            return .complete
        }
        let normWanted = normalized(wanted)
        let normInserted = normalized(inserted)
        if !normInserted.isEmpty && normWanted.hasPrefix(normInserted) {
            let suffix = String(normWanted.dropFirst(normInserted.count))
            return suffix.isEmpty ? .complete : .sendSuffix(suffix)
        }
        // Also accept when every non-empty line of wanted appears in inserted (e.g. auto-indent).
        let lines = normWanted.split(separator: "\n").map(String.init).filter { !$0.isEmpty }
        if !lines.isEmpty && lines.allSatisfy({ normInserted.contains($0) }) {
            return .complete
        }
        return .corrupted(inserted: inserted)
    }

    private static func normalized(_ s: String) -> String {
        s.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
    }
}
