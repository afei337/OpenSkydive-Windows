// The voice key: one modifier key pressed on its own, anywhere on the Mac. A tap opens the command
// bar and starts voice input, a second tap ends the take and sends it; held down, it talks until
// released. Keys are read from a listen-only HID event tap, which sees Fn/🌐 before macOS acts on
// it; without the tap (no grant) an NSEvent global monitor stands in. Both use the Accessibility
// grant OpenSkydive already has. Decisions go to the unified log (`log stream --predicate
// 'subsystem == "fun.brezza.openskydive.app"'`).
import AppKit
import Carbon.HIToolbox
import os

enum VoiceKey: String, CaseIterable, Identifiable {
    case leftControl, fn, rightOption, rightCommand, off

    /// Left Control: every keyboard sends it, while many external keyboards keep Fn to themselves.
    static let standard = VoiceKey.leftControl

    var id: String { rawValue }

    var title: String {
        switch self {
        case .leftControl: return String(ui: "Left ⌃ Control")
        case .fn: return "Fn (🌐)"
        case .rightOption: return String(ui: "Right ⌥ Option")
        case .rightCommand: return String(ui: "Right ⌘ Command")
        case .off: return String(ui: "Off")
        }
    }

    /// Short form for menus and hints.
    var symbol: String {
        switch self {
        case .leftControl: return String(ui: "Left ⌃")
        case .fn: return "Fn"
        case .rightOption: return String(ui: "Right ⌥")
        case .rightCommand: return String(ui: "Right ⌘")
        case .off: return ""
        }
    }

    fileprivate var keyCode: Int64? {
        switch self {
        case .leftControl: return Int64(kVK_Control)
        case .fn: return Int64(kVK_Function)
        case .rightOption: return Int64(kVK_RightOption)
        case .rightCommand: return Int64(kVK_RightCommand)
        case .off: return nil
        }
    }

    fileprivate var flag: CGEventFlags {
        switch self {
        case .leftControl: return .maskControl
        case .fn: return .maskSecondaryFn
        case .rightOption: return .maskAlternate
        case .rightCommand: return .maskCommand
        case .off: return []
        }
    }
}

/// Tells taps from holds. The key must be pressed alone: any other key or modifier during the press
/// (⌃C, Fn+arrows, ⌥-typed characters, ⌘ shortcuts) cancels it, so ordinary use never talks. A key
/// pressed during a hold (a slow ⌃C) discards the take that the hold started.
@MainActor
final class VoiceKeyMonitor {
    var onTap: () -> Void = {}
    var onHoldStart: () -> Void = {}
    var onHoldEnd: () -> Void = {}
    var onHoldAbort: () -> Void = {}

    /// A press longer than this is a hold.
    static let holdAfter: TimeInterval = 0.4
    /// The 🌐 key's own key-down/up (kVK 0xB3) that some keyboards send beside the Fn flag change.
    static let globeKeyCode: Int64 = 179
    static let log = Logger(subsystem: "fun.brezza.openskydive.app", category: "voicekey")
    private static let others: CGEventFlags = [.maskCommand, .maskAlternate, .maskControl, .maskShift, .maskSecondaryFn]

    private var key = VoiceKey.off
    private var tap: CFMachPort?
    private var source: CFRunLoopSource?
    private var monitors: [Any] = []
    private var down = false
    private var holding = false
    private var holdTimer: Timer?

    func watch(_ key: VoiceKey) {
        stop()
        self.key = key
        guard key != .off else { return }
        if !installTap() { installMonitors() }
    }

    func stop() {
        if let tap { CGEvent.tapEnable(tap: tap, enable: false) }
        if let source { CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes) }
        tap = nil
        source = nil
        monitors.forEach { NSEvent.removeMonitor($0) }
        monitors.removeAll()
        cancel()
    }

    private func installTap() -> Bool {
        let mask = (1 << CGEventType.flagsChanged.rawValue) | (1 << CGEventType.keyDown.rawValue)
        let me = Unmanaged.passUnretained(self).toOpaque()
        guard let port = CGEvent.tapCreate(tap: .cghidEventTap, place: .headInsertEventTap, options: .listenOnly,
                                           eventsOfInterest: CGEventMask(mask), callback: { _, type, event, ctx in
            let monitor = Unmanaged<VoiceKeyMonitor>.fromOpaque(ctx!).takeUnretainedValue()
            let code = event.getIntegerValueField(.keyboardEventKeycode)
            let flags = event.flags
            MainActor.assumeIsolated { monitor.handle(type: type, code: code, flags: flags) }
            return Unmanaged.passUnretained(event)
        }, userInfo: me) else {
            Self.log.notice("HID event tap unavailable; using the NSEvent monitor")
            return false
        }
        tap = port
        source = CFMachPortCreateRunLoopSource(nil, port, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: port, enable: true)
        Self.log.notice("watching \(self.key.rawValue, privacy: .public) through the HID event tap")
        return true
    }

    private func installMonitors() {
        let mask: NSEvent.EventTypeMask = [.flagsChanged, .keyDown]
        let forward: (NSEvent) -> Void = { [weak self] e in
            guard let cg = e.cgEvent else { return }
            self?.handle(type: cg.type, code: Int64(e.keyCode), flags: cg.flags)
        }
        if let global = NSEvent.addGlobalMonitorForEvents(matching: mask, handler: { e in
            MainActor.assumeIsolated { forward(e) }
        }) { monitors.append(global) }
        if let local = NSEvent.addLocalMonitorForEvents(matching: mask, handler: { e in forward(e); return e }) {
            monitors.append(local)
        }
    }

    private func handle(type: CGEventType, code: Int64, flags: CGEventFlags) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
            return
        }
        if type == .keyDown {
            if code == Self.globeKeyCode { return }
            if down { interrupt("key \(code)") }
            return
        }
        guard type == .flagsChanged else { return }
        guard code == key.keyCode else {
            if down { interrupt("modifier \(code)") }
            return
        }
        if flags.contains(key.flag) {
            guard flags.intersection(Self.others).subtracting(key.flag).isEmpty else { cancel(); return }
            guard !down else { return }
            down = true
            Self.log.notice("\(self.key.rawValue, privacy: .public) down")
            holdTimer = Timer.scheduledTimer(withTimeInterval: Self.holdAfter, repeats: false) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, self.down else { return }
                    self.holding = true
                    Self.log.notice("hold start")
                    self.onHoldStart()
                }
            }
        } else if down {
            let wasHolding = holding
            cancel()
            Self.log.notice("\(wasHolding ? "hold end" : "tap", privacy: .public)")
            wasHolding ? onHoldEnd() : onTap()
        }
    }

    /// Another key joined the press: a pending tap is dropped, and a hold's take is discarded.
    private func interrupt(_ by: String) {
        let wasHolding = holding
        cancel()
        Self.log.notice("\(wasHolding ? "hold aborted" : "cancelled", privacy: .public) by \(by, privacy: .public)")
        if wasHolding { onHoldAbort() }
    }

    private func cancel() {
        holdTimer?.invalidate()
        holdTimer = nil
        down = false
        holding = false
    }
}
