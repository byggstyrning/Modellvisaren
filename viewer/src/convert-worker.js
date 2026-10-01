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
 * page -> worker  {slices: Uint8Array[], slice, wasmPath, webIfc}
 * worker -> page  {type:"progress", share}  {type:"done", bytes}  {type:"error", message}
 */

import * as FRAGS from "@thatopen/fragments";
import { reader } from "./slices.js";

self.onmessage = async ({ data }) => {
  const { slices, slice, wasmPath, webIfc } = data;
  try {
    const importer = new FRAGS.IfcImporter();
    importer.wasm = { path: wasmPath, absolute: true };
    importer.webIfcSettings = webIfc;
    const bytes = await importer.process({
      readFromCallback: true,
      readCallback: reader(slices, slice),
      progressCallback: (share) => self.postMessage({ type: "progress", share }),
    });
    self.postMessage({ type: "done", bytes }, [bytes.buffer]);
  } catch (error) {
    self.postMessage({ type: "error", message: String(error?.message ?? error) });
  }
};
