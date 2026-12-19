import Foundation

/// Key and text input from concurrent requests. Background input posts to one process and checks
/// the front app around it, so inputs to different apps share the gate and run at once. Taking the
/// front briefly (ElectronFocus: activate, paste through the general pasteboard, restore) holds it
/// alone, so no other input captures a front app that is only borrowed, or overlaps the pasteboard.
final class InputGate {
    private let lock: UnsafeMutablePointer<pthread_rwlock_t>

    init() {
        lock = .allocate(capacity: 1)
        pthread_rwlock_init(lock, nil)
    }

    deinit {
        pthread_rwlock_destroy(lock)
        lock.deallocate()
    }

    func shared<T>(_ body: () throws -> T) rethrows -> T {
        pthread_rwlock_rdlock(lock)
        defer { pthread_rwlock_unlock(lock) }
        return try body()
    }

    func exclusive<T>(_ body: () throws -> T) rethrows -> T {
        pthread_rwlock_wrlock(lock)
        defer { pthread_rwlock_unlock(lock) }
        return try body()
    }
}

/// One gesture at a time per process. An app has one mouse and one keyboard stream: two agents'
/// gestures on one app (allowed by the service for pointer-only plans) alternate whole, so a drag's
/// down, moves and up never interleave with another drag's events. Different apps never wait.
final class GestureLocks {
    private let lock = NSLock()
    private var locks: [pid_t: NSLock] = [:]

    func with<T>(_ pid: pid_t, _ body: () throws -> T) rethrows -> T {
        let l = lock.withLock { () -> NSLock in
            if let l = locks[pid] { return l }
            let l = NSLock()
            locks[pid] = l
            return l
        }
        l.lock()
        defer { l.unlock() }
        return try body()
    }
}
