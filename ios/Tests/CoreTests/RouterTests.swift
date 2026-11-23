import XCTest
import Foundation
@testable import Core
import TestHTTP

/// The router as the app's web view meets it, against a stand-in for the server.
final class RouterTests: XCTestCase {
    var folder: URL!

    override func setUp() {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("mv-core-\(UUID().uuidString)")
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
    }

    func ask(_ core: AppCore, _ method: String, _ path: String, body: Data? = nil) -> HTTPResponse {
        let done = expectation(description: path)
        var answer: HTTPResponse?
        core.router.handle(HTTPRequest(method: method, url: URL(string: "mv://localhost/\(path)")!, body: body)) {
            answer = $0
            done.fulfill()
        }
        wait(for: [done], timeout: 20)
        return answer!
    }

    func testRequestKeepsTheEncodedTargetAndDecodesThePath() {
        let request = HTTPRequest(method: "get", url: URL(string: "mv://localhost/a/1.0-x/src/m%C3%A5l.js?x=a%20b&y=2")!)
        XCTAssertEqual(request.method, "GET")
        XCTAssertEqual(request.path, "a/1.0-x/src/mål.js")
        XCTAssertEqual(request.target, "a/1.0-x/src/m%C3%A5l.js?x=a%20b&y=2")
        XCTAssertEqual(request.query["x"], "a b")
        XCTAssertEqual(HTTPRequest(method: "GET", url: URL(string: "mv://localhost/")!).path, "")
    }

    func testServerAddressesAreNormalised() {
        XCTAssertEqual(SettingsStore.normalise("pve.example.ts.net:8444"), "https://pve.example.ts.net:8444/")
        XCTAssertEqual(SettingsStore.normalise(" https://pve.example.ts.net:8444 "), "https://pve.example.ts.net:8444/")
        XCTAssertEqual(SettingsStore.normalise("http://10.10.10.10:8080/"), "http://10.10.10.10:8080/")
        XCTAssertNil(SettingsStore.normalise(""))
        XCTAssertNil(SettingsStore.normalise("ftp://x"))
        XCTAssertNil(SettingsStore.normalise("https://x/?a=1"))
    }

    func testThePageIsPassedThroughToTheServer() throws {
        let server = try TestServer { request, answer in
            switch request.target {
            case "/":
                answer(.init(status: 200, headers: ["Content-Type": "text/html; charset=utf-8"], body: Data("<title>site</title>".utf8)))
            case "/api/models?x=1":
                answer(.init(status: 200, headers: ["Content-Type": "application/json; charset=utf-8", "X-MV-Rev": "abc", "Set-Cookie": "no"],
                             body: Data("{\"models\":[]}".utf8)))
            case "/api/diag":
                answer(.init(status: 201, headers: ["Content-Type": "application/json"], body: Data("{\"id\":\"\(request.method) \(request.body.count)\"}".utf8)))
            default:
                answer(.init(status: 404))
            }
        }
        defer { server.stop() }
        let core = AppCore(folder: folder, info: ["version": "t"], defaultServer: server.base.absoluteString)
        let root = ask(core, "GET", "")
        XCTAssertEqual(String(data: root.body, encoding: .utf8), "<title>site</title>", "the root is the server's own")
        let list = ask(core, "GET", "api/models?x=1")
        XCTAssertEqual(list.status, 200)
        XCTAssertEqual(String(data: list.body, encoding: .utf8), "{\"models\":[]}")
        XCTAssertEqual(list.headers["X-MV-Rev"] ?? list.headers["x-mv-rev"], "abc")
        XCTAssertNil(list.headers["Set-Cookie"] ?? list.headers["set-cookie"], "only the headers the page needs")
        let posted = ask(core, "POST", "api/diag", body: Data(repeating: 7, count: 1000))
        XCTAssertEqual(posted.status, 201)
        XCTAssertEqual((posted.jsonObject() as? [String: Any])?["id"] as? String, "POST 1000")
        XCTAssertEqual(ask(core, "GET", "nothing.js").status, 404)
    }

