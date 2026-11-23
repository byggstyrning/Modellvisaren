import Foundation

/// A request from the page, as the app's web view hands it over (SchemeBridge.swift), or
/// from a test. The path is decoded and has no leading slash: "" is the site's root.
public struct HTTPRequest {
    public var method: String
    public var path: String
    public var query: [String: String]
    /// The path and query as they came, still encoded: what is passed on to the server.
    public var target: String
    /// Header names in lower case.
    public var headers: [String: String]
    public var body: Data?

    public init(method: String, url: URL, headers: [String: String] = [:], body: Data? = nil) {
        self.method = method.uppercased()
        let parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
        let encodedPath = parts?.percentEncodedPath ?? url.path
        var path = encodedPath.removingPercentEncoding ?? encodedPath
        while path.hasPrefix("/") {
            path.removeFirst()
        }
        self.path = path
        var query: [String: String] = [:]
        for item in parts?.queryItems ?? [] {
            query[item.name] = item.value ?? ""
        }
        self.query = query
        let encodedQuery = parts?.percentEncodedQuery
        let relative = encodedPath.hasPrefix("/") ? String(encodedPath.dropFirst()) : encodedPath
        self.target = encodedQuery.map { "\(relative)?\($0)" } ?? relative
        var lower: [String: String] = [:]
        for (name, value) in headers {
            lower[name.lowercased()] = value
        }
        self.headers = lower
        self.body = body
    }
}

/// What the app answers the page with.
public struct HTTPResponse {
    public var status: Int
    public var headers: [String: String]
    public var body: Data

    public init(status: Int, headers: [String: String] = [:], body: Data = Data()) {
        self.status = status
        self.headers = headers
        self.body = body
    }

    /// JSON from Foundation objects (dictionaries, arrays, strings, numbers, NSNull).
    public static func json(_ object: Any, status: Int = 200, headers: [String: String] = [:]) -> HTTPResponse {
        let body = (try? JSONSerialization.data(withJSONObject: object, options: [])) ?? Data("{}".utf8)
        var all = ["Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"]
        for (name, value) in headers {
            all[name] = value
        }
        return HTTPResponse(status: status, headers: all, body: body)
    }

    /// The API's error shape, as the server writes it: { error, message }.
    public static func error(_ status: Int, _ code: String, _ message: String, headers: [String: String] = [:]) -> HTTPResponse {
        return json(["error": code, "message": message], status: status, headers: headers)
    }

    public static func text(_ text: String, status: Int = 200, type: String = "text/plain; charset=utf-8") -> HTTPResponse {
        return HTTPResponse(status: status, headers: ["Content-Type": type, "Cache-Control": "no-store"], body: Data(text.utf8))
    }

    public static func html(_ html: String, status: Int = 200) -> HTTPResponse {
        return text(html, status: status, type: "text/html; charset=utf-8")
    }

    /// The body as a JSON object, or nil.
    public func jsonObject() -> Any? {
        return try? JSONSerialization.jsonObject(with: body, options: [])
    }
}
