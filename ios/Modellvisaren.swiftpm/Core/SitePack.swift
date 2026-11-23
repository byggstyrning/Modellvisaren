import Foundation

/// One version of the web version's site in one file, as web/build.mjs writes it:
///
///     "MVSITE1\n"                      8 bytes
///     the index's length               UInt64, little-endian
///     the index                        JSON: { version, files: { path: [offset, length] } }
///     the files' bytes                 offsets counted from the end of the index
///
/// Read file by file, as the page asks for them: the pack is never held in memory whole.
public struct SitePack {
    public let file: URL
    public let version: String
    let dataStart: UInt64
    let files: [String: (offset: UInt64, length: Int)]
    let size: UInt64

    public enum Failure: Error, CustomStringConvertible {
        case notAPack(String)

        public var description: String {
            switch self {
            case .notAPack(let why): return "not a site pack: \(why)"
            }
        }
    }

    /// Opens the pack at `file`, checking that every file it lists lies inside it.
    public init(file: URL) throws {
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        let size = try handle.seekToEnd()
        try handle.seek(toOffset: 0)
        let head = try handle.read(upToCount: 16) ?? Data()
        guard head.count == 16, head.prefix(8) == Data("MVSITE1\n".utf8) else {
            throw Failure.notAPack("no MVSITE1 header")
        }
        let indexLength = head.suffix(8).enumerated().reduce(UInt64(0)) { $0 | (UInt64($1.element) << (8 * UInt64($1.offset))) }
        guard indexLength > 0, indexLength < 16 * 1024 * 1024, 16 + indexLength <= size else {
            throw Failure.notAPack("an index of \(indexLength) bytes in \(size)")
        }
        guard let indexData = try handle.read(upToCount: Int(indexLength)), indexData.count == Int(indexLength),
              let index = try JSONSerialization.jsonObject(with: indexData) as? [String: Any],
              let version = index["version"] as? String, !version.isEmpty,
              let listed = index["files"] as? [String: Any] else {
            throw Failure.notAPack("an unreadable index")
        }
        let start = 16 + indexLength
        var files: [String: (offset: UInt64, length: Int)] = [:]
        for (path, place) in listed {
            guard let pair = place as? [Any], pair.count == 2,
                  let offset = (pair[0] as? NSNumber)?.uint64Value, let length = (pair[1] as? NSNumber)?.intValue,
                  length >= 0, start + offset + UInt64(length) <= size else {
                throw Failure.notAPack("\(path) lies outside the pack")
            }
            files[path] = (offset, length)
        }
        guard files["index.html"] != nil else {
            throw Failure.notAPack("no index.html")
        }
        self.file = file
        self.version = version
        self.dataStart = start
        self.files = files
        self.size = size
    }

    public func has(_ path: String) -> Bool {
        return files[path] != nil
    }

    /// The bytes of `path` in the site, or nil when the pack has no such file.
    public func read(_ path: String) throws -> Data? {
        guard let place = files[path] else {
            return nil
        }
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        try handle.seek(toOffset: dataStart + place.offset)
        var data = Data()
        while data.count < place.length {
            guard let chunk = try handle.read(upToCount: place.length - data.count), !chunk.isEmpty else {
                break
            }
            data.append(chunk)
        }
        return data.count == place.length ? data : nil
    }
}

/// The content type of a site file, by its extension (as the server's static.mjs has them).
public enum Mime {
    static let types: [String: String] = [
        "html": "text/html; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "mjs": "text/javascript; charset=utf-8",
        "json": "application/json; charset=utf-8",
        "webmanifest": "application/manifest+json; charset=utf-8",
        "wasm": "application/wasm",
        "png": "image/png",
        "svg": "image/svg+xml",
        "txt": "text/plain; charset=utf-8",
    ]

    public static func of(_ path: String) -> String {
        let name = path.split(separator: "/").last.map(String.init) ?? path
        guard let dot = name.lastIndex(of: ".") else {
            return "application/octet-stream"
        }
        return types[String(name[name.index(after: dot)...]).lowercased()] ?? "application/octet-stream"
    }
}
