import CoreGraphics
import Foundation

/// Coordinate-space pointer input into a background window (pointer never moves,
/// frontmost app and key window never change).
///
/// NAT·指针 implements this protocol under `native/Sources/OSDNative/Pointer/`
/// by declaring `@objc(OSDPointerDriver) final class PointerDriver: NSObject, BackgroundPointer`
/// with `required override init()`. `PointerLocator.shared` discovers it automatically at runtime
/// so NAT·指针 never needs to edit files outside `native/Sources/OSDNative/Pointer/`.
public protocol BackgroundPointer: AnyObject {
    /// Click at `point` in window-local pixel coordinates (matching `frameSize` of the last `frame`).
    /// `windowFrame` is in global screen points (top-left origin, CoreGraphics coordinates).
    /// `holdMs` is how long the button stays down; `flags` (CGEventFlags raw value) ride on the
    /// button events, as if those modifier keys were held (Device Hub forwards a click on a streamed
    /// physical iPhone only with Command).
    func click(
        pid: pid_t,
        windowID: CGWindowID,
        windowFrame: CGRect,
        frameSize: CGSize,
        point: CGPoint,
        button: String,
        count: Int,
        holdMs: Int,
        flags: UInt64
    ) throws

    /// Drag from `from` to `to` in window-local pixel coordinates.
    func drag(
        pid: pid_t,
        windowID: CGWindowID,
        windowFrame: CGRect,
        frameSize: CGSize,
        from: CGPoint,
        to: CGPoint,
        flags: UInt64
    ) throws

    /// Scroll at `point` in window-local pixel coordinates in `direction` ("up"|"down"|"left"|"right") by `pages`.
    func scroll(
        pid: pid_t,
        windowID: CGWindowID,
        windowFrame: CGRect,
        frameSize: CGSize,
        point: CGPoint,
        direction: String,
        pages: Double
    ) throws
}

final class UnimplementedPointer: BackgroundPointer {
    func click(pid: pid_t, windowID: CGWindowID, windowFrame: CGRect, frameSize: CGSize, point: CGPoint, button: String, count: Int, holdMs: Int, flags: UInt64) throws {
        throw NativeError.unimplemented("coordinate pointer driver not installed (NAT·指针)")
    }

    func drag(pid: pid_t, windowID: CGWindowID, windowFrame: CGRect, frameSize: CGSize, from: CGPoint, to: CGPoint, flags: UInt64) throws {
        throw NativeError.unimplemented("coordinate pointer driver not installed (NAT·指针)")
    }

    func scroll(pid: pid_t, windowID: CGWindowID, windowFrame: CGRect, frameSize: CGSize, point: CGPoint, direction: String, pages: Double) throws {
        throw NativeError.unimplemented("coordinate pointer driver not installed (NAT·指针)")
    }
}

enum PointerLocator {
    static let shared: any BackgroundPointer = {
        if let cls = NSClassFromString("OSDPointerDriver") as? NSObject.Type,
           let inst = cls.init() as? any BackgroundPointer {
            return inst
        }
        return UnimplementedPointer()
    }()
}
