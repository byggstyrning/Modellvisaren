import Foundation

/// The app's own page, for when the site cannot be shown: no server address yet, the server
/// out of reach, or a site that did not start. Plain HTML with no script: it must work when
/// nothing else does.
public enum Pages {
    /// Swedish unless the phone prefers another language, then English.
    public static func text(_ sv: String, _ en: String) -> String {
        return (Locale.preferredLanguages.first ?? "sv").hasPrefix("sv") ? sv : en
    }

    static func escape(_ text: String) -> String {
        return text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
    }

    public static func start(server: String, problem: String?) -> String {
        let intro = server.isEmpty
            ? text("Skriv in serverns adress, som den står i Tailscale (till exempel namn.tailnet.ts.net:8444).",
                   "Type the server's address, as Tailscale shows it (for example name.tailnet.ts.net:8444).")
            : text("Modellvisaren hämtar sina sidor och modeller från servern. Är Tailscale på?",
                   "Modellvisaren fetches its pages and models from the server. Is Tailscale on?")
        let problemHTML = problem.map { "<p class=\"problem\">\(escape($0))</p>" } ?? ""
        return """
        <!doctype html>
        <html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
        <title>Modellvisaren</title>
        <style>
        :root { color-scheme: light dark; --bg: #f3f3f3; --card: #fff; --text: #1b1b1b; --muted: #5d5d5d; --accent: #005fb8; --bad: #c42b1c; }
        @media (prefers-color-scheme: dark) { :root { --bg: #1b1b1b; --card: #2b2b2b; --text: #fff; --muted: #a8a8a8; --accent: #60cdff; --bad: #ff99a4; } }
        body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.45 -apple-system, system-ui, sans-serif;
               padding: calc(24px + env(safe-area-inset-top)) max(20px, env(safe-area-inset-right)) 24px max(20px, env(safe-area-inset-left)); }
        main { max-width: 520px; margin: 0 auto; }
        h1 { font-size: 24px; margin: 0 0 8px; }
        p { color: var(--muted); }
        .problem { color: var(--bad); overflow-wrap: anywhere; }
        form, .links { background: var(--card); border-radius: 12px; padding: 16px; margin: 16px 0; }
        label { display: block; font-weight: 600; margin-bottom: 6px; }
        input { width: 100%; box-sizing: border-box; font: inherit; font-size: 16px; padding: 10px; border-radius: 8px;
                border: 1px solid rgba(127,127,127,.4); background: transparent; color: inherit; }
        button, a.button { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; margin-top: 12px;
                padding: 0 18px; border-radius: 8px; border: 0; font: inherit; font-weight: 600; background: var(--accent);
                color: #fff; text-decoration: none; }
        @media (prefers-color-scheme: dark) { button, a.button { color: #000; } }
        .links a { color: var(--accent); display: block; padding: 10px 0; }
        </style></head>
        <body><main>
        <h1>Modellvisaren</h1>
        <p>\(intro)</p>
        \(problemHTML)
        <form action="/app/settings" method="get">
          <label for="server">\(text("Serverns adress", "The server's address"))</label>
          <input id="server" name="server" type="url" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false"
                 value="\(escape(server))" placeholder="namn.tailnet.ts.net:8444">
          <button type="submit">\(text("Spara och försök igen", "Save and try again"))</button>
        </form>
        <div class="links">
          <a href="/">\(text("Försök igen", "Try again"))</a>
          <a href="/app/log">\(text("Visa appens logg", "Show the app's log"))</a>
        </div>
        </main></body></html>
        """
    }

    /// A page that goes straight on to `path` (a redirect a web view always follows).
    public static func goTo(_ path: String) -> String {
        let target = escape(path)
        return "<!doctype html><html><head><meta charset=\"utf-8\"><meta http-equiv=\"refresh\" content=\"0;url=\(target)\"></head><body><a href=\"\(target)\">…</a></body></html>"
    }
}
