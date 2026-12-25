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
 * The grids (src/grids.js, IfcGrid) are read in the same place and travel in
 * the same object, as `annotations.grids`.
 */

import * as FRAGS from "@thatopen/fragments";
import * as WEBIFC from "web-ifc";
import { readAnnotations } from "../annotations.js";
import { readGrids } from "../grids.js";
import { readBlobs, readTextures } from "../textures.js";
import { classesUnder } from "./schema.js";

/**
 * WHAT THE IFC HOLDS ABOUT AN ELEMENT IS READ, whatever kind it is (user,
 * 2026-11-11: "what the IFC got we should be able to read"). Fragments'
 * importer takes the classes on its own lists and passes over the rest in
 * silence, and its lists are short of things real files hold. Of an SBUF Revit
 * export, IFC2x3: the doors' and windows' types (IfcDoorStyle, IfcWindowStyle:
 * 32, so 369 elements had no type), 294 properties that are a choice from a
 * list (IfcPropertyEnumeratedValue), the door and window lining and panel
 * sets, 97 classification references and 38 groups.
 *
 * So the lists are filled from the schema, by KIND and not by name: every
 * class under these, in every schema web-ifc knows. A class a later schema
 * adds under one of them is taken without a change here.
 */
const KINDS = [
  // A type, of any class: IfcDoorStyle and IfcWindowStyle are types too, as is a bare IfcTypeProduct.
  "IfcTypeObject",
  // A property and a quantity of any kind (a single value, a choice, a list, a range, a table, a complex one),
  // and every set of them, the door and window lining and panel sets among them.
  "IfcProperty", "IfcPhysicalQuantity", "IfcPropertyDefinition",
  // What an element is classified as, and the classification that is of.
  "IfcClassification", "IfcClassificationReference",
  // A group, a system, a zone.
  "IfcGroup",
  // A material in any form, and a unit of any kind.
  "IfcMaterial", "IfcMaterialDefinition", "IfcMaterialLayer", "IfcMaterialLayerSet", "IfcMaterialLayerSetUsage", "IfcMaterialList",
  "IfcMaterialUsageDefinition", "IfcNamedUnit", "IfcDerivedUnit",
];
/** The relations that tie those to an element, beside the importer's own, and the names they are read by. */
const RELATIONS = {
  IFCRELASSOCIATESCLASSIFICATION: { forRelating: "ClassificationForObjects", forRelated: "HasAssociations" },
  IFCRELASSIGNSTOGROUP: { forRelating: "IsGroupedBy", forRelated: "HasAssignments" },
};

/** The importer's lists with what the schema has of those kinds, and the relations to them. */
function takeEverything(importer) {
  let added = 0;
  for (const name of classesUnder(KINDS)) {
    const code = WEBIFC[name];
    // A relation is no thing of its own, and a class the importer draws stays where it is.
    if (typeof code === "number" && !name.startsWith("IFCREL") && !importer.classes.elements.has(code) && !importer.classes.abstract.has(code)) {
      importer.classes.abstract.add(code);
      added++;
    }
  }
  for (const [name, names] of Object.entries(RELATIONS)) {
    const code = WEBIFC[name];
    if (typeof code === "number" && !importer.relations.has(code)) {
      importer.relations.set(code, names);
    }
  }
  return added;
}

/**
 * IfcSpatialZone (IFC4 and later) is DRAWN, like IfcSpace. Fragments' list of
 * the classes it draws has IFCSPACE but not IFCSPATIALZONE, so a zone - a takt
 * zone, a fire compartment - was dropped with its geometry and all (3.4.8,
 * verified 2026-12-03: 9 zones in, 0 out; 3.6.2's list lacks it too). Zones are always shown, with no
 * setting (BESLUT 29); the filter can hide the class.
 */
function drawSpatialZones(importer) {
  const code = WEBIFC.IFCSPATIALZONE;
  if (typeof code === "number") {
    importer.classes.abstract.delete(code);
    importer.classes.elements.add(code);
  }
}

