import SwiftUI
import UIKit
import WebKit

/// The app's one view: the web version's page, full screen, served on the app's own address
/// (mv://localhost/) by the router (Core/Router.swift).
struct WebShell: UIViewRepresentable {
    func makeCoordinator() -> Shell {
        Shell()
    }

    func makeUIView(context: Context) -> WKWebView {
        context.coordinator.makeWebView()
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}
}

/// Owns the web view: loads the site, opens links to other places outside the app, reloads a
/// page iOS stopped, and shows the app's own start page when the site does not start.
final class Shell: NSObject, WKNavigationDelegate, WKUIDelegate {
    static let home = URL(string: "mv://localhost/")!
    let core: AppCore
    private let bridge: SchemeBridge
    private weak var webView: WKWebView?
    private var watchdog: DispatchWorkItem?
    /// The site's page was loaded and has not yet said it started.
    private var awaitingPage = false
    private var stops: [Date] = []

    override init() {
        let info: [String: Any] = [
            "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?",
            "build": Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?",
            "system": "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)",
            "device": UIDevice.current.model,
        ]
        core = AppCore(folder: AppCore.defaultFolder(), info: info, defaultServer: Config.defaultServer)
        bridge = SchemeBridge(router: core.router)
        super.init()
        core.router.onAlive = { [weak self] in
            DispatchQueue.main.async {
                self?.awaitingPage = false
                self?.watchdog?.cancel()
                self?.watchdog = nil
            }
        }
        // The page has ten seconds to say it started, counted from when it was handed to the
        // web view: on the very first start the whole site is fetched before that.
        core.router.onPageServed = { [weak self] in
            DispatchQueue.main.async {
                self?.armWatchdog()
            }
        }
    }

    func makeWebView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(bridge, forURLScheme: "mv")
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.isOpaque = false
        let background = UIColor { traits in
            traits.userInterfaceStyle == .dark ? UIColor(white: 0.106, alpha: 1) : UIColor(white: 0.953, alpha: 1)
        }
        webView.backgroundColor = background
        webView.scrollView.backgroundColor = background
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        self.webView = webView
        load(Shell.home)
        return webView
    }

    private func load(_ url: URL) {
        guard let webView = webView else {
            return
        }
        watchdog?.cancel()
        watchdog = nil
        awaitingPage = url == Shell.home
        webView.load(URLRequest(url: url))
    }

    private func armWatchdog() {
        guard awaitingPage, watchdog == nil else {
            return
        }
        let check = DispatchWorkItem { [weak self] in
            guard let self = self, self.awaitingPage else {
                return
            }
            self.core.log.write("shell: the page did not start in 10 s")
            self.load(URL(string: "mv://localhost/app/start?reason=" + Pages.text("Sidan startade inte.", "The page did not start.")
                .addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)!)!)
        }
        watchdog = check
        DispatchQueue.main.asyncAfter(deadline: .now() + 10, execute: check)
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else {
            decisionHandler(.cancel)
            return
        }
        if url.scheme == "mv" || url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" {
            decisionHandler(.allow)
            return
        }
        // A link to anywhere else opens outside the app.
        decisionHandler(.cancel)
        if url.scheme == "http" || url.scheme == "https" || url.scheme == "mailto" {
            UIApplication.shared.open(url)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        core.log.write("shell: load failed: \(Router.describe(error))")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        core.log.write("shell: page failed: \(Router.describe(error))")
    }

    /// iOS stops a page that uses too much memory (or for its own reasons in the background):
    /// load it again, unless it keeps happening.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        let now = Date()
        stops = stops.filter { now.timeIntervalSince($0) < 60 } + [now]
        core.log.write("shell: iOS stopped the page (\(stops.count) in a minute)")
        if stops.count >= 3 {
            load(URL(string: "mv://localhost/app/start?reason=" + Pages.text("iOS stoppade sidan flera gånger.", "iOS stopped the page several times.")
                .addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)!)!)
        } else {
            load(Shell.home)
        }
    }

    // MARK: WKUIDelegate

    /// window.open and target=_blank: outside the app, as any link elsewhere.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "http" || url.scheme == "https" {
            UIApplication.shared.open(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        core.log.write("page alert: \(message)")
        completionHandler()
    }
}
