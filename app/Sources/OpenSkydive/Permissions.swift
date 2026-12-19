// The three macOS approvals OpenSkydive needs, their live status and how to ask for each.
import AppKit
import AVFoundation
import ApplicationServices

enum Permission: String, CaseIterable, Identifiable {
    case screen, accessibility, microphone
    var id: String { rawValue }

    var title: String {
        switch self {
        case .screen: return String(ui: "Screen Recording")
        case .accessibility: return String(ui: "Accessibility")
        case .microphone: return String(ui: "Microphone")
        }
    }

    var detail: String {
        switch self {
        case .screen: return String(ui: "Lets OpenSkydive look at the one window it is working in, even behind other windows.")
        case .accessibility: return String(ui: "Lets it read buttons and fields and click or type in background apps without moving your pointer.")
        case .microphone: return String(ui: "Only while you speak a task. Speech is turned into text on this Mac when macOS supports it.")
        }
    }

    var symbol: String {
        switch self {
        case .screen: return "rectangle.dashed.badge.record"
        case .accessibility: return "hand.point.up.left.and.text"
        case .microphone: return "mic"
        }
    }

    var settingsURL: URL {
        let anchor: String
        switch self {
        case .screen: anchor = "Privacy_ScreenCapture"
        case .accessibility: anchor = "Privacy_Accessibility"
        case .microphone: anchor = "Privacy_Microphone"
        }
        return URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)")!
    }

    var granted: Bool {
        switch self {
        case .screen: return CGPreflightScreenCaptureAccess()
        case .accessibility: return AXIsProcessTrusted()
        case .microphone: return AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
        }
    }

    /// Asks macOS. Screen Recording and Accessibility also open their System Settings list, where
    /// the drag helper docks so the app can be dropped in when macOS did not add it.
    @MainActor
    func request() {
        switch self {
        case .screen:
            if !CGRequestScreenCaptureAccess() { openSettings(); DragHelper.shared.present(for: self) }
        case .accessibility:
            let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            if !AXIsProcessTrustedWithOptions(opts) { openSettings(); DragHelper.shared.present(for: self) }
        case .microphone:
            switch AVCaptureDevice.authorizationStatus(for: .audio) {
            case .notDetermined: AVCaptureDevice.requestAccess(for: .audio) { _ in }
            default: openSettings()
            }
        }
    }

    func openSettings() { NSWorkspace.shared.open(settingsURL) }
}

enum Permissions {
    static var allGranted: Bool { Permission.allCases.allSatisfy(\.granted) }
}

/// Polls the grants once a second so the onboarding cards update as soon as macOS changes them.
@MainActor
final class PermissionStatus: ObservableObject {
    @Published var granted: [Permission: Bool] = [:]
    private var timer: Timer?

    init() {
        refresh()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.refresh() }
        }
    }

    func refresh() {
        let now = Dictionary(uniqueKeysWithValues: Permission.allCases.map { ($0, $0.granted) })
        if now != granted { granted = now }
    }

    var allGranted: Bool { Permission.allCases.allSatisfy { granted[$0] == true } }
}
