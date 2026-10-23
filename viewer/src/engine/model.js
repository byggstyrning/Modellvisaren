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

/** How far a tint moves each material's colour toward it: the look operan-pulse-portal's discipline tint had. */
export const TINT_STRENGTH = 0.35;

/**
 * `{ modelId, object, box, raycast, select, unselect, items, setHidden, classes, ... }`
 * around the fragments model `model`, drawn by `engine` (./index.js).
 */
export function wrapModel(model, engine) {
  /** `{ colour: THREE.Color, strength }` while the model is tinted. */
  let tint = null;
  /** The items with geometry, read once (they never change for a loaded model). */
  let drawn = null;
  const drawnIds = async () => {
    drawn ??= await model.getItemsIdsWithGeometry();
    return drawn;
  };

  /**
   * Tints `localIds` (every drawn item when omitted): each material's OWN
   * colour moved `strength` of the way toward the tint, so walls, glass and
   * steel stay apart. Through fragments' per-model colour (setColor), not the
   * materials: fragments shares materials between models, and tinting a
   * material tinted every model that used it (operan-pulse-portal,
   * viewer-tint.ts).
   */
  async function applyTint(localIds) {
    if (!tint) {
      return;
    }
    const ids = localIds ?? await drawnIds();
    if (ids.length === 0) {
      return;
    }
    for (const { definition, localIds: group } of await model.getItemsMaterialDefinition(ids)) {
      // The colour comes from the fragments worker as a structured-cloned
      // THREE.Color: `isColor` and r/g/b (linear) survive the copy, its
      // methods do not, so it is read by its fields.
      const own = definition?.color;
      const colour = typeof own?.r === "number"
        ? new THREE.Color().setRGB(own.r, own.g, own.b)
        : new THREE.Color(0.8, 0.8, 0.8);
      await model.setColor(group, colour.lerp(tint.colour, tint.strength));
    }
  }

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

    /** Draws the item `localId` as selected: in `color`, solid and from both sides. */
    async select(localId, color) {
      await model.highlight([localId], {
        color,
        renderedFaces: RenderedFaces.TWO,
        opacity: 1,
        transparent: false,
      });
    },

    /**
     * The item `localId` drawn as it was before it was selected - tinted, when
     * the model is. Only that item: a reset of the whole model would take the
     * tint off everything.
     */
    async unselect(localId) {
      await model.resetHighlight([localId]);
      await applyTint([localId]);
    },

    /** Shows the whole model, or hides it (and it is not picked while hidden). */
    setShown(on) {
      model.object.visible = on;
    },
    get shown() {
      return model.object.visible;
    },

    /** Tints the model toward `colour` (any THREE.Color input), or takes the tint off (null). */
    async setTint(colour, strength = TINT_STRENGTH) {
      if (tint) {
        await model.resetColor(await drawnIds());
      }
      tint = colour === null || colour === undefined ? null : { colour: new THREE.Color(colour), strength };
      await applyTint();
    },

    /** The colours the items `localIds` are drawn in now, for the bench. */
    async coloursOf(localIds) {
      // Structured-cloned colours, read by their fields (see applyTint).
      return (await model.getHighlight(localIds)).map((definition) => {
        const c = definition?.color;
        return typeof c?.r === "number" ? new THREE.Color().setRGB(c.r, c.g, c.b).getHexString() : null;
      });
    },

    /** The local ids of `guids` in this model, null for each it does not hold. */
    localIdsOf(guids) {
      return model.getLocalIdsByGuids(guids);
    },

    /** The box around the items `localIds`, in the scene. */
    boxOf(localIds) {
      return model.getMergedBox(localIds);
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
