import Foundation

/// The converted models kept on the device, fetched from the server (Downloader.swift):
///
///     models/<id>/meta.json     what the model is, which revision is kept, what is on its way
///     models/<id>/data          the kept revision's bytes, as the server has them
///     models/<id>/data.part     a fetch on its way (another revision, or the first)
///     models/server-list.json   the server's list as last read, for when it cannot be reached
///
/// A kept revision stays usable while a newer one is fetched: the newer replaces it only once
/// it is complete. Safe to call from any thread.
public final class ModelStore {
    /// What the device holds of one model.
    public struct Copy: Codable {
        public var id: String
        public var project: String
        public var name: String
        public var ifcSize: Double?
        public var ifcModified: Double?
        public var format: String?
        public var uploaded: Double?
        /// The revision in `data`, or nil when nothing complete is kept.
        public var stored: String?
        public var storedBytes: Int
        /// The revision being fetched into `data.part`, or nil.
        public var fetching: String?
        /// That revision's size, and how much of it has arrived.
        public var bytes: Int
        public var received: Int
        /// Why the last fetch stopped, or nil.
        public var error: String?

        /// What the page is told (api/models' `device`, app/models' rows).
        public var device: [String: Any] {
            return [
                "stored": stored ?? NSNull(),
                "storedBytes": storedBytes,
                "fetching": fetching ?? NSNull(),
                "received": received,
                "bytes": bytes,
                "error": error ?? NSNull(),
            ]
        }

        /// As a server list entry, for when the list comes from the device.
        public func entry(onlyOnDevice: Bool) -> [String: Any] {
            var out: [String: Any] = [
                "id": id,
                "project": project,
                "name": name,
                "bytes": stored != nil ? storedBytes : bytes,
                "rev": stored ?? fetching ?? "",
                "device": device,
            ]
            out["ifcSize"] = ifcSize ?? NSNull()
            out["ifcModified"] = ifcModified ?? NSNull()
            out["format"] = format ?? NSNull()
            out["uploaded"] = uploaded ?? NSNull()
            if onlyOnDevice {
                out["onlyOnDevice"] = true
            }
            return out
        }
    }

    public let folder: URL
    private let lock = NSLock()
    private var copies: [String: Copy] = [:]

