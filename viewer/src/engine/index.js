/**
 * The engine: everything the viewer asks of That Open (`@thatopen/components`,
 * `@thatopen/fragments`) and camera-controls, behind one small face.
 *
 * WHY a face of our own: That Open releases often, and the viewer leans on
 * several of its behaviours that are not obvious (UPGRADING.md lists them).
 * With every call in src/engine/, an upgrade touches these files only, and the
 * canary checks (test/canary/run.mjs) say which behaviour moved. The rest of
 * the viewer - the section tool, the filter, the annotations, the messages -
 * talks to `createEngine` and `wrapModel` (./model.js) and imports nothing from
 * That Open. three.js itself is used freely: it is the scene everything is
 * drawn in, and its version is the one components asks for.
 *
 * The conversion side, which runs in a worker of its own, is ./convert.js.
 */

import * as THREE from "three";
import * as OBC from "@thatopen/components";
import * as OBF from "@thatopen/components-front";
import { LodMode } from "@thatopen/fragments";
import CameraControls from "camera-controls";
import { capMaterial } from "./caps.js";
import { wrapModel } from "./model.js";

/** The colour of the elements' edges. */
const EDGE_COLOUR = 0x262626;

/**
 * Sets up the scene, camera, renderer and fragments in `container`.
 *
 * `assets` is the absolute URL of the folder that holds fragments' worker
 * (fragments-worker.mjs) and web-ifc's WASM: NOT FragmentsManager.getWorker()
 * or autoSetWasm, which fetch them from unpkg.com, and the viewer is offline
 * by design (BESLUT 5).
 *
 * `edges` draws every element's outline (components-front's postproduction,
 * the "pen"): slabs, beams and the faces of a wall read apart instead of
 * running into one grey. BESLUT 19.
 */
