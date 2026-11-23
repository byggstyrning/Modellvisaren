import Foundation

/// Answers every request the page makes on the app's own address (mv://localhost/...): the
/// app is a stand-in for the server on the device. The page is the web version's, unchanged:
/// it asks for the site's files and for api/... as it would ask the server, and this answers
///
///   the site's files               from the version kept on the device (SiteStore.swift)
///   GET api/models                 the server's list, each model with `device` (what is kept
///                                  here) and models kept here that the server no longer has
///                                  (onlyOnDevice); without the server, the device's list.
///                                  X-MV-Source says which: "server" or "device".
///   GET api/models/<id>?offset=&length=[&rev=]
///                                  from the device when it keeps that revision, else the server
///   other api/...                  passed on to the server
///
/// and the app's own addresses, app/...:
///
///   GET  app/status                { app, site, server, device }: how the page knows it is in the app
///   GET  app/models                { models, bytes }: what the device keeps and fetches
///   POST app/models/<id>/download  fetches the server's model to the device (from the list last read)
///   POST app/models/<id>/cancel    stops that, keeping a revision already kept
///   POST app/models/<id>/delete    removes the device's copy (the server's stays)
///   POST app/models/delete-all
///   POST app/site/refresh          asks the server for a newer site now
///   GET  app/log, POST app/log     the app's log; a line from the page into it
///   POST app/alive                 the page has started (the shell's watchdog stops)
///   GET  app/start                 the app's own page: the server's address, what went wrong
///   GET  app/settings[?server=]    the server's address; sets it (JSON when asked for, else back to the site)
public final class Router {
    public let log: Log
    public let settings: SettingsStore
    public let site: SiteStore
    public let store: ModelStore
    public let downloads: Downloader
    private let upstream: Upstream
    private let info: [String: Any]
    private let lock = NSLock()
    private var lastError: String?
    private var reached: Date?
    private let work = DispatchQueue(label: "modellvisaren.router", attributes: .concurrent)

    /// Called when the page says it has started, and when the site's start page has been
    /// handed to the web view (the watchdog counts from then).
    public var onAlive: (() -> Void)?
    public var onPageServed: (() -> Void)?

    public init(log: Log, settings: SettingsStore, upstream: Upstream, site: SiteStore, store: ModelStore, info: [String: Any]) {
        self.log = log
        self.settings = settings
        self.upstream = upstream
        self.site = site
        self.store = store
        self.info = info
        downloads = Downloader(store: store, upstream: upstream, log: log)
    }

    /// Answers `request`; `done` is called once, on any thread.
    public func handle(_ request: HTTPRequest, _ done: @escaping (HTTPResponse) -> Void) {
        work.async {
            if request.path == "app" || request.path.hasPrefix("app/") {
                self.app(request, done)
            } else if request.path.hasPrefix("api/") {
                self.api(request, done)
            } else {
                self.siteFile(request, done)
            }
        }
    }

    // MARK: the site

    private func siteFile(_ request: HTTPRequest, _ done: @escaping (HTTPResponse) -> Void) {
        let isPage = request.path.isEmpty || request.path == "index.html"
        if let file = site.file(request.path) {
            done(file)
            if isPage {
                onPageServed?()
            }
            return
        }
        if site.activeVersion != nil {
            done(.error(404, "not-found", "no such file in the site"))
            return
        }
        // The first start: nothing kept yet, so the site is fetched before anything is shown.
        site.refresh { [weak self] _ in
            guard let self = self else {
                return
            }
            if let file = self.site.file(request.path) {
                done(file)
                if isPage {
                    self.onPageServed?()
                }
            } else if isPage {
                let problem = (self.site.status()["lastError"] as? String) ?? Pages.text("Servern har ingen webbversion.", "The server has no web version.")
                done(.html(Pages.start(server: self.settings.server, problem: problem)))
            } else {
                done(.error(503, "offline", "the site is not on the device yet"))
            }
        }
    }

    // MARK: api/

    private func api(_ request: HTTPRequest, _ done: @escaping (HTTPResponse) -> Void) {
        let parts = request.path.split(separator: "/").map(String.init)
        if request.method == "GET" && parts == ["api", "models"] {
            return listModels(request, done)
        }
        if request.method == "GET" && parts.count == 3 && parts[1] == "models" && ModelStore.isID(parts[2]),
           let offset = request.query["offset"].flatMap(Int.init), let length = request.query["length"].flatMap(Int.init),
           let bytes = store.slice(parts[2], rev: request.query["rev"], offset: offset, length: min(length, 32 * 1024 * 1024)) {
            return done(HTTPResponse(status: 200, headers: ["Content-Type": "application/octet-stream", "Cache-Control": "no-store", "X-MV-Source": "device"], body: bytes))
        }
        pass(request, done)
    }

    /// Passes the request on to the server, and its answer back.
    private func pass(_ request: HTTPRequest, _ done: @escaping (HTTPResponse) -> Void) {
        upstream.send(method: request.method, target: request.target, headers: request.headers, body: request.body, timeout: 60) { result in
            switch result {
            case .success(let response):
                self.note(error: nil)
                done(response)
            case .failure(let error):
                let message = Router.describe(error)
                self.note(error: message)
                self.log.write("server: \(request.method) \(request.target): \(message)")
                done(.error(503, "offline", message, headers: ["X-MV-Offline": "1"]))
            }
        }
    }

