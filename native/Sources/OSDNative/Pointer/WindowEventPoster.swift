import AppKit
import CoreGraphics
import Foundation

/// Coordinate conversion and background mouse event posting via NSEvent.mouseEvent -> CGEventPostToPid.
enum WindowEventPoster {
    private static let lock = NSLock()
    private static var eventCounter: Int = 1000
    private static let deviceHub = "com.apple.dt.Devices"

    /// Modifier names (cmd, shift, alt/option, ctrl) as a CGEventFlags raw value. Without names,
    /// coordinate input into Device Hub carries Command: its view of a streamed physical iPhone
    /// forwards a click or drag to the phone only then (measured 2026-12-16, iPhone 17 Pro Max:
    /// plain presses of 0-150 ms were dropped, Command presses of 0-80 ms all landed).
    static func modifierFlags(_ names: [String]?, bundleID: String) -> UInt64 {
        guard let names else { return bundleID == deviceHub ? CGEventFlags.maskCommand.rawValue : 0 }
        return names.reduce(UInt64(0)) { acc, n in
            switch n.lowercased() {
            case "cmd", "command", "super", "meta": return acc | CGEventFlags.maskCommand.rawValue
            case "shift": return acc | CGEventFlags.maskShift.rawValue
            case "alt", "option", "opt": return acc | CGEventFlags.maskAlternate.rawValue
            case "ctrl", "control": return acc | CGEventFlags.maskControl.rawValue
            default: return acc
            }
        }
    }

    private static func nextEventNumber() -> Int {
        lock.withLock {
            eventCounter += 1
            return eventCounter
        }
    }

    static func primaryScreenHeight() -> Double {
        let h = Double(CGDisplayBounds(CGMainDisplayID()).height)
        return h > 0 ? h : 1440.0
    }

    /// Converts window-local pixel coordinates (matching `frameSize`) into window-local points
    /// (top-left origin) and global CoreGraphics screen points (top-left origin).
    static func resolvePoints(
        pixelPoint: CGPoint,
        windowFrame: CGRect,
        frameSize: CGSize
    ) -> (localTopLeft: CGPoint, global: CGPoint) {
        let sx = frameSize.width > 0 ? windowFrame.width / frameSize.width : 1.0
        let sy = frameSize.height > 0 ? windowFrame.height / frameSize.height : 1.0
        let localX = pixelPoint.x * sx
        let localY = pixelPoint.y * sy
        let local = CGPoint(x: localX, y: localY)
        let global = CGPoint(x: windowFrame.minX + localX, y: windowFrame.minY + localY)
        return (local, global)
    }

    /// Computes the NSEvent.mouseEvent location that yields `locationInWindow == (localX, winH - localY)`
    /// inside a remote process when delivered via CGEventPostToPid.
    static func compensatedNSEventLocation(localTopLeft: CGPoint, screenHeight: Double? = nil) -> CGPoint {
        let h = screenHeight ?? primaryScreenHeight()
        return CGPoint(x: localTopLeft.x, y: h - localTopLeft.y)
    }

