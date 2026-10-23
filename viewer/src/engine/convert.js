/**
 * The IFC conversion, as the conversion worker (src/convert-worker.js) runs it:
 * fragments' IfcImporter fed by web-ifc, plus the model's IfcAnnotations.
 *
 * The other half of the engine (./index.js is the page's). Everything the
 * worker asks of `@thatopen/fragments` and `web-ifc` is here.
 *
 * The settings are IfcLoader's (`@thatopen/components`, handed over by the
 * page as `webIfc`), so a model converted here is the model IfcLoader made:
 * web-ifc's COORDINATE_TO_ORIGIN, and the page loads the result with
 * autoCoordinate on.
 *
 * The annotations (src/annotations.js) are read from the importer's OWN
 * web-ifc model, the one it streamed the geometry from, just before the
 * importer disposes it - so no second parse of a gigabyte, and the
 * coordination matrix is the one the geometry was moved by. The importer has
 * no hook for that, so web-ifc's Dispose is wrapped for the length of one
 * conversion: an IfcAPI that has streamed meshes (the geometry one; the
 * importer opens a second for the attributes) is read before it goes
 * (BESLUT 16). A fragments upgrade that stops disposing that way shows as a
 * model without annotations: the canary check annotations-from-dispose.
 */

import * as FRAGS from "@thatopen/fragments";
import * as WEBIFC from "web-ifc";
import { readAnnotations } from "../annotations.js";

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

/**
 * Converts the IFC that `read(offset, length)` serves (web-ifc's read
 * callback) into fragments bytes. `{ bytes, annotations }`; `onProgress`
 * gets the share done, 0..1.
 */
export function convertIfc({ read, wasmPath, webIfc, onProgress }) {
  const importer = new FRAGS.IfcImporter();
  importer.wasm = { path: wasmPath, absolute: true };
  importer.webIfcSettings = webIfc;
  return withAnnotations(() => importer.process({
    readFromCallback: true,
    readCallback: read,
    progressCallback: onProgress,
  }));
}
