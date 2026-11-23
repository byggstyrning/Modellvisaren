import Foundation
#if canImport(Glibc)
import Glibc
#elseif canImport(Darwin)
import Darwin
#endif

/// A small HTTP/1.1 server on 127.0.0.1 for the Linux checks: one thread per connection,
/// one request per connection (Connection: close). Enough to stand in for the Modellvisaren
/// server in tests, and to let a browser talk to the app's core (CoreHost).
public final class TestServer {
    public struct Request {
        public let method: String
        public let target: String
        public let headers: [String: String]
        public let body: Data
    }

    public typealias Handler = (Request, @escaping (HTTPAnswer) -> Void) -> Void

    public struct HTTPAnswer {
        public var status: Int
        public var headers: [String: String]
        public var body: Data
        public init(status: Int, headers: [String: String] = [:], body: Data = Data()) {
            self.status = status
            self.headers = headers
            self.body = body
        }
    }

    public let port: UInt16
    private let socket: Int32
    private let handler: Handler
    private var running = true

    /// Listens on `port` (0: any free one) and answers with `handler`.
    public init(host: String = "127.0.0.1", port: UInt16 = 0, handler: @escaping Handler) throws {
        self.handler = handler
        #if canImport(Glibc)
        let fd = Glibc.socket(AF_INET, Int32(SOCK_STREAM.rawValue), 0)
        #else
        let fd = Darwin.socket(AF_INET, SOCK_STREAM, 0)
        #endif
        guard fd >= 0 else {
            throw POSIXError(.EIO)
        }
        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr.s_addr = inet_addr(host)
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
        guard bound == 0, listen(fd, 64) == 0 else {
            close(fd)
            throw POSIXError(.EADDRINUSE)
        }
        var actual = sockaddr_in()
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafeMutablePointer(to: &actual) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &length) }
        }
        self.port = UInt16(bigEndian: actual.sin_port)
        socket = fd
        let thread = Thread { [weak self] in self?.acceptLoop() }
        thread.start()
    }

    public var base: URL {
        return URL(string: "http://127.0.0.1:\(port)/")!
    }

    public func stop() {
        running = false
        shutdown(socket, Int32(SHUT_RDWR))
        close(socket)
    }

    private func acceptLoop() {
        while running {
            let client = accept(socket, nil, nil)
            if client < 0 {
                if !running {
                    return
                }
                continue
            }
            let thread = Thread { [weak self] in self?.serve(client) }
            thread.start()
        }
    }

    private func serve(_ client: Int32) {
        guard let request = read(client) else {
            close(client)
            return
        }
        let done = DispatchSemaphore(value: 0)
        var answer = HTTPAnswer(status: 500)
        handler(request) { result in
            answer = result
            done.signal()
        }
        done.wait()
        var head = "HTTP/1.1 \(answer.status) \(answer.status < 400 ? "OK" : "Error")\r\n"
        var headers = answer.headers
        headers["Content-Length"] = String(answer.body.count)
        headers["Connection"] = "close"
        for (name, value) in headers {
            head += "\(name): \(value)\r\n"
        }
        head += "\r\n"
        var bytes = Data(head.utf8)
        if request.method != "HEAD" {
            bytes.append(answer.body)
        }
        bytes.withUnsafeBytes { raw in
            var sent = 0
            while sent < raw.count {
                let n = send(client, raw.baseAddress! + sent, raw.count - sent, Int32(MSG_NOSIGNAL))
                if n <= 0 {
                    break
                }
                sent += n
            }
        }
        close(client)
    }

    private func read(_ client: Int32) -> Request? {
        var buffer = [UInt8](repeating: 0, count: 64 * 1024)
        var data = Data()
        var headEnd: Range<Data.Index>?
        while headEnd == nil {
            let n = recv(client, &buffer, buffer.count, 0)
            if n <= 0 {
                return nil
            }
            data.append(buffer, count: n)
            headEnd = data.range(of: Data("\r\n\r\n".utf8))
            if data.count > 1024 * 1024 && headEnd == nil {
                return nil
            }
        }
        guard let end = headEnd, let head = String(data: data[..<end.lowerBound], encoding: .utf8) else {
            return nil
        }
        var lines = head.components(separatedBy: "\r\n")
        let first = lines.removeFirst().split(separator: " ")
        guard first.count >= 2 else {
            return nil
        }
        var headers: [String: String] = [:]
        for line in lines {
            if let colon = line.firstIndex(of: ":") {
                headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            }
        }
        var body = Data(data[end.upperBound...])
        let length = Int(headers["content-length"] ?? "0") ?? 0
        while body.count < length {
            let n = recv(client, &buffer, min(buffer.count, length - body.count), 0)
            if n <= 0 {
                return nil
            }
            body.append(buffer, count: n)
        }
        return Request(method: String(first[0]), target: String(first[1]), headers: headers, body: body)
    }
}
