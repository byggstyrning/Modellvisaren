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
 * The conversion itself, and its annotations, is the engine's
 * (src/engine/convert.js); this file is only the worker's messages.
 *
 * page -> worker  {slices: Uint8Array[], slice, wasmPath, webIfc}
 * worker -> page  {type:"progress", share}  {type:"done", bytes, annotations}  {type:"error", message}
 *
 * And for a model cached before its textures were read (viewer.js texturesOfCached), two smaller
 * tasks, so neither parse nor scan holds up the page:
 * page -> worker  {task:"scan", bytes}  (one piece of the IFC, in file order)
 * worker -> page  {type:"scanned", found}  (a texture map's name has gone by)
 * page -> worker  {task:"textures", slices, slice, wasmPath, webIfc}
 * worker -> page  {type:"textures", textures}  {type:"error", message}
 */

import { convertIfc, readTexturesOnly } from "./engine/convert.js";
import { reader } from "./slices.js";
import { textureMapScanner } from "./textures.js";

let scanner = null;

self.onmessage = async ({ data }) => {
  const { slices, slice, wasmPath, webIfc } = data;
  try {
    if (data.task === "scan") {
      scanner ??= textureMapScanner();
      self.postMessage({ type: "scanned", found: scanner.push(data.bytes) });
      return;
    }
    if (data.task === "textures") {
      const textures = await readTexturesOnly({ read: reader(slices, slice), wasmPath, webIfc });
      self.postMessage({ type: "textures", textures });
      return;
    }
    const { bytes, annotations } = await convertIfc({
      read: reader(slices, slice),
      wasmPath,
      webIfc,
      onProgress: (share) => self.postMessage({ type: "progress", share }),
    });
    self.postMessage({ type: "done", bytes, annotations }, [bytes.buffer]);
  } catch (error) {
    self.postMessage({ type: "error", message: String(error?.message ?? error) });
  }
};
