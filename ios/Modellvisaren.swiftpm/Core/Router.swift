import Foundation

/// Answers every request the page makes on the app's own address (mv://localhost/...).
///
/// The page is the web version's, unchanged: it asks api/... and the site's files exactly as
/// it would ask the server, and this answers them - for now by asking the server. The app's
/// own addresses, app/..., are answered here:
///
///   GET  app/status              { app, site, server, device }: also how the page knows it is in the app
///   GET  app/log                 the app's log, as text
///   POST app/log                 a line from the page (its errors) into that log
///   POST app/alive               the page has started (the shell's watchdog stops)
///   GET  app/start               the app's own page: the server's address, what went wrong
///   GET  app/settings            { server }
///   GET  app/settings?server=    sets the address; from the start page's form, back to the site
public final class Router {
    public let log: Log
    public let settings: SettingsStore
    private let upstream: Upstream
    private let info: [String: Any]
    private let lock = NSLock()
    private var lastError: String?
    private var reached: Date?

    /// Called when the page says it has started.
    public var onAlive: (() -> Void)?

    public init(log: Log, settings: SettingsStore, upstream: Upstream, info: [String: Any]) {
        self.log = log
        self.settings = settings
        self.upstream = upstream
        self.info = info
    }

    /// Answers `request`; `done` is called once, on any thread.
    public func handle(_ request: HTTPRequest, _ done: @escaping (HTTPResponse) -> Void) {
        if request.path == "app" || request.path.hasPrefix("app/") {
            done(app(request))
            return
        }
        let isPage = request.method == "GET" && (request.path.isEmpty || request.path == "index.html")
        upstream.send(method: request.method, target: request.target, headers: request.headers, body: request.body,
                      timeout: isPage ? 8 : 60) { [weak self] result in
            guard let self = self else {
                return
            }
            switch result {
            case .success(let response):
                self.note(error: nil)
                done(response)
            case .failure(let error):
                let message = Router.describe(error)
                self.note(error: message)
                self.log.write("server: \(request.method) \(request.target): \(message)")
                if isPage {
                    // No site without the server (yet): the app's own page says why, and where it looks.
                    done(.html(Pages.start(server: self.settings.server, problem: message)))
                } else {
                    done(.error(503, "offline", message, headers: ["X-MV-Offline": "1"]))
                }
            }
        }
    }

    private func note(error: String?) {
        lock.lock()
        lastError = error
        if error == nil {
            reached = Date()
        }
        lock.unlock()
    }

    private func app(_ request: HTTPRequest) -> HTTPResponse {
        let route = String(request.path.dropFirst(min(4, request.path.count)))
        switch (request.method, route) {
        case ("GET", "status"):
            lock.lock()
            let problem = lastError
            let at = reached
            lock.unlock()
            var server: [String: Any] = ["address": settings.server]
            server["lastError"] = problem ?? NSNull()
            server["reachedAt"] = at.map { $0.timeIntervalSince1970 * 1000 } ?? NSNull()
            return .json([
                "app": info,
                "site": ["source": "server"],
                "server": server,
                "device": ["models": 0, "bytes": 0],
            ])
        case ("GET", "log"):
            return .text(log.text())
        case ("POST", "log"):
            let text = request.body.flatMap { String(data: $0.prefix(16 * 1024), encoding: .utf8) } ?? request.query["line"] ?? ""
            if !text.isEmpty {
                log.write("page: \(text)")
            }
            return HTTPResponse(status: 204)
        case ("POST", "alive"):
            onAlive?()
            return HTTPResponse(status: 204)
        case ("GET", "start"):
            lock.lock()
            let problem = lastError
            lock.unlock()
            return .html(Pages.start(server: settings.server, problem: request.query["reason"] ?? problem))
        case ("GET", "settings"):
            if let server = request.query["server"] {
                guard settings.setServer(server) else {
                    return .html(Pages.start(server: server, problem: Pages.text("Det är ingen adress.", "That is not an address.")), status: 400)
                }
                log.write("settings: server \(settings.server)")
                // From the start page's form: back to the site, at the new address.
                return .html(Pages.goTo("/"))
            }
            return .json(["server": settings.server])
        default:
            return .error(404, "not-found", "no such address in the app")
        }
    }

    /// An error as a person can read it, with its domain and code for the log.
    public static func describe(_ error: Error) -> String {
        if let upstream = error as? UpstreamError {
            return upstream.description
        }
        let ns = error as NSError
        return "\(ns.localizedDescription) (\(ns.domain) \(ns.code))"
    }
}