/** Runs `work` with web-ifc's geometry model read for annotations before it is disposed. */
async function withAnnotations(work, read) {
  const api = WEBIFC.IfcAPI.prototype;
  const { Dispose: dispose, StreamMeshes: stream } = api;
  let found = { annotations: [], skipped: {} };
  // Fragments' own GridReader warns about every grid axis it cannot draw (and every grid it skips), on each
  // conversion, though the viewer reads them itself (BESLUT 32, review N3). Those lines are held back and
  // summed up in one of ours, below; every other warning passes as it is.
  const warn = console.warn;
  let gridWarnings = 0;
  console.warn = function quieterGrids(...args) {
    if (typeof args[0] === "string" && /^Fragments: .*IFCGRID/.test(args[0])) {
      gridWarnings++;
      return;
    }
    warn.apply(console, args);
  };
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
      // The grids (src/grids.js) from the same model, carried in the same cache entry.
      try {
        found.grids = readGrids(this, 0, WEBIFC);
      } catch (error) {
        console.warn("grids", error);
        found.grids = { grids: [], refused: [], error: String(error?.message ?? error) };
      }
      // The textures (src/textures.js) too: without them a textured body is its style's colour.
      try {
        // null when there are none: the key itself says the textures were read (viewer.js texturesOfCached).
        found.textures = readTextures(this, 0, WEBIFC);
      } catch (error) {
        console.warn("textures", error);
      }
    }
    return dispose.apply(this, args);
  };
  try {
    const bytes = await work();
    // A blob's bytes from the file itself: web-ifc cuts an IfcBinary short (src/textures.js).
    withBlobs(found.textures, read);
    if (gridWarnings > 0) {
      const grids = found.grids ?? { grids: [], refused: [] };
      console.info(`Modellvisaren: fragments' own grid reader warned ${gridWarnings} time(s) about grids it cannot draw; `
        + `the viewer reads them itself: ${grids.grids.length} grid(s) read, ${grids.refused.length} axis/grid(s) not drawn (said when shown).`);
    }
    return { bytes, annotations: found };
  } finally {
    api.Dispose = dispose;
    api.StreamMeshes = stream;
    console.warn = warn;
  }
}

/** A blob's bytes from the file itself: web-ifc cuts an IfcBinary short (src/textures.js). */
function withBlobs(textures, read) {
  if (!textures) {
    return textures;
  }
  const blobs = Object.entries(textures.textures).filter(([, t]) => t.kind === "blob").map(([id]) => Number(id));
  const data = blobs.length > 0 ? readBlobs(read, blobs) : {};
  for (const id of blobs) {
    if (data[id]) {
      textures.textures[id].data = data[id];
    } else {
      textures.skipped["an IfcBlobTexture whose bytes would not read"] = (textures.skipped["an IfcBlobTexture whose bytes would not read"] ?? 0) + 1;
      delete textures.textures[id];
    }
  }
  return textures;
}

/**
 * The textures alone (src/textures.js), for a model converted before they were read
 * (viewer.js texturesOfCached): web-ifc parses the IFC, no fragments conversion, and only the
 * textured bodies' placements are asked for. Opened WITHOUT web-ifc's move to the origin, which
 * depends on which body it meets first: the placements are the IFC's own, `coordinated: false`,
 * and the page multiplies them by the coordination matrix the converted model keeps
 * (`model.getCoordinationMatrix()`), which gives the conversion's placements exactly (checked on
 * four files: within 2e-17). Resolves to the textures, or null when the file has none.
 */
export async function readTexturesOnly({ read, wasmPath, webIfc }) {
  const api = new WEBIFC.IfcAPI();
  api.SetWasmPath(wasmPath, true);
  await api.Init();
  const modelID = api.OpenModelFromCallback(read, { ...webIfc, COORDINATE_TO_ORIGIN: false });
  try {
    const textures = withBlobs(readTextures(api, modelID, WEBIFC), read);
    return textures ? { ...textures, coordinated: false } : null;
  } finally {
    api.CloseModel(modelID);
    api.Dispose?.();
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
  takeEverything(importer);
  drawSpatialZones(importer);
  return withAnnotations(() => importer.process({
    readFromCallback: true,
    readCallback: read,
    progressCallback: onProgress,
  }), read);
}
