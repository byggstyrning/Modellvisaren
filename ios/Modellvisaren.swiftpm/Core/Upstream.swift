import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// How the app reaches the server. A protocol, so tests can stand in for it.
public protocol Upstream: AnyObject {
    /// Sends `method` to `target` (a path and query relative to the server, as the page
    /// asked for it). `done` is called once, on any thread.
    func send(method: String, target: String, headers: [String: String], body: Data?, timeout: TimeInterval,
              _ done: @escaping (Result<HTTPResponse, Error>) -> Void)
}

public enum UpstreamError: Error, CustomStringConvertible {
    case noServer
    case badAddress(String)

    public var description: String {
        switch self {
        case .noServer: return "no server address is set"
        case .badAddress(let target): return "not an address: \(target)"
        }
    }
}

/// The server over URLSession: plain data tasks with completion handlers (they exist in
/// open-source Foundation too, so this file is tested on Linux).
public final class SessionUpstream: Upstream {
    private let base: () -> URL?
    private let session: URLSession

    /// Headers taken from the server's answer. Not Content-Length or Content-Encoding:
    /// URLSession has already undone the compression, and the body is what it gives.
    static let kept = ["content-type", "cache-control", "etag", "last-modified", "x-mv-rev", "x-mv-source"]

    public init(base: @escaping () -> URL?) {
        self.base = base
        let configuration = URLSessionConfiguration.ephemeral
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.timeoutIntervalForRequest = 60
        configuration.timeoutIntervalForResource = 600
        configuration.httpMaximumConnectionsPerHost = 6
        session = URLSession(configuration: configuration)
    }

    public func send(method: String, target: String, headers: [String: String], body: Data?, timeout: TimeInterval,
                     _ done: @escaping (Result<HTTPResponse, Error>) -> Void) {
        guard let base = base() else {
            done(.failure(UpstreamError.noServer))
            return
        }
        // The site's root is "" - which is no relative URL at all - and means the base itself.
        guard let url = target.isEmpty ? base : URL(string: target, relativeTo: base)?.absoluteURL else {
            done(.failure(UpstreamError.badAddress(target)))
            return
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = method
        for (name, value) in headers where ["content-type", "accept", "if-none-match"].contains(name.lowercased()) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if let body = body, method != "GET", method != "HEAD" {
            request.httpBody = body
        }
        session.dataTask(with: request) { data, response, error in
            if let error = error {
                done(.failure(error))
                return
            }
            guard let http = response as? HTTPURLResponse else {
                done(.failure(URLError(.badServerResponse)))
                return
            }
            var kept: [String: String] = [:]
            for (key, value) in http.allHeaderFields {
                if let name = key as? String, SessionUpstream.kept.contains(name.lowercased()) {
                    kept[name] = "\(value)"
                }
            }
            done(.success(HTTPResponse(status: http.statusCode, headers: kept, body: data ?? Data())))
        }.resume()
    }
}
