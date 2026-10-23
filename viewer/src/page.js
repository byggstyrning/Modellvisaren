/**
 * Modellvisaren's own page: the viewer (src/viewer.js) in the app's WebView2.
 *
 * This page is the app's half of the viewer. The page DECIDES NOTHING about
 * files: the app opens the file, serves it on this page's own origin in slices
 * and says where (`open`); the page hands it to the viewer and passes the
 * viewer's events back as messages. The properties pane is the app's, in
 * WinUI; what crosses over is plain JSON (src/engine/props.js).
 *
 * host -> page   {type:"open", id, url, name, size, slice, cacheKey, frag?: {url, size}}
 *                {type:"close"}   {type:"clear"}   {type:"fit"}
 *                {type:"settings", spaces, theme}
 * page -> host   {type:"ready", format, protocol}   {type:"progress", id, share}   {type:"opened", id, name, from}
 *                {type:"cached", key, bytes}   {type:"cache-bad", key}
 *                {type:"failed", id?, message}   {type:"select", item}   (item null = nothing)
 *
 * The page is opened with ?lang=sv|en, ?theme=light|dark and ?spaces=0|1;
 * `settings` changes the last two while it runs.
 *
 * Out of a WebView2 (the bench, harness.mjs) the messages travel on the page
 * itself: `window.viewer.receive(message)` in, a window "viewer" CustomEvent
 * with the message in `detail` out, and `window.bench` for whoever drives the
 * page. The shape of the messages is versioned by PROTOCOL (src/protocol.js).
 * An app embedding the viewer does not use this page or these messages: it
 * imports the library (src/index.js).
 */

import { FORMAT, createViewer } from "./viewer.js";
import { PROTOCOL } from "./protocol.js";
import { slicedUrl } from "./slices.js";

const query = new URLSearchParams(location.search);
const lang = query.get("lang") === "en" ? "en" : "sv";
document.documentElement.lang = lang;

const webview = window.chrome?.webview;
const sent = [];

function post(message) {
  if (webview) {
    webview.postMessage(JSON.stringify(message));
  } else {
    sent.push(message);
    console.log("viewer ->", message);
    window.dispatchEvent(new CustomEvent("viewer", { detail: message }));
  }
}

/**
 * The app's cache of converted models (Services/FragCache.cs). The app knows
 * which conversions it holds: an `open` carries the cached one as `frag`, and
 * `get` hands that over. A conversion is handed back to the app in slices
 * POSTed to ./cache/{key}; one that will not load is reported (cache-bad) and
 * the app deletes it.
 */
const offered = new Map();
const appCache = {
  async get(key) {
    const frag = offered.get(key)?.frag;
    return frag ? slicedUrl(frag.url, frag.size) : null;
  },
  async put(key, bytes) {
    const slice = offered.get(key)?.slice ?? 32 * 1024 * 1024;
    if (!bytes || bytes.byteLength === 0) {
      throw new Error("nothing to cache: the converted model's bytes are empty");
    }
    for (let offset = 0; offset < bytes.byteLength; offset += slice) {
      const part = bytes.subarray(offset, Math.min(offset + slice, bytes.byteLength));
      const response = await fetch(`./cache/${encodeURIComponent(key)}?offset=${offset}&total=${bytes.byteLength}`, {
        method: "POST",
        body: part,
      });
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`);
      }
    }
  },
};

const viewer = createViewer(document.getElementById("viewer"), {
  assets: "./",
  lang,
  theme: query.get("theme") === "light" ? "light" : "dark",
  // OFF unless the app says otherwise (Inställningar).
  showSpaces: query.get("spaces") === "1",
  cache: appCache,
  // The app shows an open's progress itself, under its toolbar; the bench lets the viewer show it.
  progress: !webview,
});

for (const type of ["progress", "opened", "failed", "select", "cached", "cache-bad"]) {
  viewer.on(type, (detail) => post({ type, ...detail }));
}

function receive(message) {
  switch (message.type) {
    case "open": {
      offered.set(message.cacheKey, { frag: message.frag, slice: message.slice });
      viewer.open({
        id: message.id,
        name: message.name,
        cacheKey: message.cacheKey,
        slice: message.slice,
        ...slicedUrl(message.url, message.size),
      }).catch(() => {
        // Already told: the viewer's "failed" event is posted above.
      });
      break;
    }
    case "close":
      offered.clear();
      viewer.close().catch((error) => post({ type: "failed", message: String(error?.message ?? error) }));
      break;
    case "clear":
      viewer.clearSelection().catch(() => {});
      break;
    case "fit":
      viewer.fit();
      break;
    case "settings":
      if (message.theme === "light" || message.theme === "dark") {
        viewer.setTheme(message.theme);
      }
      if (typeof message.spaces === "boolean") {
        viewer.setShowSpaces(message.spaces);
      }
      break;
    default:
      break;
  }
}

// The bench and the canary checks drive the page through this; the viewer's
// own state is in it too (viewer.debug), live.
const bench = Object.assign(viewer.debug, { sent, receive: null });
window.bench = bench;

if (webview) {
  webview.addEventListener("message", (event) => {
    try {
      receive(typeof event.data === "string" ? JSON.parse(event.data) : event.data);
    } catch (error) {
      post({ type: "failed", message: String(error?.message ?? error) });
    }
  });
} else {
  // A page around the view drives it through window.viewer.
  window.viewer = { receive, protocol: PROTOCOL };
  // The bench: `?model=<url>` opens a model the way the app's `open` would,
  // and `bench.add(url)` opens another beside it.
  bench.receive = receive;
  let opened = 0;
  bench.add = (url) => fetch(`${url}?size`).then((r) => r.json()).then(({ size, cacheKey, frag }) => receive({
    type: "open", id: ++opened, url, name: decodeURIComponent(url.split("/").pop()), size, slice: 32 * 1024 * 1024,
    // ?nocache=1 converts even with a cached copy, to compare the two.
    cacheKey, frag: query.has("nocache") ? null : frag,
  }));
  const asked = query.get("model");
  if (asked) {
    viewer.ready.then(() => bench.add(asked)).catch((error) => post({ type: "failed", message: String(error) }));
  }
}

window.addEventListener("error", (event) => post({ type: "failed", message: String(event.error?.message ?? event.message) }));
window.addEventListener("unhandledrejection", (event) => post({ type: "failed", message: String(event.reason?.message ?? event.reason) }));

viewer.ready.then(() => post({ type: "ready", format: FORMAT, protocol: PROTOCOL }));
