import Foundation

/// Fetches models from the server to the device (ModelStore.swift), one at a time, in
/// slices of 8 MiB written straight to the model's part file: a fetch that is cut off (no
/// network, the app put away) goes on from where its part file ends, and never holds a
/// whole model in memory.
///
/// A slice is asked for by revision: when the server's model is replaced while it is being
/// fetched, the server refuses (412) and the fetch stops with that said, instead of mixing
/// two revisions. A slice that fails otherwise is asked for again, up to five times.
public final class Downloader {
    public static let slice = 8 * 1024 * 1024
    private let store: ModelStore
    private let upstream: Upstream
    private let log: Log
    private let queue = DispatchQueue(label: "modellvisaren.downloads")
    private var waiting: [String] = []
    private var running: String?
    private var attempt = 0
    /// Bumped by a cancel, so the answer to a slice asked for before it is thrown away.
    private var generation = 0
    /// How long to wait before asking again, per attempt (tests make it short).
    var backoff: (Int) -> TimeInterval = { attempt in Double(1 << min(attempt, 4)) }

    public init(store: ModelStore, upstream: Upstream, log: Log) {
        self.store = store
        self.upstream = upstream
        self.log = log
    }

    /// Fetches the server's `entry` (a list entry). False when it is no model to fetch.
    @discardableResult
    public func start(_ entry: [String: Any]) -> Bool {
        guard let copy = store.prepareFetch(entry) else {
            return false
        }
        queue.async {
            if self.running != copy.id && !self.waiting.contains(copy.id) {
                self.waiting.append(copy.id)
            }
            self.next()
        }
        return true
    }

    /// Stops fetching `id`; what has arrived is dropped, a kept revision stays.
    public func cancel(_ id: String) {
        queue.async {
            self.waiting.removeAll { $0 == id }
            if self.running == id {
                self.running = nil
                self.generation += 1
            }
            self.store.dropFetch(id)
            self.next()
        }
    }

    public var busy: Bool {
        return queue.sync { running != nil || !waiting.isEmpty }
    }

    private func next() {
        // On `queue`.
        guard running == nil, !waiting.isEmpty else {
            return
        }
        running = waiting.removeFirst()
        attempt = 0
        if let id = running, let copy = store.get(id) {
            log.write("fetch: \(copy.project) / \(copy.name), \(copy.bytes) bytes from \(copy.received)")
        }
        step()
    }

    private func step() {
        // On `queue`.
        guard let id = running, let copy = store.get(id), let rev = copy.fetching else {
            running = nil
            next()
            return
        }
        if copy.received >= copy.bytes {
            do {
                try store.finishFetch(id)
                log.write("fetch: \(copy.name) is on the device")
            } catch {
                store.failFetch(id, "\(error)")
                try? FileManager.default.removeItem(at: store.part(id))
                store.update(id) { $0.received = 0 }
                log.write("fetch: \(copy.name): \(error)")
            }
            running = nil
            next()
            return
        }
        let offset = copy.received
        let length = min(Downloader.slice, copy.bytes - offset)
        let mine = generation
        upstream.send(method: "GET", target: "api/models/\(id)?offset=\(offset)&length=\(length)&rev=\(rev)",
                      headers: [:], body: nil, timeout: 90) { result in
            self.queue.async {
                guard mine == self.generation, self.running == id else {
                    return
                }
                self.got(id, offset, length, result)
            }
        }
    }

    private func got(_ id: String, _ offset: Int, _ length: Int, _ result: Result<HTTPResponse, Error>) {
        // On `queue`.
        var problem: String
        switch result {
        case .success(let response) where response.status == 200 && response.body.count == length:
            do {
                try store.appendPart(id, response.body, at: offset)
                attempt = 0
                step()
                return
            } catch {
                // A full disk, most likely: asking again will not help.
                stop(id, "the device could not keep it: \(error)")
                return
            }
        case .success(let response) where response.status == 412:
            stop(id, "the model was replaced on the server: fetch it again")
            return
        case .success(let response) where response.status == 404:
            stop(id, "the model is no longer on the server")
            return
        case .success(let response):
            problem = "the server answered \(response.status) with \(response.body.count) bytes"
        case .failure(let error):
            problem = Router.describe(error)
        }
        attempt += 1
        if attempt > 5 {
            stop(id, problem)
            return
        }
        log.write("fetch: slice at \(offset): \(problem); again in \(Int(backoff(attempt))) s")
        let mine = generation
        queue.asyncAfter(deadline: .now() + backoff(attempt)) {
            guard mine == self.generation, self.running == id else {
                return
            }
            self.step()
        }
    }

    private func stop(_ id: String, _ reason: String) {
        // On `queue`.
        store.failFetch(id, reason)
        log.write("fetch: stopped: \(reason)")
        running = nil
        next()
    }
}
