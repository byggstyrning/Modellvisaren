import Foundation

/// What the app is made of, apart from its web view: where it keeps its files, its log, its
/// settings, the way to the server, the site and the models kept on the device, and the
/// router answering the page. Plain Foundation, so it is built and tested on Linux as well
/// (ios/Package.swift).
///
///     <folder>/settings.json, log.txt
///     <folder>/site/      the web version's site (SiteStore.swift)
///     <folder>/models/    the models fetched from the server (ModelStore.swift)
public final class AppCore {
    public let folder: URL
    public let log: Log
    public let settings: SettingsStore
    public let router: Router

    /// `folder`: the app's own (Application Support/Modellvisaren); `info`: what app/status
    /// tells about the build; `upstream`: the server, or a stand-in.
    public init(folder: URL, info: [String: Any], defaultServer: String, upstream: Upstream? = nil) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        AppCore.keepOutOfBackup(folder)
        self.folder = folder
        log = Log(file: folder.appendingPathComponent("log.txt"))
        let settings = SettingsStore(file: folder.appendingPathComponent("settings.json"), defaultServer: defaultServer)
        self.settings = settings
        let way = upstream ?? SessionUpstream(base: { settings.serverURL })
        let site = SiteStore(folder: folder.appendingPathComponent("site", isDirectory: true), upstream: way, log: log)
        let store = ModelStore(folder: folder.appendingPathComponent("models", isDirectory: true))
        router = Router(log: log, settings: settings, upstream: way, site: site, store: store, info: info)
        log.write("start: \(info.map { "\($0.key)=\($0.value)" }.sorted().joined(separator: " ")) server=\(settings.server) site=\(site.activeVersion ?? "none")")
        // A newer site, if the server has one, for the next time the page loads.
        if site.activeVersion != nil {
            site.refresh()
        }
    }

    /// The models kept here can be fetched again from the server: they need not fill the
    /// phone's backup.
    static func keepOutOfBackup(_ folder: URL) {
        #if os(iOS)
        var url = folder
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
        #endif
    }

    /// The app's folder on this device: Application Support/Modellvisaren.
    public static func defaultFolder() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("Modellvisaren", isDirectory: true)
    }
}
