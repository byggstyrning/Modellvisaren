/**
 * One of the app's pages as the APP sees it: with `chrome.webview` there, so the
 * page takes its messages from the host and posts its own to it, as in the
 * WebView2. The bench drives the pages the other way (no webview), and what a
 * page does only for the app is not seen there: the Ritning page was blank in
 * the app while every bench check passed (2026-11-10).
 *
 * `asApp(page)` is added before the page loads. Afterwards, in the page:
 * `window.host.send(message)` plays the app, `window.host.posted` is what the
 * page told it.
 */
export function asApp() {
  const listeners = [];
  const posted = [];
  window.host = {
    posted,
    send: (message) => listeners.forEach((listener) => listener({ data: JSON.stringify(message) })),
  };
  window.chrome = window.chrome ?? {};
  window.chrome.webview = {
    postMessage: (text) => posted.push(JSON.parse(text)),
    addEventListener: (type, listener) => {
      if (type === "message") {
        listeners.push(listener);
      }
    },
  };
}
