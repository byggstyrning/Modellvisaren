/**
 * The IFC conversion, off the page's main thread.
 *
 * web-ifc parses and fragments converts in one long synchronous stretch: 97-138 s
 * for a 1.37 GB IFC. On the main thread that froze the page - no redraw, no
 * click, and WebView2 reporting the page as unresponsive every 30 s. Here it
 * runs in a worker: the page posts the file's slices (transferred, not copied),
 * the worker answers with progress and, at the end, the converted fragments
 * model's bytes (transferred back). The page loads those into the fragments
 * worker and hands the same bytes to the app's cache.
 *
 * The settings are IfcLoader's (`@thatopen/components`), so a model converted
 * here is the model IfcLoader made: web-ifc's COORDINATE_TO_ORIGIN, and the
 * page loads the result with autoCoordinate on.
 *
 * It also reads the model's IfcAnnotations (src/annotations.js), which
 * fragments drops: text and lines have no triangles. They are read from the
 * importer's OWN web-ifc model, the one it streamed the geometry from, just
 * before the importer disposes it - so no second parse of a gigabyte, and the
 * coordination matrix is the one the geometry was moved by. The importer has no
 * hook for that, so web-ifc's Dispose is wrapped for the length of one
 * conversion: an IfcAPI that has streamed meshes (the geometry one; the
 * importer opens a second for the attributes) is read before it goes.
 *
 * page -> worker  {slices: Uint8Array[], slice, wasmPath, webIfc}
 * worker -> page  {type:"progress", share}  {type:"done", bytes, annotations}  {type:"error", message}
 */

import * as FRAGS from "@thatopen/fragments";
import * as WEBIFC from "web-ifc";
import { readAnnotations } from "./annotations.js";
import { reader } from "./slices.js";

/** Runs `work` with web-ifc's geometry model read for annotations before it is disposed. */
async function withAnnotations(work) {
  const api = WEBIFC.IfcAPI.prototype;
  const { Dispose: dispose, StreamMeshes: stream } = api;
  let found = { annotations: [], skipped: {} };
  api.StreamMeshes = function streamMeshes(...args) {
    this.streamedMeshes = true;
    return stream.apply(this, args);
  };
  api.Dispose = function disposeAfterReading(...args) {
    if (this.streamedMeshes && this.IsModelOpen(0)) {
      try {
        found = readAnnotations(this, 0, WEBIFC);
      } catch (error) {
        // The model is drawn all the same; only its annotations are missing.
        console.warn("annotations", error);
        found = { annotations: [], skipped: {}, error: String(error?.message ?? error) };
      }
    }
    return dispose.apply(this, args);
  };
  try {
    return { bytes: await work(), annotations: found };
  } finally {
    api.Dispose = dispose;
    api.StreamMeshes = stream;
  }
}

self.onmessage = async ({ data }) => {
  const { slices, slice, wasmPath, webIfc } = data;
  try {
    const importer = new FRAGS.IfcImporter();
    importer.wasm = { path: wasmPath, absolute: true };
    importer.webIfcSettings = webIfc;
    const { bytes, annotations } = await withAnnotations(() => importer.process({
      readFromCallback: true,
      readCallback: reader(slices, slice),
      progressCallback: (share) => self.postMessage({ type: "progress", share }),
    }));
    self.postMessage({ type: "done", bytes, annotations }, [bytes.buffer]);
  } catch (error) {
    self.postMessage({ type: "error", message: String(error?.message ?? error) });
  }
};