export function createEngine(container, { assets, edges = true }) {
  const components = new OBC.Components();
  const world = components.get(OBC.Worlds).create();
  world.scene = new OBC.SimpleScene(components);
  // components-front's renderer, with or without its postproduction: one
  // renderer class, so the edges are a switch and not a second code path.
  world.renderer = new OBF.PostproductionRenderer(components, container);
  world.camera = new OBC.SimpleCamera(components);
  world.scene.setup();
  // No background of its own: the renderer is transparent and the host's theme
  // shows through, so the view follows light and dark without a colour here.
  world.scene.three.background = null;
  components.init();

  const { controls } = world.camera;
  const canvas = world.renderer.three.domElement;

  /**
   * ON DEMAND: a frame is drawn when something changed, never on its own. The
   * default renders the whole scene sixty times a second while nothing moves,
   * which on a laptop is the fan and the battery for no picture. So the
   * renderer is MANUAL and every change asks for a frame (requestRender): the
   * camera moving, the view resizing, fragments finishing a view update
   * (geometry streamed in, a highlight, what is hidden), and the viewer's own
   * drawing. While the camera moves, components-front draws without the edges,
   * and draws them once it has rested 50 ms (turnOffOnManualMode).
   */
  const renderer = world.renderer;
  renderer.mode = OBC.RendererMode.MANUAL;
  const requestRender = () => {
    renderer.needsUpdate = true;
  };
  const { postproduction } = renderer;
  // ENABLED FIRST: the composer is made when postproduction is enabled, and a
  // style set before it exists is dropped without a word - the edges never
  // showed (2026-10-23). The style set here is also the one the renderer goes
  // back to when the camera rests.
  postproduction.enabled = true;
  postproduction.style = OBF.PostproductionAspect.COLOR_PEN;
  // A dark pen. components-front's own is mid-grey (#888), which on the grey
  // most models are drawn in hardly shows. Measured on an 8.6 MB model at
  // 1024 x 768: 0.1 ms a frame plain, 0.2 ms with the pen. Its ambient
  // occlusion (COLOR_PEN_SHADOWS) took 31 ms for no visible gain: not used.
  postproduction.edgesPass.color.set(EDGE_COLOUR);
  renderer.manualDefaultStyle = OBF.PostproductionAspect.COLOR;
  postproduction.enabled = edges;
  controls.addEventListener("update", requestRender);
  renderer.onResize.add(requestRender);

  /**
   * THE OVERLAY: a scene of the viewer's own tools (the cut's outline and
   * arrow), drawn on top after every frame, after the edges. Through
   * components-front's postproduction a translucent tool lost its blending
   * and every line took the pen's colour. Drawn after it, its colours are its
   * own. A frame is drawn in two places: the renderer's update (plain or with
   * the postproduction) and, 50 ms after the camera rests, postproduction.update
   * on its own - so the overlay follows both, once each.
   */
  const overlay = new THREE.Scene();
  let inUpdate = false;
  const drawOverlay = () => {
    if (!overlay.children.some((child) => child.visible)) {
      return;
    }
    const three = renderer.three;
    const autoClear = three.autoClear;
    three.autoClear = false;
    three.setRenderTarget(null);
    three.clearDepth();
    three.render(overlay, world.camera.three);
    three.autoClear = autoClear;
    overlayFrames++;
  };
  let overlayFrames = 0;
  renderer.onBeforeUpdate.add(() => {
    inUpdate = true;
  });
  renderer.onAfterUpdate.add(() => {
    inUpdate = false;
    drawOverlay();
  });
  /** LOD meshes on screen (fragments' stand-ins for small items), for the bench. */
  const lodTiles = () => {
    let count = 0;
    for (const [, model] of fragments.core.models.list) {
      for (const [, tile] of model.tiles) {
        if ("isLODGeometry" in tile.geometry && tile.visible && tile.geometry.instanceCount > 0) {
          count++;
        }
      }
    }
    return count;
  };
  /** Frames drawn with the edges, for the bench. */
  let edgeFrames = 0;
  let destroyed = false;
  const postproductionUpdate = postproduction.update.bind(postproduction);
  postproduction.update = () => {
    // The resting frame comes from components-front's timer, which outlives a
    // destroy(): drawn then, into a disposed world, it threw "No scene
    // initialized!" (2026-10-23, the library canary).
    if (destroyed) {
      return;
    }
    postproductionUpdate();
    if (postproduction.enabled && postproduction.style === OBF.PostproductionAspect.COLOR_PEN) {
      edgeFrames++;
    }
    if (!inUpdate) {
      drawOverlay();
    }
  };

  /**
   * Objects drawn IN the model but not through the edge pass: the
   * annotations' text and lines, which the pen otherwise drew over in its own
   * colour. components-front's excluded-objects pass draws them with their own
   * materials and the model's depth, so a wall still hides a label behind it.
   * The pass is on only while something is excluded: it renders the scene once
   * more.
   */
  const plain = new Set();
  function drawPlain(object) {
    const materials = new Set();
    object.traverse((child) => {
      for (const material of [].concat(child.material ?? [])) {
        materials.add(material);
      }
    });
    for (const material of materials) {
      postproduction.excludedObjectsPass.addExcludedMaterial(material);
      plain.add(material);
    }
    postproduction.excludedObjectsEnabled = plain.size > 0;
    requestRender();
    return () => {
      for (const material of materials) {
        postproduction.excludedObjectsPass.removeExcludedMaterial(material);
        plain.delete(material);
      }
      postproduction.excludedObjectsEnabled = plain.size > 0;
      requestRender();
    };
  }

  /**
   * The light. components' scene comes with an ambient light and a fixed
   * directional one, both strong: every face got nearly the same light and the
   * model read as one flat grey. Instead, a sky light from above with a darker
   * ground (tops bright, undersides darker) and a key light from just above
   * and beside the camera wherever it is, so the faces turned to the viewer
   * stand out from those turned away, from every side.
   */
  for (const light of world.scene.three.children.filter((child) => child.isLight)) {
    world.scene.three.remove(light);
  }
  const sky = new THREE.HemisphereLight(0xffffff, 0x8c8c8c, 1.9);
  const key = new THREE.DirectionalLight(0xffffff, 1.1);
  world.scene.three.add(sky, key, key.target);
  const target = new THREE.Vector3();
  const aimKey = () => {
    controls.getTarget(target);
    const camera = world.camera.three;
    // Up and to the left of the line of sight, at the camera's distance.
    const offset = new THREE.Vector3(-0.35, 0.6, 0).applyQuaternion(camera.quaternion)
      .multiplyScalar(camera.position.distanceTo(target));
    key.position.copy(camera.position).add(offset);
    key.target.position.copy(target);
  };
  controls.addEventListener("update", aimKey);
  aimKey();

  // Left orbits, right pans, wheel zooms (camera-controls' defaults), and the
  // MIDDLE button pans too, the way Revit, Navisworks and Solibri do. The
  // default for the middle button is a dolly, which nobody reaches for.
  controls.mouseButtons.middle = CameraControls.ACTION.TRUCK;
  // Without this the page scrolls itself on a middle press in some hosts, and
  // a middle click on a link-less page still gets the autoscroll cursor.
  container.addEventListener("mousedown", (event) => {
    if (event.button === 1) {
      event.preventDefault();
    }
  });

  // No grid. components' grid drawn through the edge pass came out as thick
  // white lines fading into a grey haze, and excluding it from the pass did
  // not mend it (2026-10-23); without edges it was noise under the model. The
  // host's background is the ground.

  const fragments = components.get(OBC.FragmentsManager);
  fragments.init(new URL("fragments-worker.mjs", assets).href);
  /** Redraws what fragments shows (a frame follows when its view update is done). */
  const update = () => {
    requestRender();
    return fragments.core.update(true);
  };
  // Fragments streams geometry as the camera moves; without these the model
  // loads and never appears.
  controls.addEventListener("rest", update);
  world.onCameraChanged.add(update);

  // A cut fills the solids it goes through (./caps.js). Every material
  // fragments makes passes through this list, highlights included, so hooking
  // it before the first model loads catches them all.
  let capped = 0;
  fragments.core.models.materials.list.onItemSet.add(({ value }) => {
    capped += capMaterial(value, THREE.DoubleSide) ? 1 : 0;
  });

  // IfcLoader does not convert any more (./convert.js does, in a worker), but
  // its settings are the reference: the worker is handed its web-ifc settings
  // so a model converts exactly as IfcLoader would convert it.
  const loader = components.get(OBC.IfcLoader);
  const ready = loader.setup({
    // The WASM sits in `assets`. autoSetWasm points at a CDN.
    autoSetWasm: false,
    wasm: { path: assets, absolute: true },
  });

  /** A fit asked for while the view had no size, done when it gets one. */
  let pendingFit = null;

  /**
   * Frames `box`. Zooming out stops at twenty model radii, and the orbit point
   * is fenced in to the box with room to spare: a distance limit ALONE does
   * nothing, because components turns on camera-controls' infinityDolly,
   * which at the limit pushes the orbit point outward instead of stopping (40
   * wheel notches put the camera 10^14 m away, 2026-10-01). Zooming IN through
   * the model still works.
   *
   * The camera move is NOT awaited. camera-controls settles its promise on an
   * animation frame, and a page that is not on screen (a minimised window, a
   * hidden pane) gets none: awaited, an open hung here (2026-10-01).
   *
   * A view with NO SIZE (the same minimised window, or a pane not laid out yet)
   * has no aspect ratio: the camera's is 0/0, and a fit then left the camera at
   * NaN for good - an empty view until F was pressed (2026-10-23). So the fit
   * waits for the view to get a size (canary check fit-in-zero-size-view).
   */
  function fit(box, smooth = true) {
    if (box.isEmpty()) {
      return;
    }
    if (canvas.clientWidth === 0 || canvas.clientHeight === 0 || !Number.isFinite(world.camera.three.aspect)) {
      pendingFit = box.clone();
      return;
    }
    pendingFit = null;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    controls.maxDistance = Math.max(sphere.radius * 20, 50);
    controls.setBoundary(box.clone().expandByScalar(sphere.radius * 2));
    controls.fitToSphere(sphere, smooth).catch((error) => console.warn("fit", error));
    update();
  }

  // The renderer hears of a new size before the camera does (each has a
  // ResizeObserver of its own), so the camera's aspect is brought up to date
  // here first; fitting on the old one is what left NaN.
  world.renderer.onResize.add((size) => {
    if (pendingFit && size.x > 0 && size.y > 0) {
      world.camera.updateAspect();
      fit(pendingFit, false);
    }
  });

  const engine = {
    /** Settles once web-ifc's settings are known (the WASM path is set). */
    ready,
    /** The three.js scene: what the viewer draws of its own (the cut, the annotations) goes here. */
    scene: world.scene.three,
    /** The three.js camera; it changes as the user orbits. */
    get camera() {
      return world.camera.three;
    },
    /** The canvas the view is drawn on. */
    canvas,

    /** IfcLoader's web-ifc settings (COORDINATE_TO_ORIGIN and the rest), for the conversion worker. */
    webIfcSettings: () => ({ ...loader.settings.webIfc }),

    /**
     * Loads a converted model's bytes and puts it on screen, in the first
     * model's coordinates (autoCoordinate). The bytes are COPIED: fragments
     * transfers the buffer it is given to its worker, leaving the caller's
     * array empty, and the caller keeps it for the cache (without the copy the
     * cache stored 0 bytes and every open converted again, 1.37 GB model).
     */
    async load(bytes, modelId) {
      fragments.core.settings.autoCoordinate = true;
      const model = await fragments.core.load(bytes.slice(), { modelId });
      // Fragments MOVES a second model into the first one's coordinates; its
      // box is read through matrixWorld, which no render has updated yet.
      model.object.updateMatrixWorld(true);
      // A view update done (tiles streamed in, a highlight, a visibility
      // change) is a picture changed: on demand, it asks for a frame.
      model.onViewUpdated.add(requestRender);
      model.useCamera(world.camera.three);
      // FULL GEOMETRY, NEVER LOD BOXES. In DEFAULT fragments draws an item
      // under 2 m that is under ~16 px on screen as a wire box (LodMaterial),
      // decided when the view refreshes - when the camera rests. A drawing
      // placed in the model (text and hatch as small face sets, S2-400-6-000-12)
      // then turned into boxes and orange-and-white noise the moment the camera
      // stopped, and the pen skips LOD meshes. ALL_GEOMETRY still culls what is
      // out of view or too small to see; it only drops the boxes.
      await model.setLodMode(LodMode.ALL_GEOMETRY);
      // The cut has to reach the worker too: it culls and RAYCASTS with the
      // planes it is given here, and without them a click lands on what is
      // cut away.
      model.getClippingPlanesEvent = () => world.renderer.clippingPlanes.slice();
      world.scene.three.add(model.object);
      return wrapModel(model, engine);
    },

    /** Takes a model off the screen and out of the fragments worker. */
    async dispose(model) {
      world.scene.three.remove(model.object);
      await fragments.core.disposeModel(model.modelId);
    },

    /** Redraws what fragments shows: after a highlight, a visibility change, a cut. */
    update,
    /**
     * Brings `box` into view (a few elements, say), from where the camera
     * looks now. Unlike fit, it leaves the zoom limits and the orbit fence
     * as the models set them.
     */
    frame(box, smooth = true) {
      if (box.isEmpty()) {
        return;
      }
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      // A single bolt is a sphere of centimetres: give it room on screen.
      sphere.radius = Math.max(sphere.radius, 1);
      controls.fitToSphere(sphere, smooth).catch((error) => console.warn("frame", error));
      update();
    },
    /** Asks for a frame after the viewer changed something it draws itself (the cut, a label's colour). */
    requestRender,
    /** The viewer's tools, drawn on top of the model after the edges (the cut's outline and arrow). */
    overlay,
    /** Draws `object` in the model without the edge pass; returns the function that undoes it. */
    drawPlain,
    /** What has been drawn so far, for the bench: frames, of them with the edges, overlays, and materials kept out of the pen. */
    renderStats: () => ({
      frames: renderer.three.info.render.frame,
      edgeFrames,
      overlayFrames,
      plain: plain.size,
      lodTiles: lodTiles(),
    }),
    fit,
    /** Puts the camera at `eye` looking at `target`, at once. */
    lookAt(eye, target) {
      controls.setLookAt(...eye, ...target, false);
    },

    /** Cuts the view with `plane` (a THREE.Plane, kept and followed as it moves), or stops cutting (null). */
    setCut(plane, on) {
      world.renderer.setPlane(on, plane);
    },
    /** The planes the view is cut by now. */
    clippingPlanes: () => world.renderer.clippingPlanes,

    /** Calls `listener` on every camera move, as it happens. */
    onCameraMove(listener) {
      controls.addEventListener("update", listener);
    },
    /** Lets the mouse orbit, pan and zoom, or not (while the cut's arrow is dragged). */
    setCameraEnabled(on) {
      controls.enabled = on;
    },
    /** Where the camera is, for the bench. */
    cameraState: () => ({
      position: world.camera.three.position.toArray(),
      distance: controls.distance,
      maxDistance: controls.maxDistance,
    }),

    /**
     * Draws the elements' edges, or not. By the style as well as `enabled`:
     * components-front switches `enabled` off and back on around every frame
     * drawn while the camera moves, so `enabled` alone would come back.
     */
    setEdges(on) {
      postproduction.enabled = true;
      postproduction.style = on ? OBF.PostproductionAspect.COLOR_PEN : OBF.PostproductionAspect.COLOR;
      postproduction.enabled = on;
      requestRender();
    },

    /** How many fragments materials have a section cap, for the bench. */
    capped: () => capped,

    /** Lets go of the renderer, the WebGL context and the fragments worker. */
    destroy() {
      destroyed = true;
      // components-front's resting-frame timer (manual mode) also switches the
      // postproduction back on, which in a disposed world throws "No scene
      // initialized!". It is stopped first; `_timeout` is its own field, and
      // the library canary lib-offline-and-clean fails if it is renamed.
      renderer.turnOffOnManualMode = false;
      clearTimeout(renderer._timeout);
      components.dispose();
    },
  };
  return engine;
}