    private func listModels(_ request: HTTPRequest, _ done: @escaping (HTTPResponse) -> Void) {
        upstream.send(method: "GET", target: "api/models", headers: [:], body: nil, timeout: 8) { result in
            if case .success(let response) = result, response.status == 200,
               let body = response.jsonObject() as? [String: Any], let models = body["models"] as? [[String: Any]] {
                self.note(error: nil)
                self.store.keepServerList(models)
                var out = body
                out["models"] = self.merged(models)
                done(.json(out, headers: ["X-MV-Source": "server"]))
                return
            }
            let message: String
            switch result {
            case .success(let response): message = "the server answered \(response.status)"
            case .failure(let error): message = Router.describe(error)
            }
            self.note(error: message)
            self.log.write("server: the list: \(message); the device's instead")
            let kept = self.store.list().map { $0.entry(onlyOnDevice: false) }
            done(.json(["models": kept, "store": NSNull(), "offline": message], headers: ["X-MV-Source": "device"]))
        }
    }

    /// The server's list with what the device keeps of each, and what only the device has.
    func merged(_ server: [[String: Any]]) -> [[String: Any]] {
        var ids = Set<String>()
        var out: [[String: Any]] = server.map { entry in
            var row = entry
            if let id = entry["id"] as? String {
                ids.insert(id)
                if let copy = store.get(id) {
                    row["device"] = copy.device
                }
            }
            return row
        }
        for copy in store.list() where !ids.contains(copy.id) && copy.stored != nil {
            out.append(copy.entry(onlyOnDevice: true))
        }
        return out
    }

    private func note(error: String?) {
        lock.lock()
        lastError = error
        if error == nil {
            reached = Date()
        }
        lock.unlock()
    }

    // MARK: app/

    private func app(_ request: HTTPRequest, _ done: @escaping (HTTPResponse) -> Void) {
        let parts = request.path.split(separator: "/").map(String.init)
        let route = parts.dropFirst().joined(separator: "/")
        switch (request.method, route) {
        case ("GET", "status"):
            lock.lock()
            let problem = lastError
            let at = reached
            lock.unlock()
            var server: [String: Any] = ["address": settings.server]
            server["lastError"] = problem ?? NSNull()
            server["reachedAt"] = at.map { $0.timeIntervalSince1970 * 1000 } ?? NSNull()
            let copies = store.list()
            done(.json([
                "app": info,
                "site": site.status(),
                "server": server,
                "device": ["models": copies.filter { $0.stored != nil }.count, "bytes": store.bytesUsed(), "fetching": downloads.busy],
            ]))
        case ("GET", "models"):
            let rows: [[String: Any]] = store.list().map { copy in
                var row = copy.device
                row["id"] = copy.id
                row["project"] = copy.project
                row["name"] = copy.name
                return row
            }
            done(.json(["models": rows, "bytes": store.bytesUsed()]))
        case ("POST", "models/delete-all"):
            for copy in store.list() where copy.fetching != nil {
                downloads.cancel(copy.id)
            }
            store.removeAll()
            log.write("device: every model removed")
            done(HTTPResponse(status: 204))
        case ("POST", let path) where parts.count == 4 && parts[1] == "models" && ModelStore.isID(parts[2]):
            modelAction(parts[2], parts[3], done)
            _ = path
        case ("POST", "site/refresh"):
            site.refresh()
            done(.json(["checking": true], status: 202))
        case ("GET", "log"):
            done(.text(log.text()))
        case ("POST", "log"):
            let text = request.body.flatMap { String(data: $0.prefix(16 * 1024), encoding: .utf8) } ?? request.query["line"] ?? ""
            if !text.isEmpty {
                log.write("page: \(text)")
            }
            done(HTTPResponse(status: 204))
        case ("POST", "alive"):
            onAlive?()
            done(HTTPResponse(status: 204))
        case ("GET", "start"):
            lock.lock()
            let problem = lastError
            lock.unlock()
            done(.html(Pages.start(server: settings.server, problem: request.query["reason"] ?? problem)))
        case ("GET", "settings"):
            let wantsJSON = (request.headers["accept"] ?? "").contains("application/json")
            if let server = request.query["server"] {
                guard settings.setServer(server) else {
                    done(wantsJSON
                        ? .error(400, "bad-address", Pages.text("Det är ingen adress.", "That is not an address."))
                        : .html(Pages.start(server: server, problem: Pages.text("Det är ingen adress.", "That is not an address.")), status: 400))
                    return
                }
                log.write("settings: server \(settings.server)")
                site.refresh()
                // From the start page's form: back to the site, at the new address.
                done(wantsJSON ? .json(["server": settings.server]) : .html(Pages.goTo("/")))
                return
            }
            done(.json(["server": settings.server]))
        default:
            done(.error(404, "not-found", "no such address in the app"))
        }
    }

    private func modelAction(_ id: String, _ action: String, _ done: @escaping (HTTPResponse) -> Void) {
        switch action {
        case "download":
            let fromList = { () -> [String: Any]? in self.store.serverList().first { ($0["id"] as? String) == id } }
            if let entry = fromList() {
                downloads.start(entry)
                done(.json(["id": id, "fetching": true], status: 202))
                return
            }
            // Not in the list last read: read it again first.
            listModels(HTTPRequest(method: "GET", url: URL(string: "mv://localhost/api/models")!)) { _ in
                if let entry = fromList() {
                    self.downloads.start(entry)
                    done(.json(["id": id, "fetching": true], status: 202))
                } else {
                    done(.error(404, "not-found", "the server has no such model"))
                }
            }
        case "cancel":
            downloads.cancel(id)
            done(HTTPResponse(status: 204))
        case "delete":
            if store.get(id)?.fetching != nil {
                downloads.cancel(id)
            }
            store.remove(id)
            log.write("device: \(id) removed")
            done(HTTPResponse(status: 204))
        default:
            done(.error(404, "not-found", "no such action"))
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
