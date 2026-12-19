import Darwin
import Foundation

/// Unix domain socket server speaking newline-delimited JSON requests and replies.
final class SocketServer {
    private let path: String
    private let handler: ([String: Any]) async -> [String: Any]
    private var listenFD: Int32 = -1
    private let acceptQueue = DispatchQueue(label: "fun.brezza.openskydive.native.accept")

    init(path: String, handler: @escaping ([String: Any]) async -> [String: Any]) {
        self.path = path
        self.handler = handler
    }

    func start() throws {
        let dir = (path as NSString).deletingLastPathComponent
        try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        unlink(path)

        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else {
            throw NativeError.failed("socket() failed: \(String(cString: strerror(errno)))")
        }

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let maxLen = MemoryLayout.size(ofValue: addr.sun_path)
        let utf8 = Array(path.utf8CString)
        guard utf8.count <= maxLen else {
            close(fd)
            throw NativeError.failed("socket path too long: \(path)")
        }
        withUnsafeMutableBytes(of: &addr.sun_path) { buf in
            for (i, b) in utf8.enumerated() { buf[i] = UInt8(bitPattern: b) }
        }

        let bindRes = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                bind(fd, sockPtr, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard bindRes == 0 else {
            let msg = String(cString: strerror(errno))
            close(fd)
            throw NativeError.failed("bind(\(path)) failed: \(msg)")
        }
        chmod(path, 0o600)
        guard listen(fd, 32) == 0 else {
            let msg = String(cString: strerror(errno))
            close(fd)
            throw NativeError.failed("listen() failed: \(msg)")
        }
        self.listenFD = fd

        acceptQueue.async { [weak self] in
            self?.acceptLoop()
        }
    }

    func stop() {
        if listenFD >= 0 {
            close(listenFD)
            listenFD = -1
        }
        unlink(path)
    }

    private func acceptLoop() {
        while listenFD >= 0 {
            var clientAddr = sockaddr_un()
            var len = socklen_t(MemoryLayout<sockaddr_un>.size)
            let clientFD = withUnsafeMutablePointer(to: &clientAddr) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                    accept(listenFD, sockPtr, &len)
                }
            }
            if clientFD < 0 {
                if errno == EINTR { continue }
                break
            }
            var one: Int32 = 1
            setsockopt(clientFD, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                self?.serveClient(fd: clientFD)
            }
        }
    }

    // Requests on one connection run at the same time (the client matches replies by id): a long
    // op on one app never holds up another app. Ordering between requests is the client's job.
    // Replies are written whole under a lock; the socket closes once the last in-flight reply is out.
    private func serveClient(fd: Int32) {
        let writer = ReplyWriter(fd: fd)
        let inflight = DispatchGroup()
        defer { inflight.notify(queue: .global()) { writer.close() } }
        var buffer = Data()
        var chunk = [UInt8](repeating: 0, count: 8192)
        while true {
            let n = read(fd, &chunk, chunk.count)
            if n <= 0 { break }
            buffer.append(chunk, count: n)
            while let nl = buffer.firstIndex(of: 0x0A) {
                let lineData = buffer.subdata(in: 0..<nl)
                buffer.removeSubrange(0...nl)
                if lineData.isEmpty { continue }
                inflight.enter()
                DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                    defer { inflight.leave() }
                    guard let self else { return }
                    writer.write(self.handleLine(lineData))
                }
            }
        }
    }

    private func handleLine(_ data: Data) -> Data {
        var reqID: Any?
        let response: [String: Any]
        do {
            guard let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw NativeError.invalidArgs("request must be a JSON object")
            }
            reqID = obj["id"]
            let sem = DispatchSemaphore(value: 0)
            var out: [String: Any] = [:]
            Task {
                out = await self.handler(obj)
                sem.signal()
            }
            sem.wait()
            response = out
        } catch {
            var errObj: [String: Any] = ["ok": false, "error": error.localizedDescription]
            if let reqID { errObj["id"] = reqID }
            response = errObj
        }
        var encoded = (try? JSONSerialization.data(withJSONObject: response)) ?? Data("{\"ok\":false,\"error\":\"encode failed\"}".utf8)
        encoded.append(0x0A)
        return encoded
    }
}

/// Writes whole replies to one client socket, one at a time, and closes it once.
private final class ReplyWriter {
    private let fd: Int32
    private let lock = NSLock()
    private var broken = false
    private var closed = false

    init(fd: Int32) { self.fd = fd }

    func write(_ data: Data) {
        lock.withLock {
            guard !broken, !closed else { return }
            if !writeAll(data) { broken = true }
        }
    }

    func close() {
        lock.withLock {
            guard !closed else { return }
            closed = true
            Darwin.close(fd)
        }
    }

    private func writeAll(_ data: Data) -> Bool {
        return data.withUnsafeBytes { raw -> Bool in
            guard let base = raw.baseAddress else { return true }
            var sent = 0
            while sent < data.count {
                let w = Darwin.write(fd, base.advanced(by: sent), data.count - sent)
                if w <= 0 {
                    if errno == EINTR { continue }
                    return false
                }
                sent += w
            }
            return true
        }
    }
}
