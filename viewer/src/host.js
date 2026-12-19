/**
 * The page's line to the app, shared by the app's two pages (page.js, the
 * model view; sheet/sheet-page.js, the sheet view).
 *
 * In the app the page runs in a WebView2 and messages are JSON strings over
 * `chrome.webview`. Out of one (the bench, harness.mjs) they travel on the
 * page itself: `window.viewer.receive(message)` in, a window "viewer"
 * CustomEvent with the message in `detail` out, and every message sent is kept
 * in `sent` for whoever drives the page.
 */

import { slicedUrl } from "./slices.js";

export const webview = window.chrome?.webview ?? null;

/** What the page has sent, when there is no app to send it to. */
export const sent = [];

export function post(message) {
  if (webview) {
    webview.postMessage(JSON.stringify(message));
  } else {
    sent.push(message);
    console.log("viewer ->", message);
    window.dispatchEvent(new CustomEvent("viewer", { detail: message }));
  }
}

/** Calls `receive` with each of the app's messages; a message that fails is reported as `failed`. */
export function listen(receive) {
  if (!webview) {
    return;
  }
  webview.addEventListener("message", (event) => {
    try {
      receive(typeof event.data === "string" ? JSON.parse(event.data) : event.data);
    } catch (error) {
      post({ type: "failed", message: String(error?.message ?? error) });
    }
  });
}

/** Script errors of the page, told to the app: an installed build has no DevTools. */
export function reportErrors() {
  window.addEventListener("error", (event) => post({ type: "failed", message: String(event.error?.message ?? event.message) }));
  window.addEventListener("unhandledrejection", (event) => post({ type: "failed", message: String(event.reason?.message ?? event.reason) }));
}

/**
 * The app's cache of converted models (Services/FragCache.cs). The app knows
 * which conversions it holds: an `open` carries the cached one as `frag`, and
 * `get` hands that over. A conversion is handed back to the app in slices
 * POSTed to ./cache/{key}; one that will not load is reported (cache-bad) and
 * the app deletes it. `offered` is what the opens said, by cache key.
 */
export function createAppCache() {
  const offered = new Map();
  const cache = {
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
  return { offered, cache };
}

/**
 * Hands the person a file the page has made (the table as Excel, its mall).
 * In the app the bytes are POSTed to ./export/{name} and the APP asks where to
 * save them: a download would be the browser's to keep or refuse, and the app
 * has no downloads. Out of the app (the bench) the browser downloads it.
 * Resolves to `{ saved, name?, path? }`; `saved` false when the person said no.
 */
export async function saveFile(name, bytes, type = "application/octet-stream") {
  const blob = new Blob([bytes], { type });
  if (!webview) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return { saved: true, name };
  }
  const response = await fetch(`./export/${encodeURIComponent(name)}`, { method: "POST", body: blob });
  if (!response.ok) {
    throw new Error((await response.text().catch(() => "")) || `${response.status} ${response.statusText}`);
  }
  const answer = await response.json();
  if (!answer.saved && answer.message) {
    // Asked where, and then it could not be written (the file is open in Excel): not the same as "no".
    throw new Error(answer.message);
  }
  return answer;
}

/** An app `open` message as the viewer's open source. */
export function sourceOf(message, offered) {
  offered.set(message.cacheKey, { frag: message.frag, slice: message.slice });
  return {
    id: message.id,
    name: message.name,
    cacheKey: message.cacheKey,
    slice: message.slice,
    // Where the IFC is: an IfcImageTexture's file is looked for beside it (src/texture-view.js).
    base: message.url,
    ...slicedUrl(message.url, message.size),
  };
}