    func testWithoutTheServerThePageGetsTheStartPageAndTheApiSaysOffline() {
        // Nothing listens on port 9 of this machine.
        let core = AppCore(folder: folder, info: [:], defaultServer: "http://127.0.0.1:9/")
        let page = ask(core, "GET", "")
        XCTAssertEqual(page.status, 200)
        XCTAssertEqual(page.headers["Content-Type"], "text/html; charset=utf-8")
        let html = String(data: page.body, encoding: .utf8) ?? ""
        XCTAssertTrue(html.contains("http://127.0.0.1:9/"), "the start page names the address it tried")
        let api = ask(core, "GET", "api/models")
        XCTAssertEqual(api.status, 503)
        XCTAssertEqual(api.headers["X-MV-Offline"], "1")
        let status = ask(core, "GET", "app/status").jsonObject() as? [String: Any]
        XCTAssertNotNil((status?["server"] as? [String: Any])?["lastError"] as? String)
        XCTAssertTrue(core.log.text().contains("server: GET api/models"))
    }

    func testNoAddressYetAsksForOne() {
        let core = AppCore(folder: folder, info: [:], defaultServer: "")
        let page = String(data: ask(core, "GET", "").body, encoding: .utf8) ?? ""
        XCTAssertTrue(page.contains("name=\"server\""))
        XCTAssertEqual(ask(core, "GET", "api/models").status, 503)
    }

    func testTheAddressIsSetFromTheStartPageAndKept() {
        let core = AppCore(folder: folder, info: [:], defaultServer: "")
        let saved = ask(core, "GET", "app/settings?server=pve.example.ts.net%3A8444")
        XCTAssertEqual(saved.status, 200)
        XCTAssertTrue(String(data: saved.body, encoding: .utf8)!.contains("refresh"))
        XCTAssertEqual(core.settings.server, "https://pve.example.ts.net:8444/")
        let again = AppCore(folder: folder, info: [:], defaultServer: "https://other.example.ts.net/")
        XCTAssertEqual(again.settings.server, "https://pve.example.ts.net:8444/", "a kept address wins over the default")
        XCTAssertEqual(ask(core, "GET", "app/settings?server=ftp%3A%2F%2Fx").status, 400)
        XCTAssertEqual((ask(core, "GET", "app/settings").jsonObject() as? [String: Any])?["server"] as? String, "https://pve.example.ts.net:8444/")
    }

    func testStatusLogAndAlive() {
        let core = AppCore(folder: folder, info: ["version": "9.9", "build": "42"], defaultServer: "https://x.example.ts.net/")
        let status = ask(core, "GET", "app/status").jsonObject() as? [String: Any]
        XCTAssertEqual((status?["app"] as? [String: Any])?["build"] as? String, "42")
        XCTAssertEqual((status?["server"] as? [String: Any])?["address"] as? String, "https://x.example.ts.net/")
        XCTAssertEqual(ask(core, "POST", "app/log", body: Data("TypeError: x is undefined".utf8)).status, 204)
        let log = String(data: ask(core, "GET", "app/log").body, encoding: .utf8) ?? ""
        XCTAssertTrue(log.contains("page: TypeError: x is undefined"))
        var alive = false
        core.router.onAlive = { alive = true }
        XCTAssertEqual(ask(core, "POST", "app/alive").status, 204)
        XCTAssertTrue(alive)
        XCTAssertEqual(ask(core, "GET", "app/nothing").status, 404)
    }

    func testTheLogIsKeptBetweenLaunches() {
        let first = AppCore(folder: folder, info: [:], defaultServer: "")
        first.log.write("one line to keep")
        _ = first.log.text()  // waits for the write
        let second = AppCore(folder: folder, info: [:], defaultServer: "")
        XCTAssertTrue(second.log.text().contains("one line to keep"))
    }
}
