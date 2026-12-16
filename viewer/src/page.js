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
 *                {type:"open", kind:"pointcloud", id, url, name, size, keepView?}   an MVPC file;
 *                the same id again replaces it (the preview by the finished cloud)
 *                {type:"open", kind:"drawing", id, url, name}   a DWG/DXF as the app's reader gives it (JSON)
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
import { createAppCache, listen, post, reportErrors, sent, sourceOf, webview } from "./host.js";

const query = new URLSearchParams(location.search);
const lang = query.get("lang") === "en" ? "en" : "sv";
document.documentElement.lang = lang;

// The app's cache of converted models, and what each open said about it (host.js).
const { offered, cache: appCache } = createAppCache();

const viewer = createViewer(document.getElementById("viewer"), {
  assets: "./",
  lang,
  theme: query.get("theme") === "light" ? "light" : "dark",
  // OFF unless the app says otherwise (Inställningar).
  showSpaces: query.get("spaces") === "1",
  cache: appCache,
  // The app shows an open's progress itself, under its toolbar; the bench lets the viewer show it.
  progress: !webview,
  // The Box and "Snittbox runt" turn to the element's own heading: a slanted wall gets a box along it.
  boxOrient: "auto",
  // The app has no properties pane of its own: the viewer's panel (the rail's "i") is it, open from the start.
  info: "open",
  // The model's grid lines, on the rail's #: on from the start, until the person turns them off (remembered).
  grids: "on",
});

for (const type of ["progress", "opened", "failed", "select", "cached", "cache-bad"]) {
  viewer.on(type, (detail) => post({ type, ...detail }));
}
// To the app a point cloud on screen is an `opened` like a model's (its `from` says which).
viewer.on("cloud-opened", (detail) => post({ type: "opened", ...detail }));

function receive(message) {
  switch (message.type) {
    case "open":
      if (message.kind === "drawing") {
        // A DWG or DXF the app has read: its JSON on this page's origin.
        viewer.openDrawing({ id: message.id, name: message.name, url: message.url }).catch(() => {});
        break;
      }
      if (message.kind === "pointcloud") {
        // A point cloud's MVPC file, served in ranges like a model: opened, or
        // put in place of its preview (the same id), where the view stays.
        viewer.openPointCloud({ ...sourceOf(message, offered), keepView: Boolean(message.keepView) }).catch(() => {});
        break;
      }
      viewer.open(sourceOf(message, offered)).catch(() => {
        // Already told: the viewer's "failed" event is posted above.
      });
      break;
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

listen(receive);
if (!webview) {
  // A page around the view drives it through window.viewer.
  window.viewer = { receive, protocol: PROTOCOL };
  // The bench: `?model=<url>` opens a model the way the app's `open` would,
  // and `bench.add(url)` opens another beside it.
  bench.receive = receive;
  let opened = 0;
  bench.add = (url, more = {}) => fetch(`${url}?size`).then((r) => r.json()).then(({ size, cacheKey, frag }) => receive({
    type: "open", id: more.id ?? ++opened, url, name: decodeURIComponent(url.split("/").pop()), size, slice: 32 * 1024 * 1024,
    // A .mvpc is a point cloud (src/pointcloud/format.js), as the app's indexer makes them.
    ...(/\.mvpc$/i.test(url) ? { kind: "pointcloud", keepView: Boolean(more.keepView) } : {}),
    // ?nocache=1 converts even with a cached copy, to compare the two.
    cacheKey, frag: query.has("nocache") ? null : frag,
  }));
  const asked = query.get("model");
  if (asked) {
    viewer.ready.then(() => bench.add(asked)).catch((error) => post({ type: "failed", message: String(error) }));
  }
}

reportErrors();

viewer.ready.then(() => post({ type: "ready", format: FORMAT, protocol: PROTOCOL }));
