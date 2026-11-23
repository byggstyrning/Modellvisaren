// The self-test's classic worker: importScripts beside it, then an answer.
importScripts("classic-helper.js");
self.onmessage = (event) => self.postMessage({ ok: true, echo: event.data, helper: self.helperLoaded === true });
