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
import { cssColour } from "./colour.js";
import { ASSOCIATION_QUERY, ITEM_QUERY, associationIds, associationNode, describe } from "./props.js";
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

  /** What setHidden has hidden, as local ids. */
  let hiddenNow = new Set();
  /** The host's colours (viewer.setGuidColours): localId -> { colour: THREE.Color, opacity }. */
  let painted = new Map();
  /** A solid colour over an item: a host's meaning, so its material's own transparency does not count. */
  const solid = (color, opacity = 1) => ({ color, renderedFaces: RenderedFaces.TWO, opacity, transparent: opacity < 1 });

  /**
   * What is on `localIds` taken off, and fragments updated before anything new goes on: with a highlight straight after
   * the reset its worker answers the new colour, but on a real model (A1-400's rooms, 2026-11-03) a mesh could keep
   * the old one until it was reset and updated alone.
   */
  async function clearHighlight(localIds) {
    await model.resetHighlight(localIds);
    await engine.update();
  }

  /** The host's colours on `localIds` (every painted item when omitted), one highlight call per colour. */
  async function applyPainted(localIds) {
    const byColour = new Map();
    for (const id of localIds ?? painted.keys()) {
      const look = painted.get(id);
      if (look) {
        byColour.set(look, [...(byColour.get(look) ?? []), id]);
      }
    }
    if (byColour.size === 0) {
      return;
    }
    // Over a tint too: a highlight does not replace what is already on the item.
    await clearHighlight([...byColour.values()].flat());
    for (const [look, ids] of byColour) {
      await model.highlight(ids, solid(look.colour, look.opacity));
    }
  }

  /**
   * Where every item stands in the building, read once from the model's
   * spatial structure: `{ where, names }`, `where` an item's local id ->
   * `{ storey, building }` (the local ids of the IfcBuildingStorey and the
   * IfcBuilding it is in, null where it is in none) and `names` those ids'
   * Name.
   *
   * Fragments holds the structure as a tree in which a level of classes (a
   * node with a category and no id) alternates with a level of items (an id
   * and no category): the project at the top, then its site, the building, the
   * storeys, what stands on a storey, and under a room or a stair what stands
   * in the room or is a part of the stair. So an item's storey is the nearest
   * item above it that is listed under IFCBUILDINGSTOREY. Seen in an SBUF
   * Revit export: every one of 6 052 drawn elements is in the tree, and it is
   * read in 5 ms.
   */
  /**
   * What has been read of the model's classification references, materials and
   * groups, by local id (props.js associationNode): each is read once, however
   * many elements have it, and what it leads on to (a layer set's layers,
   * their materials) a few steps down.
   */
  const associations = new Map();
  async function readAssociations(ids) {
    let wanted = [...new Set(ids)].filter((id) => !associations.has(id));
    for (let step = 0; step < 8 && wanted.length > 0; step++) {
      const data = await model.getItemsData(wanted, ASSOCIATION_QUERY);
      const read = data.map((item, i) => [typeof item?._localId?.value === "number" ? item._localId.value : wanted[i], associationNode(item)]);
      // An item that is asked for together with one that leads to it comes back WITHOUT what it leads on to
      // itself (fragments 3.4.8: a wall's layer set, asked for beside its layer set usage, had no layers; asked
      // for alone it has them). So what another answer of this round points at is not kept: it is asked for again.
      const pointedAt = new Set(read.flatMap(([, node]) => node.children));
      const next = new Set();
      for (const [id, node] of read) {
        if (pointedAt.has(id)) {
          next.add(id);
          continue;
        }
        associations.set(id, node);
        for (const child of node.children) {
          next.add(child);
        }
      }
      for (const id of pointedAt) {
        next.add(id);
      }
      // One that was asked for and not answered at all is not asked for again.
      const answered = new Set(read.map(([id]) => id));
      for (const id of wanted) {
        if (!answered.has(id)) {
          associations.set(id, associationNode(null));
        }
      }
      wanted = [...next].filter((id) => !associations.has(id));
    }
  }

  let places = null;
  async function readPlaces() {
    const where = new Map();
    const containers = new Set();
    const walk = (node, listedUnder, storey, building) => {
      const isItem = node.localId !== null && node.localId !== undefined;
      let ownStorey = storey;
      let ownBuilding = building;
      if (isItem) {
        if (listedUnder === "IFCBUILDINGSTOREY") {
          ownStorey = node.localId;
          containers.add(ownStorey);
        } else if (listedUnder === "IFCBUILDING") {
          ownBuilding = node.localId;
          containers.add(ownBuilding);
        }
        where.set(node.localId, { storey: ownStorey, building: ownBuilding });
      }
      const under = isItem ? listedUnder : String(node.category ?? "").toUpperCase();
      for (const child of node.children ?? []) {
        walk(child, under, ownStorey, ownBuilding);
      }
    };
    try {
      walk(await model.getSpatialStructure(), "", null, null);
    } catch (error) {
      // A model without one, or one fragments will not hand over: nothing stands anywhere.
      console.warn("spatial structure", error);
    }
    const ids = [...containers];
    const names = new Map();
    if (ids.length > 0) {
      const data = await model.getItemsData(ids, { attributesDefault: false, attributes: ["Name"], relationsDefault: { attributes: false, relations: false } });
      ids.forEach((id, i) => {
        const value = data[i]?.Name?.value;
        names.set(id, value === undefined || value === null ? "" : String(value));
      });
    }
    return { where, names };
  }

  return {
    /** fragments' own FragmentsModel, for a host's queries beyond this wrapper (getFragmentsModel). */
    raw: model,
    /** Unique per open: the same file may be open twice from two folders. */
    modelId: model.modelId,
    /** The model's three.js root, where fragments placed it (autoCoordinate moves all but the first). */
    object: model.object,
    /** Its box in the scene, read through matrixWorld: known before every tile has streamed in. */
    get box() {
      return model.box;
    },
    /**
     * Fragments is still at work on it: not set up yet, a view update in its worker, or tile
     * requests not yet answered (FragmentsModel.isBusy, @thatopen/fragments 3.4.8).
     */
    get busy() {
      return Boolean(model.isBusy);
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

    /**
     * The first surface along a ray from `origin` in `direction` (THREE.Vector3,
     * unit): `{ point, distance }`, or null. For Titta runt: what is straight
     * ahead of the camera, for the orbit point on going back to Orbit.
     * Fragments raycasts only from a camera through a point on the canvas,
     * so a narrow camera is put at `origin` looking along the ray, and its
     * middle is the point asked about.
     */
    async raycastAlong(origin, direction) {
      const rect = engine.canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        return null;
      }
      const camera = new THREE.PerspectiveCamera(1, rect.width / rect.height, 0.01, 1e7);
      camera.position.copy(origin);
      // Straight up or down, the scene's up is along the ray and lookAt has no roll to go by.
      camera.up.set(0, 1, 0);
      if (Math.abs(direction.y) > 0.999) {
        camera.up.set(0, 0, -1);
      }
      camera.lookAt(origin.clone().add(direction));
      camera.updateMatrixWorld(true);
      camera.updateProjectionMatrix();
      const hit = await model.raycast({
        camera,
        mouse: new THREE.Vector2(rect.left + rect.width / 2, rect.top + rect.height / 2),
        dom: engine.canvas,
      });
      return hit?.point ? { point: hit.point, distance: hit.point.distanceTo(origin) } : null;
    },

    /** Draws the item `localId` as selected: in `color`, solid and from both sides. */
    async select(localId, color) {
      // A highlight does not replace what is already on the item (lib-guid-colours); unselect puts that back.
      await clearHighlight([localId]);
      await model.highlight([localId], solid(color));
    },

    /**
     * The item `localId` drawn as it was before it was selected - tinted when
     * the model is, in the host's colour when it has one. Only that item: a reset
     * of the whole model would take the others' off.
     */
    async unselect(localId) {
      await clearHighlight([localId]);
      await applyTint([localId]);
      await applyPainted([localId]);
    },

    /**
     * The host's colours, replacing the last ones: `[{ ids, colour }]`, a colour
     * being any THREE.Color input. What they leave goes back to its own colour,
     * or to the tint. Only what changes is touched, and no frame shows it half
     * done: a room whose colour stays must not blink because another's changed.
     * The items that changed, as a Set.
     */
    async paint(groups) {
      const next = new Map();
      for (const { ids, colour, opacity = 1 } of groups) {
        const shared = { colour: cssColour(colour), opacity };
        for (const id of ids) {
          next.set(id, shared);
        }
      }
      const left = [...painted.keys()].filter((id) => !next.has(id));
      const same = (a, b) => a && a.opacity === b.opacity && a.colour.equals(b.colour);
      const changed = [...next.keys()].filter((id) => !same(painted.get(id), next.get(id)));
      painted = next;
      if (left.length > 0 || changed.length > 0) {
        await engine.whole(async () => {
          if (left.length > 0) {
            await clearHighlight(left);
            await applyTint(left);
          }
          await applyPainted(changed);
          await engine.update();
        });
      }
      return new Set([...left, ...changed]);
    },

    /**
     * Where the IFC's own coordinates are in the scene: a THREE.Matrix4 taking a
     * point of the IFC (metres, already Y up: x, z, -y) to the scene - the
     * model's place (autoCoordinate) times web-ifc's coordination matrix, which
     * fragments keeps with the model. What a point cloud in the project's
     * coordinates is placed by (src/pointcloud/clouds.js).
     */
    async frame() {
      const coordination = await model.getCoordinationMatrix();
      model.object.updateMatrixWorld(true);
      return model.object.matrixWorld.clone().multiply(coordination);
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
      tint = colour === null || colour === undefined ? null : { colour: cssColour(colour), strength };
      await applyTint();
      await applyPainted();
    },

    /** The items with geometry. */
    drawnIds,

    /** Which of `localIds` are shown, in their order, for the bench. */
    visibleOf(localIds) {
      return model.getVisible(localIds);
    },

    /**
     * Where the items `localIds` stand in the building, in their order:
     * `[{ storey, building }]`, the Name of the IfcBuildingStorey and of the
     * IfcBuilding each is in, "" where the model puts it in none.
     */
    async placesOf(localIds) {
      places ??= readPlaces();
      const { where, names } = await places;
      return localIds.map((id) => {
        const at = where.get(id);
        return { storey: names.get(at?.storey) ?? "", building: names.get(at?.building) ?? "" };
      });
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

    /** The items' meshes (fragments' MeshData), one flat list, and the model's place in the scene. */
    async geometryOf(localIds) {
      model.object.updateMatrixWorld(true);
      return { parts: (await model.getItemsGeometry(localIds)).flat(), world: model.object.matrixWorld };
    },

    /** Each item's own box, in the scene, in the order of `localIds`: one call for them all. */
    boxesOf(localIds) {
      return model.getBoxes(localIds);
    },

    /**
     * The named attributes of each of `localIds`, and its GlobalId, without its
     * property sets: `[{ guid, values: { name: text } }]`, in their order. For
     * reading one attribute of every element of a model (its Tag), which
     * through `items` would read every set of every element.
     */
    async attributesOf(localIds, names) {
      const [data, guids] = await Promise.all([
        model.getItemsData(localIds, { attributesDefault: false, attributes: names, relationsDefault: { attributes: false, relations: false } }),
        model.getGuidsByLocalIds(localIds),
      ]);
      return localIds.map((id, i) => {
        const values = {};
        for (const name of names) {
          const value = data[i]?.[name]?.value;
          if (value !== undefined && value !== null) {
            values[name] = String(value);
          }
        }
        return { guid: guids[i] ?? "", values };
      });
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
      await readAssociations(data.flatMap((item) => associationIds(item)));
      return ids.map((id, i) => describe(data[i] ?? {}, id, associations));
    },

    /** What fragments itself gives for `ids`, before `describe`: for the bench, and for seeing what a model holds. */
    /** What has been read of classifications, materials and groups so far, by local id: for the bench. */
    get associations() {
      return associations;
    },
    rawItems(ids, query = ITEM_QUERY) {
      return model.getItemsData(ids, query);
    },

    /** Shows everything except `hidden` (a Set of local ids). Hidden items are not picked either. */
    /**
     * `holdFrames: false` is for a model that is opening: the two calls are still made with no
     * frame between them, but the view update after them - which, as the model opens, is the
     * whole model streaming in - is waited for with frames going on. Held, no frame is drawn
     * until fragments has sent and built every tile, so all of it sits in the page at once with
     * its GPU copy on top; drawn as it comes, the tiles go to the GPU as they arrive, the way
     * they do while the camera moves (engine/index.js, keepDraining).
     */
    async setHidden(hidden, { holdFrames = true } = {}) {
      // Only what changes: showing everything first would show it, between the two calls.
      const show = [...hiddenNow].filter((id) => !hidden.has(id));
      const hide = [...hidden].filter((id) => !hiddenNow.has(id));
      hiddenNow = new Set(hidden);
      if (show.length > 0 || hide.length > 0) {
        await engine.whole(async () => {
          if (show.length > 0) {
            await model.setVisible(show, true);
          }
          if (hide.length > 0) {
            await model.setVisible(hide, false);
          }
          if (holdFrames) {
            await engine.update();
          }
        });
        if (!holdFrames) {
          await engine.update();
        }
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
