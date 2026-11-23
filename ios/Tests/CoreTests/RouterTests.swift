import XCTest
import Foundation
@testable import Core
import TestHTTP

/// The app's core as the web view meets it, against a stand-in for the server.
final class RouterTests: XCTestCase {
    var folder: URL!
    var server: FakeServer!

    override func setUpWithError() throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("mv-core-\(UUID().uuidString)")
        server = try FakeServer()
        server.siteFiles = [
            "index.html": Data("<title>site 1</title>".utf8),
            "a/1.0.0-a/src/main.js": Data("console.log(1)".utf8),
            "a/1.0.0-a/lib/assets/web-ifc.wasm": Data([0, 97, 115, 109]),
        ]
    }

    override func tearDown() {
        server.stop()
        try? FileManager.default.removeItem(at: folder)
    }

    func core(server address: String? = nil) -> AppCore {
        let core = AppCore(folder: folder, info: ["version": "t", "build": "42"], defaultServer: address ?? server.base)
        core.router.downloads.backoff = { _ in 0.01 }
        return core
    }

    func ask(_ core: AppCore, _ method: String, _ path: String, body: Data? = nil, headers: [String: String] = [:]) -> HTTPResponse {
        let done = expectation(description: path)
        var answer: HTTPResponse?
        core.router.handle(HTTPRequest(method: method, url: URL(string: "mv://localhost/\(path)")!, headers: headers, body: body)) {
            answer = $0
            done.fulfill()
        }
        wait(for: [done], timeout: 30)
        return answer!
    }

    func text(_ response: HTTPResponse) -> String {
        return String(data: response.body, encoding: .utf8) ?? ""
    }

    func until(_ what: String, timeout: TimeInterval = 20, _ condition: () -> Bool) {
        let end = Date().addingTimeInterval(timeout)
        while !condition() {
            if Date() > end {
                XCTFail("waited \(timeout) s for \(what)")
                return
            }
            Thread.sleep(forTimeInterval: 0.02)
        }
    }

    // MARK: requests and settings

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

    func testTheAddressIsSetFromTheStartPageOrThePageAndKept() {
        let app = core(server: "")
        XCTAssertTrue(text(ask(app, "GET", "")).contains("name=\"server\""), "no address yet: the start page asks for one")
        let saved = ask(app, "GET", "app/settings?server=pve.example.ts.net%3A8444")
        XCTAssertTrue(text(saved).contains("refresh"), "from the form: back to the site")
        XCTAssertEqual(app.settings.server, "https://pve.example.ts.net:8444/")
        let fromPage = ask(app, "GET", "app/settings?server=other.example.ts.net", headers: ["Accept": "application/json"])
        XCTAssertEqual((fromPage.jsonObject() as? [String: Any])?["server"] as? String, "https://other.example.ts.net/")
        let again = AppCore(folder: folder, info: [:], defaultServer: "https://third.example.ts.net/")
        XCTAssertEqual(again.settings.server, "https://other.example.ts.net/", "a kept address wins over the default")
        XCTAssertEqual(ask(app, "GET", "app/settings?server=ftp%3A%2F%2Fx", headers: ["Accept": "application/json"]).status, 400)
    }

    func testStatusLogAndAlive() {
        let app = core()
        let status = ask(app, "GET", "app/status").jsonObject() as? [String: Any]
        XCTAssertEqual((status?["app"] as? [String: Any])?["build"] as? String, "42")
        XCTAssertEqual((status?["server"] as? [String: Any])?["address"] as? String, server.base)
        XCTAssertEqual(ask(app, "POST", "app/log", body: Data("TypeError: x is undefined".utf8)).status, 204)
        XCTAssertTrue(text(ask(app, "GET", "app/log")).contains("page: TypeError: x is undefined"))
        var alive = false
        app.router.onAlive = { alive = true }
        XCTAssertEqual(ask(app, "POST", "app/alive").status, 204)
        XCTAssertTrue(alive)
        XCTAssertEqual(ask(app, "GET", "app/nothing").status, 404)
        let second = AppCore(folder: folder, info: [:], defaultServer: "")
        XCTAssertTrue(second.log.text().contains("page: TypeError"), "the log is kept between launches")
    }

    // MARK: the site

    func testTheFirstStartFetchesTheSiteAndThenNeedsNoServer() {
        let app = core()
        var served = false
        app.router.onPageServed = { served = true }
        let index = ask(app, "GET", "")
        XCTAssertEqual(text(index), "<title>site 1</title>")
        XCTAssertEqual(index.headers["Content-Type"], "text/html; charset=utf-8")
        XCTAssertEqual(index.headers["Cache-Control"], "no-cache")
        XCTAssertTrue(served)
        let module = ask(app, "GET", "a/1.0.0-a/src/main.js")
        XCTAssertEqual(module.headers["Content-Type"], "text/javascript; charset=utf-8")
        XCTAssertEqual(module.headers["Cache-Control"], "public, max-age=31536000, immutable")
        XCTAssertEqual(ask(app, "GET", "a/1.0.0-a/lib/assets/web-ifc.wasm").headers["Content-Type"], "application/wasm")
        XCTAssertEqual(ask(app, "GET", "a/1.0.0-a/nothing.js").status, 404)
        server.online = false
        let restarted = core()
        XCTAssertEqual(text(ask(restarted, "GET", "")), "<title>site 1</title>", "no server: the kept site")
    }

    func testANewerSiteIsTakenWholeAndThePreviousKeptForAPageStillOpen() {
        let app = core()
        _ = ask(app, "GET", "")
        server.siteVersion = "1.0.1-b"
        server.siteFiles = ["index.html": Data("<title>site 2</title>".utf8), "a/1.0.1-b/src/main.js": Data("console.log(2)".utf8)]
        let done = expectation(description: "refresh")
        app.router.site.refresh { _ in done.fulfill() }
        wait(for: [done], timeout: 20)
        XCTAssertEqual(app.router.site.activeVersion, "1.0.1-b")
        XCTAssertEqual(text(ask(app, "GET", "")), "<title>site 2</title>")
        XCTAssertEqual(text(ask(app, "GET", "a/1.0.0-a/src/main.js")), "console.log(1)", "the page still open loads its own version")
        let folderItems = (try? FileManager.default.contentsOfDirectory(atPath: folder.appendingPathComponent("site").path)) ?? []
        XCTAssertEqual(folderItems.filter { $0.hasSuffix(".pack") }.count, 2)
    }

    func testABrokenPackIsRefusedAndTheKeptSiteStays() {
        let app = core()
        _ = ask(app, "GET", "")
        server.siteVersion = "1.0.2-c"
        server.siteFiles = ["index.html": Data("<title>site 3</title>".utf8)]
        var broken = FakeServer.pack(version: "1.0.2-c", files: server.siteFiles)
        broken.replaceSubrange(0..<4, with: Data("XXXX".utf8))
        server.packOverride = broken
        let done = expectation(description: "refresh")
        app.router.site.refresh { _ in done.fulfill() }
        wait(for: [done], timeout: 20)
        XCTAssertEqual(app.router.site.activeVersion, "1.0.0-a")
        XCTAssertNotNil(app.router.site.status()["lastError"] as? String)
        XCTAssertEqual(text(ask(app, "GET", "")), "<title>site 1</title>")
    }

    func testNoServerAndNoSiteGivesTheStartPage() {
        let app = core(server: "http://127.0.0.1:9/")
        let page = text(ask(app, "GET", ""))
        XCTAssertTrue(page.contains("http://127.0.0.1:9/"), "the start page names the address it tried")
        XCTAssertTrue(page.contains("name=\"server\""))
    }

    // MARK: models

    func testTheListShowsWhatTheDeviceKeepsAndFallsBackToIt() {
        let app = core()
        let id = String(repeating: "a", count: 32)
        server.addModel(id: id, rev: "rev0000000000001", project: "P", name: "A.ifc", bytes: FakeServer.bundle(1000))
        let list = ask(app, "GET", "api/models")
        XCTAssertEqual(list.headers["X-MV-Source"], "server")
        let first = ((list.jsonObject() as? [String: Any])?["models"] as? [[String: Any]])?.first
        XCTAssertEqual(first?["name"] as? String, "A.ifc")
        XCTAssertNil(first?["device"], "nothing kept yet")
        XCTAssertEqual(ask(app, "POST", "app/models/\(id)/download").status, 202)
        until("the model on the device") { app.router.store.get(id)?.stored == "rev0000000000001" }
        server.online = false
        let offline = ask(app, "GET", "api/models")
        XCTAssertEqual(offline.headers["X-MV-Source"], "device")
        let kept = ((offline.jsonObject() as? [String: Any])?["models"] as? [[String: Any]]) ?? []
        XCTAssertEqual(kept.map { $0["name"] as? String }, ["A.ifc"])
        XCTAssertEqual((kept.first?["device"] as? [String: Any])?["stored"] as? String, "rev0000000000001")
        server.online = true
        server.models = [:]
        let gone = (ask(app, "GET", "api/models").jsonObject() as? [String: Any])?["models"] as? [[String: Any]]
        XCTAssertEqual(gone?.first?["onlyOnDevice"] as? Bool, true, "kept here, gone from the server")
    }

    func testAModelIsFetchedInSlicesThroughFailuresAndServedFromTheDevice() {
        let app = core()
        let id = String(repeating: "b", count: 32)
        let bytes = FakeServer.bundle(20 * 1024 * 1024 + 17)
        server.addModel(id: id, rev: "rev0000000000002", project: "P", name: "B.ifc", bytes: bytes)
        _ = ask(app, "GET", "api/models")
        server.failSlices = 2
        XCTAssertEqual(ask(app, "POST", "app/models/\(id)/download").status, 202)
        until("the model on the device", timeout: 60) { app.router.store.get(id)?.stored == "rev0000000000002" }
        let copy = app.router.store.get(id)
        XCTAssertEqual(copy?.storedBytes, bytes.count)
        XCTAssertNil(copy?.fetching)
        XCTAssertNil(copy?.error)
        let before = server.hits.count
        server.online = false
        var back = Data()
        var offset = 0
        while offset < bytes.count {
            let slice = ask(app, "GET", "api/models/\(id)?offset=\(offset)&length=\(8 * 1024 * 1024)&rev=rev0000000000002")
            XCTAssertEqual(slice.status, 200)
            XCTAssertEqual(slice.headers["X-MV-Source"], "device")
            back.append(slice.body)
            offset += 8 * 1024 * 1024
        }
        XCTAssertEqual(back, bytes, "the same bytes, from the device")
        XCTAssertEqual(server.hits.count, before, "the server was not asked")
        let rows = (ask(app, "GET", "app/models").jsonObject() as? [String: Any])?["models"] as? [[String: Any]]
        XCTAssertEqual(rows?.first?["stored"] as? String, "rev0000000000002")
        XCTAssertTrue(app.log.text().contains("again in"), "the failed slices were asked for again")
    }

    func testAModelReplacedOnTheServerStopsItsFetch() {
        let app = core()
        let id = String(repeating: "c", count: 32)
        server.addModel(id: id, rev: "rev0000000000003", project: "P", name: "C.ifc", bytes: FakeServer.bundle(4000))
        _ = ask(app, "GET", "api/models")
        server.replaced = true
        _ = ask(app, "POST", "app/models/\(id)/download")
        until("the fetch to stop") { app.router.store.get(id)?.error != nil }
        XCTAssertNil(app.router.store.get(id)?.stored)
        XCTAssertTrue(app.router.store.get(id)?.error?.contains("replaced") ?? false)
    }

    func testAFetchStoppedHalfWayGoesOnWhereItStopped() throws {
        let id = String(repeating: "d", count: 32)
        let bytes = FakeServer.bundle(20 * 1024 * 1024)
        server.addModel(id: id, rev: "rev0000000000004", project: "P", name: "D.ifc", bytes: bytes)
        let first = core()
        _ = ask(first, "GET", "api/models")
        let entry = first.router.store.serverList().first!
        _ = first.router.store.prepareFetch(entry)
        try first.router.store.appendPart(id, bytes.subdata(in: 0..<(8 * 1024 * 1024)), at: 0)
        // The app stops here; the next start:
        let second = core()
        XCTAssertEqual(second.router.store.get(id)?.received, 8 * 1024 * 1024)
        let asked = server.hits.count
        _ = ask(second, "POST", "app/models/\(id)/download")
        until("the model on the device") { second.router.store.get(id)?.stored == "rev0000000000004" }
        let slices = server.hits.dropFirst(asked).filter { $0.contains("/api/models/\(id)?") }
        XCTAssertEqual(slices.count, 2, "only the two slices still missing: \(slices)")
        XCTAssertTrue(slices.first?.contains("offset=\(8 * 1024 * 1024)") ?? false)
    }

    func testRemovingCopiesKeepsTheServers() {
        let app = core()
        let ids = [String(repeating: "e", count: 32), String(repeating: "f", count: 32)]
        for (i, id) in ids.enumerated() {
            server.addModel(id: id, rev: "rev000000000000\(i)", project: "P", name: "\(i).ifc", bytes: FakeServer.bundle(500))
        }
        _ = ask(app, "GET", "api/models")
        for id in ids {
            _ = ask(app, "POST", "app/models/\(id)/download")
        }
        until("both on the device") { ids.allSatisfy { app.router.store.get($0)?.stored != nil } }
        XCTAssertEqual(ask(app, "POST", "app/models/\(ids[0])/delete").status, 204)
        XCTAssertNil(app.router.store.get(ids[0]))
        XCTAssertNotNil(app.router.store.get(ids[1]))
        XCTAssertEqual(ask(app, "POST", "app/models/delete-all").status, 204)
        XCTAssertEqual(app.router.store.list().count, 0)
        XCTAssertEqual(app.router.store.bytesUsed(), 0)
        XCTAssertEqual(((ask(app, "GET", "api/models").jsonObject() as? [String: Any])?["models"] as? [Any])?.count, 2, "the server keeps them")
    }

    func testOtherApiRequestsGoToTheServerAndSayOfflineWithoutIt() {
        let app = core()
        let posted = ask(app, "POST", "api/diag", body: Data("{}".utf8), headers: ["Content-Type": "application/json"])
        XCTAssertEqual(posted.status, 201)
        server.online = false
        XCTAssertEqual(ask(app, "POST", "api/diag", body: Data("{}".utf8)).status, 503)
        let dead = core(server: "http://127.0.0.1:9/")
        let api = ask(dead, "GET", "api/health")
        XCTAssertEqual(api.status, 503)
        XCTAssertEqual(api.headers["X-MV-Offline"], "1")
    }
}
