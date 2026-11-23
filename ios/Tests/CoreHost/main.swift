import Foundation
import Core
import TestHTTP

// The app's core behind a plain HTTP port, so a browser can use the site through it exactly
// as the app's web view does through mv://localhost/ (web/test/e2e runs the pages so):
//
//   core-host <port> <server address> <folder>
//
// Every request is handed to the same Router the app uses, as if it came from the web view.

let arguments = CommandLine.arguments
guard arguments.count == 4, let port = UInt16(arguments[1]) else {
    FileHandle.standardError.write(Data("core-host <port> <server address> <folder>\n".utf8))
    exit(2)
}
let core = AppCore(folder: URL(fileURLWithPath: arguments[3], isDirectory: true),
                   info: ["version": "host", "build": "0", "system": "Linux", "device": "core-host"],
                   defaultServer: arguments[2])
let server = try TestServer(host: "0.0.0.0", port: port) { request, answer in
    let url = URL(string: "mv://localhost" + request.target) ?? URL(string: "mv://localhost/")!
    let mapped = HTTPRequest(method: request.method, url: url, headers: request.headers,
                             body: request.body.isEmpty ? nil : request.body)
    core.router.handle(mapped) { response in
        answer(TestServer.HTTPAnswer(status: response.status, headers: response.headers, body: response.body))
    }
}
print("core-host on :\(server.port), server \(core.settings.server), folder \(arguments[3])")
// Into a pipe stdout is buffered: the line above is what a test waits for.
fflush(stdout)
dispatchMain()
