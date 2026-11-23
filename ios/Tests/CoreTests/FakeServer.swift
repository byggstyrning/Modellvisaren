import Foundation
import TestHTTP

/// A stand-in for the Modellvisaren server (web/server/), over real HTTP: a site in versions
/// (site.json and its pack) and models in slices, with ways to fail.
final class FakeServer {
    struct Model {
        var entry: [String: Any]
        var bytes: Data
    }

    private let lock = NSLock()
    private var server: TestServer!
    private(set) var hits: [String] = []

    var siteVersion = "1.0.0-a"
    var siteFiles: [String: Data] = [:]
    /// What the pack's bytes are replaced by, to send a broken one.
    var packOverride: Data?
    var models: [String: Model] = [:]
    /// Slice requests to answer with 500 before answering properly.
    var failSlices = 0
    /// Answer every slice with 412 (the model replaced meanwhile).
    var replaced = false
    var online = true

    init() throws {
        server = try TestServer { [weak self] request, answer in
            guard let self = self else {
                return answer(.init(status: 500))
            }
            answer(self.respond(request))
        }
    }

    var base: String { server.base.absoluteString }

    func stop() {
        server.stop()
    }

    static func pack(version: String, files: [String: Data]) -> Data {
        var index: [String: [Int]] = [:]
        var body = Data()
        for path in files.keys.sorted() {
            index[path] = [body.count, files[path]!.count]
            body.append(files[path]!)
        }
        let json = try! JSONSerialization.data(withJSONObject: ["version": version, "files": index])
        var out = Data("MVSITE1\n".utf8)
        var length = UInt64(json.count).littleEndian
        withUnsafeBytes(of: &length) { out.append(contentsOf: $0) }
        out.append(json)
        out.append(body)
        return out
    }

    /// A model's bytes as the viewer packs them: anything, then "MVANNOT1".
    static func bundle(_ size: Int, seed: UInt8 = 1) -> Data {
        var data = Data((0..<(size - 8)).map { UInt8(truncatingIfNeeded: $0 &* 31 &+ Int(seed)) })
        data.append(Data("MVANNOT1".utf8))
        return data
    }

    func addModel(id: String, rev: String, project: String, name: String, bytes: Data) {
        lock.lock()
        models[id] = Model(entry: ["id": id, "rev": rev, "project": project, "name": name, "bytes": bytes.count,
                                   "ifcSize": 1000, "ifcModified": 1_700_000_000_000, "format": "F", "uploaded": 1_800_000_000_000],
                           bytes: bytes)
        lock.unlock()
    }

    private func respond(_ request: TestServer.Request) -> TestServer.HTTPAnswer {
        lock.lock()
        defer { lock.unlock() }
        hits.append("\(request.method) \(request.target)")
        guard online else {
            return .init(status: 503)
        }
        let url = URLComponents(string: "http://x\(request.target)")!
        let path = url.path
        let query = Dictionary(uniqueKeysWithValues: (url.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        let pack = FakeServer.pack(version: siteVersion, files: siteFiles)
        switch path {
        case "/site.json":
            let about: [String: Any] = ["version": siteVersion, "pack": "a/\(siteVersion)/site.pack", "bytes": pack.count]
            return .init(status: 200, headers: ["Content-Type": "application/json"], body: try! JSONSerialization.data(withJSONObject: about))
        case "/a/\(siteVersion)/site.pack":
            return .init(status: 200, body: packOverride ?? pack)
        case "/api/models":
            let list = models.values.map { $0.entry }
            return .init(status: 200, headers: ["Content-Type": "application/json"],
                         body: try! JSONSerialization.data(withJSONObject: ["models": list, "store": ["bytes": 1, "limit": 2]]))
        case "/api/diag":
            return .init(status: 201, headers: ["Content-Type": "application/json"], body: Data("{\"id\":\"d\"}".utf8))
        default:
            break
        }
        if path.hasPrefix("/api/models/") {
            let id = String(path.dropFirst("/api/models/".count))
            guard let model = models[id] else {
                return .init(status: 404)
            }
            if replaced || (query["rev"] != nil && query["rev"] != model.entry["rev"] as? String) {
                return .init(status: 412)
            }
            if failSlices > 0 {
                failSlices -= 1
                return .init(status: 500)
            }
            let offset = Int(query["offset"] ?? "0")!
            let length = Int(query["length"] ?? "0")!
            let end = min(offset + length, model.bytes.count)
            return .init(status: 200, headers: ["Content-Type": "application/octet-stream"], body: model.bytes.subdata(in: offset..<end))
        }
        return .init(status: 404)
    }
}
