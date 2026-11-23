import Foundation

/// The app's few settings, kept as JSON in its own folder. (Not UserDefaults: that is one of
/// the APIs App Store Connect wants a declared reason for, and this needs none.)
public final class SettingsStore {
    public struct Values: Codable, Equatable {
        /// The server's address, "https://name:port/", or "" until one is given.
        public var server: String
    }

    private let file: URL
    private let queue = DispatchQueue(label: "modellvisaren.settings")
    private var values: Values

    public init(file: URL, defaultServer: String) {
        self.file = file
        if let data = try? Data(contentsOf: file), let kept = try? JSONDecoder().decode(Values.self, from: data) {
            values = kept
        } else {
            values = Values(server: SettingsStore.normalise(defaultServer) ?? "")
        }
    }

    public var server: String {
        return queue.sync { values.server }
    }

    /// The server as a URL, or nil when none is set.
    public var serverURL: URL? {
        let text = server
        return text.isEmpty ? nil : URL(string: text)
    }

    /// Sets the server's address; false when it is not one.
    @discardableResult
    public func setServer(_ text: String) -> Bool {
        guard let address = SettingsStore.normalise(text) else {
            return false
        }
        queue.sync {
            values.server = address
            if let data = try? JSONEncoder().encode(values) {
                try? data.write(to: file, options: .atomic)
            }
        }
        return true
    }

    /// "pve.example.ts.net:8444" -> "https://pve.example.ts.net:8444/"; nil for what is no
    /// address. Plain http is taken as written (a test server), https is assumed otherwise.
    public static func normalise(_ text: String) -> String? {
        var address = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if address.isEmpty {
            return nil
        }
        if address.contains("://") {
            let scheme = address.lowercased()
            if !scheme.hasPrefix("http://") && !scheme.hasPrefix("https://") {
                return nil
            }
        } else {
            address = "https://" + address
        }
        guard let parts = URLComponents(string: address), let scheme = parts.scheme?.lowercased(),
              scheme == "http" || scheme == "https", let host = parts.host, !host.isEmpty,
              parts.query == nil, parts.fragment == nil else {
            return nil
        }
        var clean = URLComponents()
        clean.scheme = scheme
        clean.host = host
        clean.port = parts.port
        var path = parts.path
        if !path.hasSuffix("/") {
            path += "/"
        }
        clean.path = path
        return clean.string
    }
}
