/**
 * One loaded model, as the rest of the viewer sees it.
 *
 * A thin face over a fragments model (`@thatopen/fragments` FragmentsModel):
 * every call the viewer makes on a model goes through here, so a fragments
 * upgrade that renames or reshapes one of them is fixed in this file and
 * nowhere else. What comes back is plain: points as three.js vectors, items
 * as the properties pane's JSON (./props.js), classes as filter.drawnClasses
 * makes them.
 */

import * as THREE from "three";
import { RenderedFaces } from "@thatopen/fragments";
import { ITEM_QUERY, describe } from "./props.js";
import { drawnClasses } from "../filter.js";

/**
 * `{ modelId, object, box, raycast, highlight, resetHighlight, items, setHidden, classes }`
 * around the fragments model `model`, drawn by `engine` (./index.js).
 */
export function wrapModel(model, engine) {
  return {
    /** Unique per open: the same file may be open twice from two folders. */
    modelId: model.modelId,
    /** The model's three.js root, where fragments placed it (autoCoordinate moves all but the first). */
    object: model.object,
    /** Its box in the scene, read through matrixWorld: known before every tile has streamed in. */
    get box() {
      return model.box;
    },

    /**
     * What is under the CLIENT pixel (x, y): `{ point, normal, localId }`, or
     * null. The fragments worker raycasts with the cut it was given
     * (getClippingPlanesEvent, ./index.js), so a cut-away item is never hit.
     */
    async raycast(x, y) {
      const hit = await model.raycast({
        camera: engine.camera,
        // Client pixels, not normalised device coordinates: fragments maps them onto the canvas.
        mouse: new THREE.Vector2(x, y),
        dom: engine.canvas,
      });
      return hit?.point ? { point: hit.point, normal: hit.normal ?? null, localId: hit.localId } : null;
    },

    /** Draws `ids` in `color`, solid and from both sides. */
    async highlight(ids, color) {
      await model.highlight(ids, {
        color,
        renderedFaces: RenderedFaces.TWO,
        opacity: 1,
        transparent: false,
      });
    },

    async resetHighlight() {
      await model.resetHighlight();
    },

    /**
     * The properties pane's JSON (./props.js describe) for each of `ids`, in
     * their order. An item fragments knows nothing about has an empty category.
     */
    async items(ids) {
      const data = await model.getItemsData(ids, ITEM_QUERY);
      return ids.map((id, i) => describe(data[i] ?? {}, id));
    },

    /** Shows everything except `hidden` (a Set of local ids). Hidden items are not picked either. */
    async setHidden(hidden) {
      await model.resetVisible();
      if (hidden.size > 0) {
        await model.setVisible([...hidden], false);
      }
    },

    /**
     * The IFC classes that have drawn items, for the filter. Fragments lists
     * type objects and property sets as categories too, so the categories are
     * narrowed to the items with geometry (BESLUT 15).
     */
    async classes() {
      return drawnClasses(await model.getItemsOfCategories([/.*/]), await model.getItemsIdsWithGeometry());
    },
  };
}
