import Foundation

/// The app's log: the last lines in memory and on file, for the self-test and the start page
/// to show and send (there is no debugger on the phone). Safe to call from any thread.
public final class Log {
    private let queue = DispatchQueue(label: "modellvisaren.log")
    private var lines: [String] = []
    private let keep = 600
    private let file: URL?
    private let fileLimit = 512 * 1024
    private let stamp: ISO8601DateFormatter = {
        let format = ISO8601DateFormatter()
        format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return format
    }()

    /// `file`: where the log is kept between launches, or nil for memory only.
    public init(file: URL?) {
        self.file = file
        if let file = file, let old = try? String(contentsOf: file, encoding: .utf8) {
            lines = Array(old.split(separator: "\n", omittingEmptySubsequences: true).suffix(200).map(String.init))
        }
    }

    public func write(_ message: String) {
        let line = "\(stamp.string(from: Date())) \(message.replacingOccurrences(of: "\n", with: " ⏎ "))"
        queue.async {
            self.lines.append(line)
            if self.lines.count > self.keep {
                self.lines.removeFirst(self.lines.count - self.keep)
            }
            self.append(line)
        }
    }

    /// Everything in memory, oldest first.
    public func text() -> String {
        return queue.sync { lines.joined(separator: "\n") + (lines.isEmpty ? "" : "\n") }
    }

    private func append(_ line: String) {
        guard let file = file else {
            return
        }
        let data = Data((line + "\n").utf8)
        do {
            if !FileManager.default.fileExists(atPath: file.path) {
                try data.write(to: file)
                return
            }
            let handle = try FileHandle(forWritingTo: file)
            defer { try? handle.close() }
            let size = try handle.seekToEnd()
            if size > UInt64(fileLimit) {
                // Start the file again with the newest lines: the log never grows past the limit.
                try? handle.close()
                let recent = lines.suffix(200).joined(separator: "\n") + "\n"
                try Data(recent.utf8).write(to: file, options: .atomic)
                return
            }
            try handle.write(contentsOf: data)
        } catch {
            // A log that cannot be written is still kept in memory.
        }
    }
}
