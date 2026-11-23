import Foundation
import WebKit

/// Hands the web view's requests on the app's own scheme (mv://localhost/...) to the router,
/// and its answers back.
///
/// A WKURLSchemeTask must be answered at most once, and never after the web view has stopped
/// it: either raises an Objective-C exception that Swift cannot catch. So every task lives in
/// `live` (touched on the main thread only) from start to its answer or its stop, and an
/// answer for a task no longer there is dropped.
final class SchemeBridge: NSObject, WKURLSchemeHandler {
    private let router: Router
    private var live: [Int: WKURLSchemeTask] = [:]
    private var lastID = 0

    init(router: Router) {
        self.router = router
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        lastID += 1
        let id = lastID
        live[id] = task
        let source = task.request
        guard let url = source.url else {
            finish(id, .error(400, "bad-request", "no address"), URL(string: "mv://localhost/")!)
            return
        }
        let body = source.httpBody ?? source.httpBodyStream.map(SchemeBridge.drain)
        let request = HTTPRequest(method: source.httpMethod ?? "GET", url: url, headers: source.allHTTPHeaderFields ?? [:], body: body)
        router.handle(request) { [weak self] response in
            DispatchQueue.main.async {
                self?.finish(id, response, url)
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        for (id, known) in live where known === task {
            live[id] = nil
        }
    }

    private func finish(_ id: Int, _ response: HTTPResponse, _ url: URL) {
        guard let task = live.removeValue(forKey: id) else {
            return
        }
        var headers = response.headers
        headers["Content-Length"] = String(response.body.count)
        if headers["Cache-Control"] == nil {
            headers["Cache-Control"] = "no-store"
        }
        guard let answer = HTTPURLResponse(url: url, statusCode: response.status, httpVersion: "HTTP/1.1", headerFields: headers) else {
            task.didFailWithError(URLError(.badServerResponse))
            return
        }
        task.didReceive(answer)
        if !response.body.isEmpty {
            task.didReceive(response.body)
        }
        task.didFinish()
    }

    /// A request body that came as a stream, read whole (at most 64 MiB).
    private static func drain(_ stream: InputStream) -> Data {
        var data = Data()
        let size = 64 * 1024
        var buffer = [UInt8](repeating: 0, count: size)
        stream.open()
        defer { stream.close() }
        while data.count < 64 * 1024 * 1024 {
            let read = stream.read(&buffer, maxLength: size)
            if read <= 0 {
                break
            }
            data.append(buffer, count: read)
        }
        return data
    }
}
