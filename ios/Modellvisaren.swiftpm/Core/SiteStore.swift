import Foundation

/// The web version's site kept on the device, so the app opens with no connection and a
/// change to the pages reaches it from the server with no new build of the app.
///
///     site/active.txt          the version the page is served from
///     site/<version>.pack      that version, and the one before it (SitePack.swift)
///
/// The server says which version it has in site.json ({ version, pack, bytes }). A newer one
/// is fetched whole, checked, and only then made the active one: a page never gets half of
/// two versions. A page already open goes on loading its own version's files (a/<version>/...),
/// which the pack it came from still holds.
public final class SiteStore {
    private let folder: URL
    private let upstream: Upstream
    private let log: Log
    private let queue = DispatchQueue(label: "modellvisaren.site")
    private var packs: [String: SitePack] = [:]
    private var active: String?
    private var checking = false
    private var waiting: [(String?) -> Void] = []
    private var lastError: String?
    private var lastChecked: Date?
    private let keep = 2

    public init(folder: URL, upstream: Upstream, log: Log) {
        self.folder = folder
        self.upstream = upstream
        self.log = log
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        if let text = try? String(contentsOf: folder.appendingPathComponent("active.txt"), encoding: .utf8) {
            let version = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if !version.isEmpty, (try? load(version)) != nil {
                active = version
            }
        }
    }

    private func packFile(_ version: String) -> URL {
        return folder.appendingPathComponent("\(SiteStore.safe(version)).pack")
    }

    /// A version as a file name: what the build writes is letters, digits, dots and dashes.
    static func safe(_ version: String) -> String {
        return String(version.map { $0.isLetter || $0.isNumber || $0 == "." || $0 == "-" ? $0 : "_" })
    }

    @discardableResult
    private func load(_ version: String) throws -> SitePack {
        if let pack = packs[version] {
            return pack
        }
        let pack = try SitePack(file: packFile(version))
        packs[version] = pack
        return pack
    }

    /// { active, checking, lastError, lastChecked } for app/status.
    public func status() -> [String: Any] {
        return queue.sync {
            [
                "active": active ?? NSNull(),
                "kept": packs.keys.sorted(),
                "checking": checking,
                "lastError": lastError ?? NSNull(),
                "lastChecked": lastChecked.map { $0.timeIntervalSince1970 * 1000 } ?? NSNull(),
            ] as [String: Any]
        }
    }

    public var activeVersion: String? {
        return queue.sync { active }
    }

    /// A site file for `path` ("" is index.html; a/<version>/... from that version's pack,
    /// any other from the active one), or nil when no pack has it.
    public func file(_ path: String) -> HTTPResponse? {
        let wanted = path.isEmpty ? "index.html" : path
        let pack: SitePack? = queue.sync {
            if wanted.hasPrefix("a/") {
                let parts = wanted.split(separator: "/", maxSplits: 2)
                if parts.count >= 2, let version = Optional(String(parts[1])), (try? load(version)) != nil {
                    return packs[version]
                }
            }
            return active.flatMap { packs[$0] }
        }
        guard let pack = pack, let data = try? pack.read(wanted) else {
            return nil
        }
        // The pages and the site's description change with a version; a version's own
        // folder never does.
        let cache = wanted.hasPrefix("a/") ? "public, max-age=31536000, immutable" : "no-cache"
        return HTTPResponse(status: 200, headers: ["Content-Type": Mime.of(wanted), "Cache-Control": cache], body: data)
    }

    /// Asks the server for its version and fetches it when it is not the active one.
    /// `done` gets the active version afterwards (nil: still none), on any thread. Calls
    /// while one check runs wait for that one.
    public func refresh(_ done: @escaping (String?) -> Void = { _ in }) {
        queue.async {
            self.waiting.append(done)
            if self.checking {
                return
            }
            self.checking = true
            self.upstream.send(method: "GET", target: "site.json", headers: [:], body: nil, timeout: 8) { result in
                self.queue.async { self.got(result) }
            }
        }
    }

    private func finish(error: String?) {
        // On `queue`.
        lastError = error
        lastChecked = Date()
        checking = false
        let callbacks = waiting
        waiting = []
        let version = active
        if let error = error {
            log.write("site: \(error)")
        }
        DispatchQueue.global().async {
            for callback in callbacks {
                callback(version)
            }
        }
    }

    private func got(_ result: Result<HTTPResponse, Error>) {
        // On `queue`.
        switch result {
        case .failure(let error):
            finish(error: "site.json: \(Router.describe(error))")
        case .success(let response):
            guard response.status == 200, let about = response.jsonObject() as? [String: Any],
                  let version = about["version"] as? String, let path = about["pack"] as? String,
                  let bytes = (about["bytes"] as? NSNumber)?.intValue else {
                finish(error: "site.json: an answer \(response.status) that says no version")
                return
            }
            if version == active {
                finish(error: nil)
                return
            }
            if (try? load(version)) != nil {
                activate(version)
                finish(error: nil)
                return
            }
            log.write("site: fetching \(version) (\(bytes) bytes)")
            upstream.send(method: "GET", target: path, headers: [:], body: nil, timeout: 300) { result in
                self.queue.async { self.fetched(version, bytes, result) }
            }
        }
    }

    private func fetched(_ version: String, _ bytes: Int, _ result: Result<HTTPResponse, Error>) {
        // On `queue`.
        switch result {
        case .failure(let error):
            finish(error: "the site's pack: \(Router.describe(error))")
        case .success(let response):
            guard response.status == 200, response.body.count == bytes else {
                finish(error: "the site's pack: \(response.status), \(response.body.count) of \(bytes) bytes")
                return
            }
            let target = packFile(version)
            let part = target.appendingPathExtension("part")
            do {
                try response.body.write(to: part)
                let pack = try SitePack(file: part)
                guard pack.version == version else {
                    throw SitePack.Failure.notAPack("it is \(pack.version), not \(version)")
                }
                try? FileManager.default.removeItem(at: target)
                try FileManager.default.moveItem(at: part, to: target)
                packs[version] = try SitePack(file: target)
                activate(version)
                finish(error: nil)
            } catch {
                try? FileManager.default.removeItem(at: part)
                finish(error: "the site's pack: \(error)")
            }
        }
    }

    private func activate(_ version: String) {
        // On `queue`.
        let previous = active
        active = version
        try? Data(version.utf8).write(to: folder.appendingPathComponent("active.txt"), options: .atomic)
        log.write("site: \(version) is active\(previous.map { " (was \($0))" } ?? "")")
        // Keep this one and the one before it; a page may still be running that one.
        let keepVersions = Set([version, previous].compactMap { $0 })
        for (known, _) in packs where !keepVersions.contains(known) {
            packs[known] = nil
        }
        if let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path) {
            for name in names where name.hasSuffix(".pack") {
                let base = String(name.dropLast(5))
                if !keepVersions.map(SiteStore.safe).contains(base) {
                    try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
                }
            }
        }
        _ = keep
    }
}