    /// Builds a window-targeted CGEvent with both field 51 (windowNumber) and fields 91/92 set.
    static func makeEvent(
        type: NSEvent.EventType,
        windowID: CGWindowID,
        localTopLeft: CGPoint,
        pid: pid_t,
        eventNumber: Int,
        clickCount: Int,
        pressure: Float,
        delta: CGPoint? = nil,
        flags: UInt64 = 0
    ) -> CGEvent? {
        let nsLoc = compensatedNSEventLocation(localTopLeft: localTopLeft)
        guard let ns = NSEvent.mouseEvent(
            with: type,
            location: nsLoc,
            modifierFlags: [],
            timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: Int(windowID),
            context: nil,
            eventNumber: eventNumber,
            clickCount: clickCount,
            pressure: pressure
        ), let cg = ns.cgEvent else {
            return nil
        }
        cg.setIntegerValueField(.eventTargetUnixProcessID, value: Int64(pid))
        cg.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(windowID))
        cg.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(windowID))
        if flags != 0, type != .mouseMoved { cg.flags = CGEventFlags(rawValue: flags) }
        if let delta {
            cg.setIntegerValueField(.mouseEventDeltaX, value: Int64(delta.x.rounded()))
            cg.setIntegerValueField(.mouseEventDeltaY, value: Int64(delta.y.rounded()))
        }
        return cg
    }

    static func click(
        pid: pid_t,
        windowID: CGWindowID,
        localTopLeft: CGPoint,
        button: String,
        count: Int,
        holdMs: Int = 22,
        flags: UInt64 = 0
    ) throws {
        let (downType, upType): (NSEvent.EventType, NSEvent.EventType)
        switch button.lowercased() {
        case "right":
            downType = .rightMouseDown
            upType = .rightMouseUp
        case "middle", "other":
            downType = .otherMouseDown
            upType = .otherMouseUp
        default:
            downType = .leftMouseDown
            upType = .leftMouseUp
        }

        if let mv = makeEvent(
            type: .mouseMoved, windowID: windowID, localTopLeft: localTopLeft,
            pid: pid, eventNumber: 0, clickCount: 0, pressure: 0
        ) {
            mv.postToPid(pid)
            usleep(8_000)
        }

        let clicks = max(1, count)
        for idx in 1...clicks {
            let evNum = nextEventNumber()
            guard let down = makeEvent(
                type: downType, windowID: windowID, localTopLeft: localTopLeft,
                pid: pid, eventNumber: evNum, clickCount: idx, pressure: 1.0, flags: flags
            ) else {
                throw NativeError.failed("failed to construct mouse CGEvent")
            }
            down.postToPid(pid)
            usleep(useconds_t(max(holdMs, 0)) * 1000)
            // Built after the hold: an event carries its creation time, and a receiver that measures
            // the press from the timestamps (Device Hub streaming a physical iPhone drops a press of
            // ~0 ms as noise) must see the hold.
            guard let up = makeEvent(
                type: upType, windowID: windowID, localTopLeft: localTopLeft,
                pid: pid, eventNumber: evNum, clickCount: idx, pressure: 0.0, flags: flags
            ) else {
                throw NativeError.failed("failed to construct mouse CGEvent")
            }
            up.postToPid(pid)
            if idx < clicks {
                usleep(40_000)
            }
        }
    }

    static func drag(
        pid: pid_t,
        windowID: CGWindowID,
        fromLocal: CGPoint,
        toLocal: CGPoint,
        steps: Int = 14,
        stepDelayUs: useconds_t = 12_000,
        flags: UInt64 = 0
    ) throws {
        let evNum = nextEventNumber()
        if let mv = makeEvent(
            type: .mouseMoved, windowID: windowID, localTopLeft: fromLocal,
            pid: pid, eventNumber: 0, clickCount: 0, pressure: 0
        ) {
            mv.postToPid(pid)
            usleep(8_000)
        }
        guard let down = makeEvent(
            type: .leftMouseDown, windowID: windowID, localTopLeft: fromLocal,
            pid: pid, eventNumber: evNum, clickCount: 1, pressure: 1.0, flags: flags
        ) else {
            throw NativeError.failed("failed to construct drag mouseDown CGEvent")
        }
        down.postToPid(pid)
        usleep(25_000)

        let n = max(2, steps)
        var prev = fromLocal
        for i in 1...n {
            let t = Double(i) / Double(n)
            let cur = CGPoint(
                x: fromLocal.x + (toLocal.x - fromLocal.x) * t,
                y: fromLocal.y + (toLocal.y - fromLocal.y) * t
            )
            let delta = CGPoint(x: cur.x - prev.x, y: cur.y - prev.y)
            if let dragEv = makeEvent(
                type: .leftMouseDragged, windowID: windowID, localTopLeft: cur,
                pid: pid, eventNumber: evNum, clickCount: 1, pressure: 1.0, delta: delta, flags: flags
            ) {
                dragEv.postToPid(pid)
            }
            prev = cur
            usleep(stepDelayUs)
        }

        if let up = makeEvent(
            type: .leftMouseUp, windowID: windowID, localTopLeft: toLocal,
            pid: pid, eventNumber: evNum, clickCount: 1, pressure: 0.0, flags: flags
        ) {
            up.postToPid(pid)
        }
    }
}