    public init(folder: URL) {
        self.folder = folder
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] where ModelStore.isID(name) {
            guard let meta = try? Data(contentsOf: folder.appendingPathComponent(name).appendingPathComponent("meta.json")),
                  var copy = try? JSONDecoder().decode(Copy.self, from: meta) else {
                continue
            }
            // A fetch that was on its way when the app stopped is not running now; it goes on
            // from where its part file ends when it is asked for again.
            if copy.fetching != nil {
                copy.error = copy.error ?? "stopped"
                copy.received = min(copy.received, ModelStore.size(of: part(copy.id)))
            }
            if copy.stored != nil && ModelStore.size(of: data(copy.id)) != copy.storedBytes {
                copy.stored = nil
                copy.storedBytes = 0
            }
            copies[copy.id] = copy
        }
    }

    /// An id as the server makes them: 32 hex digits. Nothing else becomes a folder.
    public static func isID(_ text: String) -> Bool {
        return text.count == 32 && text.allSatisfy { $0.isHexDigit && !$0.isUppercase }
    }

    func dir(_ id: String) -> URL { folder.appendingPathComponent(id, isDirectory: true) }
    func data(_ id: String) -> URL { dir(id).appendingPathComponent("data") }
    func part(_ id: String) -> URL { dir(id).appendingPathComponent("data.part") }

    /// A file's size, read with a file handle (no file attribute APIs: App Store Connect
    /// asks a declared reason for those).
    static func size(of file: URL) -> Int {
        guard let handle = try? FileHandle(forReadingFrom: file) else {
            return 0
        }
        defer { try? handle.close() }
        return Int((try? handle.seekToEnd()) ?? 0)
    }

    public func list() -> [Copy] {
        lock.lock()
        defer { lock.unlock() }
        return copies.values.sorted { ($0.project, $0.name) < ($1.project, $1.name) }
    }

    public func get(_ id: String) -> Copy? {
        lock.lock()
        defer { lock.unlock() }
        return copies[id]
    }

    /// The bytes the device holds: every kept revision and every part on its way.
    public func bytesUsed() -> Int {
        return list().reduce(0) { $0 + $1.storedBytes + ($1.fetching != nil ? $1.received : 0) }
    }

    /// Changes a copy and writes its meta.json. Returns the copy as it is now.
    @discardableResult
    public func update(_ id: String, _ change: (inout Copy) -> Void) -> Copy? {
        lock.lock()
        defer { lock.unlock() }
        guard var copy = copies[id] else {
            return nil
        }
        change(&copy)
        copies[id] = copy
        save(copy)
        return copy
    }

    private func save(_ copy: Copy) {
        // Under `lock`.
        try? FileManager.default.createDirectory(at: dir(copy.id), withIntermediateDirectories: true)
        if let encoded = try? JSONEncoder().encode(copy) {
            try? encoded.write(to: dir(copy.id).appendingPathComponent("meta.json"), options: .atomic)
        }
    }

    /// Readies a fetch of the server's `entry` (a list entry: id, project, name, rev, bytes,
    /// ...). A part of the same revision already there is kept to go on from; anything else
    /// is started over. Nil for an entry that is no model.
    public func prepareFetch(_ entry: [String: Any]) -> Copy? {
        guard let id = entry["id"] as? String, ModelStore.isID(id), let rev = entry["rev"] as? String, !rev.isEmpty,
              let bytes = (entry["bytes"] as? NSNumber)?.intValue, bytes > 0 else {
            return nil
        }
        lock.lock()
        defer { lock.unlock() }
        var copy = copies[id] ?? Copy(id: id, project: "", name: "", stored: nil, storedBytes: 0, fetching: nil, bytes: 0, received: 0)
        copy.project = entry["project"] as? String ?? copy.project
        copy.name = entry["name"] as? String ?? copy.name
        copy.ifcSize = (entry["ifcSize"] as? NSNumber)?.doubleValue ?? copy.ifcSize
        copy.ifcModified = (entry["ifcModified"] as? NSNumber)?.doubleValue ?? copy.ifcModified
        copy.format = entry["format"] as? String ?? copy.format
        copy.uploaded = (entry["uploaded"] as? NSNumber)?.doubleValue ?? copy.uploaded
        if copy.fetching != rev || copy.bytes != bytes {
            try? FileManager.default.createDirectory(at: dir(id), withIntermediateDirectories: true)
            try? Data().write(to: part(id))
            copy.received = 0
        } else {
            copy.received = min(copy.received, ModelStore.size(of: part(id)))
        }
        copy.fetching = rev
        copy.bytes = bytes
        copy.error = nil
        copies[id] = copy
        save(copy)
        return copy
    }

    /// Writes `chunk` at `offset` of the part file (cutting anything after it first).
    public func appendPart(_ id: String, _ chunk: Data, at offset: Int) throws {
        let file = part(id)
        if !FileManager.default.fileExists(atPath: file.path) {
            try Data().write(to: file)
        }
        let handle = try FileHandle(forWritingTo: file)
        defer { try? handle.close() }
        try handle.truncate(atOffset: UInt64(offset))
        try handle.seek(toOffset: UInt64(offset))
        try handle.write(contentsOf: chunk)
        update(id) { $0.received = offset + chunk.count }
    }

    /// The fetch is complete: its part becomes the kept revision. Throws when it is not
    /// whole, or not a model the viewer made (it ends with "MVANNOT1", annotations.js).
    public func finishFetch(_ id: String) throws {
        guard let copy = get(id), let rev = copy.fetching else {
            return
        }
        let file = part(id)
        guard ModelStore.size(of: file) == copy.bytes else {
            throw ModelStoreError.incomplete(ModelStore.size(of: file), copy.bytes)
        }
        let handle = try FileHandle(forReadingFrom: file)
        try handle.seek(toOffset: UInt64(max(0, copy.bytes - 8)))
        let end = try handle.read(upToCount: 8) ?? Data()
        try? handle.close()
        guard end == Data("MVANNOT1".utf8) else {
            throw ModelStoreError.notAModel
        }
        try? FileManager.default.removeItem(at: data(id))
        try FileManager.default.moveItem(at: file, to: data(id))
        update(id) {
            $0.stored = rev
            $0.storedBytes = $0.bytes
            $0.fetching = nil
            $0.received = $0.bytes
            $0.error = nil
        }
    }

    /// A fetch that stopped: why, and the part kept to go on from.
    public func failFetch(_ id: String, _ reason: String) {
        update(id) { $0.error = reason }
    }

    /// A fetch given up: the part goes, a kept revision stays.
    public func dropFetch(_ id: String) {
        try? FileManager.default.removeItem(at: part(id))
        update(id) {
            $0.fetching = nil
            $0.received = 0
            $0.bytes = $0.storedBytes
            $0.error = nil
        }
        removeIfEmpty(id)
    }

    private func removeIfEmpty(_ id: String) {
        lock.lock()
        let empty = copies[id].map { $0.stored == nil && $0.fetching == nil } ?? false
        if empty {
            copies[id] = nil
        }
        lock.unlock()
        if empty {
            try? FileManager.default.removeItem(at: dir(id))
        }
    }

    /// Removes everything the device holds of `id`.
    public func remove(_ id: String) {
        lock.lock()
        copies[id] = nil
        lock.unlock()
        try? FileManager.default.removeItem(at: dir(id))
    }

    public func removeAll() {
        for copy in list() {
            remove(copy.id)
        }
    }

    /// `length` bytes at `offset` of the kept revision, when the device keeps `rev` (or any,
    /// with no rev asked); nil otherwise.
    public func slice(_ id: String, rev: String?, offset: Int, length: Int) -> Data? {
        guard let copy = get(id), let stored = copy.stored, rev == nil || rev == stored,
              offset >= 0, length > 0, offset <= copy.storedBytes,
              let handle = try? FileHandle(forReadingFrom: data(id)) else {
            return nil
        }
        defer { try? handle.close() }
        let want = min(length, copy.storedBytes - offset)
        var out = Data()
        do {
            try handle.seek(toOffset: UInt64(offset))
            while out.count < want {
                guard let chunk = try handle.read(upToCount: want - out.count), !chunk.isEmpty else {
                    break
                }
                out.append(chunk)
            }
        } catch {
            return nil
        }
        return out.count == want ? out : nil
    }

    /// The server's list as last read, kept for when it cannot be reached.
    public func keepServerList(_ entries: [[String: Any]]) {
        if let data = try? JSONSerialization.data(withJSONObject: entries) {
            try? data.write(to: folder.appendingPathComponent("server-list.json"), options: .atomic)
        }
    }

    public func serverList() -> [[String: Any]] {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent("server-list.json")),
              let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            return []
        }
        return list
    }
}

public enum ModelStoreError: Error, CustomStringConvertible {
    case incomplete(Int, Int)
    case notAModel

    public var description: String {
        switch self {
        case .incomplete(let have, let want): return "\(have) of \(want) bytes arrived"
        case .notAModel: return "what arrived is not a converted model"
        }
    }
}
