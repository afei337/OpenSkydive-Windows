// What the support window shows over the messenger while it loads, and when it cannot load.
import SwiftUI

@MainActor
final class SupportStatus: ObservableObject {
    enum State { case loading, ready, failed }
    @Published var state: State = .loading
}

struct SupportStatusView: View {
    @ObservedObject var status: SupportStatus
    var retry: () -> Void

    var body: some View {
        switch status.state {
        case .ready:
            Color.clear.allowsHitTesting(false)
        case .loading:
            VStack(spacing: 12) {
                ProgressView().controlSize(.small)
                Text("Connecting to support…").foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(.background)
        case .failed:
            VStack(spacing: 12) {
                Image(systemName: "bubble.left.and.exclamationmark.bubble.right").font(.system(size: 28)).foregroundStyle(.secondary)
                Text("Support chat couldn't load").font(.headline)
                Text("Check your internet connection, then try again.")
                    .foregroundStyle(.secondary).multilineTextAlignment(.center)
                Button("Try Again", action: retry).keyboardShortcut(.defaultAction)
            }
            .padding(32)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(.background)
        }
    }
}
