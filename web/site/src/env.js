/**
 * Where the page runs: in a browser against the server, or inside the iPhone app, whose
 * native layer answers the same addresses (api/...) from the device and adds its own
 * (app/...). The app is found by asking app/status: the server always answers app/ with
 * 404, so a browser sees no app.
 */

let appStatus;

/** The app's status ({ app, site, server, device }), or null in a browser. Asked once. */
export function detectApp() {
  appStatus ??= fetch("app/status", { cache: "no-store" })
    .then(async (response) => (response.ok ? response.json() : null))
    .then((status) => (status && status.app ? status : null))
    .catch(() => null);
  return appStatus;
}

/** What the self-test and the error reports say about the device and its browser. */
export function environment() {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const insets = ["Top", "Right", "Bottom", "Left"].map((side) => parseFloat(style[`padding${side}`]) || 0);
  probe.remove();
  const media = (query) => matchMedia(query).matches;
  return {
    url: location.href.replace(/[?#].*$/, ""),
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    language: navigator.language,
    secureContext: window.isSecureContext,
    standalone: Boolean(navigator.standalone) || media("(display-mode: standalone)"),
    viewport: [innerWidth, innerHeight],
    visualViewport: window.visualViewport ? [Math.round(visualViewport.width), Math.round(visualViewport.height)] : null,
    screen: [screen.width, screen.height],
    devicePixelRatio,
    safeAreaInsets: insets,
    pointer: media("(pointer: coarse)") ? "coarse" : media("(pointer: fine)") ? "fine" : "none",
    hover: media("(hover: hover)"),
    darkMode: media("(prefers-color-scheme: dark)"),
    hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    deviceMemory: navigator.deviceMemory ?? null,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
  };
}
