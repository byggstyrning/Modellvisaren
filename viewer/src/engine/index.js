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
import { LodMode } from "@thatopen/fragments";
import CameraControls from "camera-controls";
import { capMaterial } from "./caps.js";
import { wrapModel } from "./model.js";
import { LOOK_DISTANCE, polarRange } from "../look.js";

/**
 * Sets up the scene, camera, renderer and fragments in `container`.
 *
 * `assets` is the absolute URL of the folder that holds fragments' worker
 * (fragments-worker.mjs) and web-ifc's WASM: NOT FragmentsManager.getWorker()
 * or autoSetWasm, which fetch them from unpkg.com, and the viewer is offline
 * by design (BESLUT 5).
 *
 * `lowMemory` is for a tablet or phone, where the page is stopped when it uses too much
 * (an iPad 10 with three Operan models, 2026-11-24): the canvas at pixel ratio 1 instead of
 * the screen's 2. Fragments' default LOD was tried with it and made it worse: the same
 * model that opened before was stopped while opening.
 */
export function createEngine(container, { assets, lowMemory = false, tileCacheBytes = 0 }) {
  const components = new OBC.Components();
  const world = components.get(OBC.Worlds).create();
  world.scene = new OBC.SimpleScene(components);
  world.renderer = new OBC.SimpleRenderer(components, container);
  if (lowMemory) {
    // A quarter of the pixels in every buffer the canvas holds (colour, depth, antialiasing).
    world.renderer.three.setPixelRatio(1);
  }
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
   * drawing.
   */
  const renderer = world.renderer;
  renderer.mode = OBC.RendererMode.MANUAL;
  /** While above 0 no frame is asked for: a change in several steps must not show its steps. */
  let holding = 0;
  let wanted = false;
  const requestRender = () => {
    if (holding > 0) {
      wanted = true;
      return;
    }
    renderer.needsUpdate = true;
  };
  /** Runs `work` with no frame drawn until it is done, then one if anything asked for it. */
  const whole = async (work) => {
    // A frame already asked for would otherwise be drawn half way through the change.
    if (holding === 0 && renderer.needsUpdate) {
      renderer.needsUpdate = false;
      wanted = true;
    }
    holding++;
    try {
      return await work();
    } finally {
      holding--;
      if (holding === 0 && wanted) {
        wanted = false;
        requestRender();
      }
    }
  };
  controls.addEventListener("update", requestRender);
  renderer.onResize.add(requestRender);

  /**
   * THE NEAR AND FAR PLANES FOLLOW THE SCENE. components' camera has them at 1 m
   * and 1000 m for good: a point cloud of a site wider than ~330 m was cut off
   * at its far side, and inside a scanned room everything within a metre of the
   * eye was cut away. Before every frame: far beyond the farthest corner of
   * what is open, near 0.1 m with the eye in or right by it, else up to 1 m.
   */
  let sceneBox = () => null;
  const corner = new THREE.Vector3();
  function followScene() {
    const box = sceneBox();
    const camera = world.camera.three;
    if (!box || box.isEmpty() || !camera.isPerspectiveCamera) {
      return;
    }
    const eye = camera.position;
    let farthest = 0;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
      farthest = Math.max(farthest, corner.distanceTo(eye));
    }
    const near = Math.min(1, Math.max(0.1, box.distanceToPoint(eye) * 0.5));
    const far = Math.max(1000, farthest * 1.1);
    if (Math.abs(camera.near - near) > 1e-6 || Math.abs(camera.far - far) > far * 1e-3) {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
  }
  /** Listeners run just before a frame is drawn, once per frame drawn. */
  const beforeFrame = new Set();
  renderer.onBeforeUpdate.add(() => {
    followScene();
    for (const listener of beforeFrame) {
      try {
        listener();
      } catch (error) {
        console.error("before frame", error);
      }
    }
  });

  /**
   * THE OVERLAY: a scene of the viewer's own tools (the cut's outline and
   * arrow), drawn after every frame over a cleared depth buffer, so the model
   * never hides them.
   */
  const overlay = new THREE.Scene();
  let overlayFrames = 0;
  renderer.onAfterUpdate.add(() => {
    if (!overlay.children.some((child) => child.visible)) {
      return;
    }
    const three = renderer.three;
    const autoClear = three.autoClear;
    three.autoClear = false;
    three.clearDepth();
    three.render(overlay, world.camera.three);
    three.autoClear = autoClear;
    overlayFrames++;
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
  /**
   * Fragments' tiles and the bytes of their geometry still held in the page (arrays three.js
   * has not uploaded yet, and the index fragments keeps a copy of), for the bench.
   */
  const tileMemory = () => {
    let tiles = 0;
    let waiting = 0;
    let cpuBytes = 0;
    for (const [, model] of fragments.core.models.list) {
      for (const [, tile] of model.tiles) {
        tiles++;
        const geometry = tile.geometry;
        let held = false;
        for (const attribute of Object.values(geometry.attributes)) {
          if (attribute.array) {
            cpuBytes += attribute.array.byteLength;
            held = true;
          }
        }
        cpuBytes += (geometry.index?.array?.byteLength ?? 0) + (geometry.userData.fullIndex?.byteLength ?? 0);
        waiting += held ? 1 : 0;
      }
    }
    let queued = 0;
    let queuedBytes = 0;
    for (const request of fragments.core.models.requests?.list ?? []) {
      queued++;
      for (const name of ["indices", "positions", "normals", "itemIds", "faceIds"]) {
        queuedBytes += request[name]?.byteLength ?? 0;
      }
    }
    return { tiles, waiting, cpuBytes, queued, queuedBytes };
  };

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

  // No grid: under the model it was noise (2026-10-23). The host's background
  // is the ground.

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
  /**
   * Hands the geometry of tiles just built to the GPU, which is when fragments lets go of the
   * page's copy (keepDraining below). three.js uploads a mesh's buffers the first time it draws
   * it, and only then; a frame on screen would do it, but frames are held back while a model
   * opens (`whole`, the IfcSpaces hidden), and on an iPad a whole frame at full resolution is
   * far too slow to keep pace with the stream anyway.
   *
   * So ONLY the new meshes are drawn, once, into a 1x1 target nobody sees: on a layer of their
   * own (the upload camera sees nothing else), not frustum-culled (a tile off screen must be let
   * go of too: fragments sent it, it is in the cache), with one material that writes nothing
   * (one shader for every pass, not a variant of every model material for the target). Nothing
   * is shown and no frame on screen is drawn or asked for: the picture appears when fragments
   * says the view is done, as before.
   */
  const UPLOAD_LAYER = 31;
  const uploadTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const uploadCamera = new THREE.PerspectiveCamera();
  uploadCamera.layers.set(UPLOAD_LAYER);
  const writeNothing = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false });
  let uploadPasses = 0;
  /**
   * One upload in flight at a time: a fence after each pass, and the next pass waits until the
   * GPU has done the last one. Where WebGL runs in a process of its own (WebKit: the iPad), what
   * the page hands over and the GPU has not taken yet is held in the page; pushing faster than
   * the GPU takes it only moves the pile. Waiting is free - the meshes keep their arrays and go
   * in the next pass. After UPLOAD_WAIT_MS it goes anyway (a context lost never signals).
   */
  const UPLOAD_WAIT_MS = 1000;
  const gl = renderer.three.getContext();
  const fences = typeof gl.fenceSync === "function";
  let inFlight = null;
  let inFlightSince = 0;
  const gpuBusy = () => {
    if (!inFlight) {
      return false;
    }
    if (gl.getSyncParameter(inFlight, gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() - inFlightSince < UPLOAD_WAIT_MS) {
      return true;
    }
    gl.deleteSync(inFlight);
    inFlight = null;
    return false;
  };
  /** Uploads `meshes`, or none while the last pass is in flight. True when they went. */
  const upload = (meshes) => {
    if (meshes.length === 0) {
      return true;
    }
    if (gpuBusy()) {
      return false;
    }
    const scene = world.scene.three;
    const three = renderer.three;
    const culled = meshes.map((mesh) => mesh.frustumCulled);
    for (const mesh of meshes) {
      mesh.layers.enable(UPLOAD_LAYER);
      mesh.frustumCulled = false;
    }
    const previous = three.getRenderTarget();
    const override = scene.overrideMaterial;
    scene.overrideMaterial = writeNothing;
    try {
      three.setRenderTarget(uploadTarget);
      three.render(scene, uploadCamera);
      uploadPasses++;
      if (fences) {
        inFlight = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        inFlightSince = performance.now();
        gl.flush();
      }
    } finally {
      three.setRenderTarget(previous);
      scene.overrideMaterial = override;
      meshes.forEach((mesh, i) => {
        mesh.layers.disable(UPLOAD_LAYER);
        mesh.frustumCulled = culled[i];
      });
    }
    return true;
  };
  keepDraining(fragments.core, upload);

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
    // A fit is an orbit view: it ends a look around (and must, or its distance limits would hold the orbit point at the camera).
    leaveLook(1);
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

  /**
   * LOOKING AROUND (the viewer's "Titta runt", src/look.js), in camera-controls
   * itself rather than beside it: the orbit point is held LOOK_DISTANCE in
   * front of the camera, so a drag turns the view in place, and everything that
   * follows the camera's "update" and "rest" events (fragments streaming, the
   * key light, the cut's arrow, the point clouds, a frame on demand) works as in
   * Orbit.
   *
   * What the mode changes, and puts back on leaving it: the distance limits
   * (held at the camera), infinityDolly OFF - with it, a dolly at the limit
   * pushes the orbit point instead (library thatopen.md, "Camera limits") -
   * turning slower, the pitch kept short of straight up and down, and the wheel
   * and the pan buttons switched off in camera-controls: at a millimetre's
   * distance its own pan and dolly would barely move, so the viewer moves the
   * camera itself (pan, step). The orbit fence (setBoundary) stays: it holds the
   * camera within two model radii of the models.
   *
   * `looking` holds the orbit's settings while looking around, else null.
   */
  let looking = null;
  const navigationListeners = new Set();
  const navigationChanged = () => {
    for (const listener of navigationListeners) {
      try {
        listener(looking ? "look" : "orbit");
      } catch (error) {
        console.error("navigation", error);
      }
    }
  };
  const SETTINGS = ["minDistance", "maxDistance", "infinityDolly", "azimuthRotateSpeed", "polarRotateSpeed", "minPolarAngle", "maxPolarAngle"];

  /** Looks around from `eye` along `direction` (unit): the camera at `eye` stays where it is. */
  function enterLook(eye, direction) {
    if (looking) {
      return;
    }
    looking = Object.fromEntries(SETTINGS.map((name) => [name, controls[name]]));
    looking.mouseButtons = { ...controls.mouseButtons };
    looking.touches = { ...controls.touches };
    const pitch = polarRange();
    Object.assign(controls, {
      minDistance: LOOK_DISTANCE / 2,
      maxDistance: LOOK_DISTANCE * 2,
      infinityDolly: false,
      // Azimuth positive, as in Orbit: with the orbit point in front of the
      // camera a drag right looks right (canary look-mode). Polar NEGATIVE, at
      // the user's word (2026-11-19): a drag up looks down, a drag down looks up.
      azimuthRotateSpeed: 0.5,
      polarRotateSpeed: -0.5,
      minPolarAngle: pitch.min,
      maxPolarAngle: pitch.max,
    });
    Object.assign(controls.mouseButtons, {
      left: CameraControls.ACTION.ROTATE,
      middle: CameraControls.ACTION.NONE,
      right: CameraControls.ACTION.NONE,
      wheel: CameraControls.ACTION.NONE,
    });
    Object.assign(controls.touches, {
      one: CameraControls.ACTION.TOUCH_ROTATE,
      two: CameraControls.ACTION.NONE,
      three: CameraControls.ACTION.NONE,
    });
    const [x, y, z] = eye;
    const [dx, dy, dz] = direction;
    // At once: the camera does not move, only the orbit point comes up to it.
    controls.setLookAt(x, y, z, x + dx * LOOK_DISTANCE, y + dy * LOOK_DISTANCE, z + dz * LOOK_DISTANCE, false)
      .catch((error) => console.warn("look", error));
    update();
    navigationChanged();
  }

  /** Back to Orbit where the camera is, the orbit point `distance` ahead of it. Nothing when not looking around. */
  function leaveLook(distance) {
    if (!looking) {
      return;
    }
    const { position, direction } = view();
    const saved = looking;
    looking = null;
    for (const name of SETTINGS) {
      controls[name] = saved[name];
    }
    Object.assign(controls.mouseButtons, saved.mouseButtons);
    Object.assign(controls.touches, saved.touches);
    const at = position.clone().addScaledVector(direction, distance);
    controls.setLookAt(position.x, position.y, position.z, at.x, at.y, at.z, false);
    update();
    navigationChanged();
  }

  /**
   * Where the camera is headed, as the last move asked: `{ position, target,
   * direction, up }` (THREE.Vector3): the eye, the orbit point, the unit
   * direction from one to the other.
   */
  function view() {
    const position = controls.getPosition(new THREE.Vector3(), true);
    const target = controls.getTarget(new THREE.Vector3(), true);
    const direction = target.clone().sub(position);
    if (direction.lengthSq() < 1e-18) {
      world.camera.three.getWorldDirection(direction);
    }
    direction.normalize();
    // The screen's up in the scene, for a view straight down that has no heading.
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(world.camera.three.quaternion);
    return { position, target, direction, up };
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
     * `{ transfer: true }`: the caller gives the bytes up - no copy, and the
     * array (and the whole buffer under it, a view's included) is left empty.
     * For bytes nobody needs afterwards: a full .frag fewer while it opens.
     */
    async load(bytes, modelId, { transfer = false } = {}) {
      fragments.core.settings.autoCoordinate = true;
      // The camera from the start: fragments warns of a model drawn before it has one, and does not cull it until then.
      const model = await fragments.core.load(transfer ? bytes : bytes.slice(), { modelId, camera: world.camera.three });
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
      // stopped. ALL_GEOMETRY still culls what is
      // out of view or too small to see; it only drops the boxes.
      await model.setLodMode(LodMode.ALL_GEOMETRY);
      if (tileCacheBytes > 0) {
        capTileCache(model, tileCacheBytes);
      }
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
    whole,
    /**
     * Brings `box` into view (a few elements, say), from where the camera
     * looks now. Unlike fit, it leaves the zoom limits and the orbit fence
     * as the models set them.
     */
    frame(box, smooth = true) {
      if (box.isEmpty()) {
        return;
      }
      leaveLook(1);
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      // A single bolt is a sphere of centimetres: give it room on screen.
      sphere.radius = Math.max(sphere.radius, 1);
      controls.fitToSphere(sphere, smooth).catch((error) => console.warn("frame", error));
      update();
    },
    /** Asks for a frame after the viewer changed something it draws itself (the cut, a label's colour). */
    requestRender,
    /** The viewer's tools, drawn on top of the model (the cut's outline and arrow). */
    overlay,
    /**
     * What has been drawn so far, for the bench: frames (the upload passes not counted: nothing
     * is shown by them), overlays, LOD meshes on screen, upload passes, and fragments' tiles with
     * the geometry still held in the page (tileMemory).
     */
    renderStats: () => ({
      frames: renderer.three.info.render.frame - uploadPasses,
      overlayFrames,
      uploadPasses,
      lodTiles: lodTiles(),
      ...tileMemory(),
    }),
    fit,
    /** Puts the camera at `eye` looking at `target`, at once. */
    lookAt(eye, target) {
      leaveLook(1);
      controls.setLookAt(...eye, ...target, false);
    },

    /** "orbit" or "look". */
    get navigation() {
      return looking ? "look" : "orbit";
    },
    /** Calls `listener("orbit" | "look")` when the navigation changes; a fit or a frame ends a look around too. */
    onNavigation(listener) {
      navigationListeners.add(listener);
      return () => navigationListeners.delete(listener);
    },
    enterLook,
    leaveLook,
    view,
    /** Pans while looking around, at once: `right` and `up` metres in the screen's plane (camera-controls' truck). */
    pan(right, up) {
      if (!looking || (!right && !up)) {
        return;
      }
      controls.truck(right, -up, false);
    },
    /**
     * Moves the camera `distance` metres along `along` (unit; the line of sight
     * when omitted) while looking around, smoothly, still looking the same way.
     * The wheel, toward the point under the cursor.
     */
    step(distance, along) {
      if (!looking || !distance) {
        return;
      }
      const { position, direction } = view();
      const way = along ?? direction;
      const eye = position.addScaledVector(way, distance);
      const ahead = eye.clone().addScaledVector(direction, LOOK_DISTANCE);
      controls.setLookAt(eye.x, eye.y, eye.z, ahead.x, ahead.y, ahead.z, true).catch((error) => console.warn("step", error));
      // setLookAt aims the heading at -180°..180° while turning keeps adding to it, whole
      // turns and all: without this the smooth step spun back through every turn made
      // (canary look-mode). It brings the current heading to within half a turn of the end.
      controls.normalizeRotations();
    },

    /** Cuts the view with `plane` (a THREE.Plane, kept and followed as it moves), or stops cutting (null). */
    setCut(plane, on) {
      world.renderer.setPlane(on, plane);
    },
    /** The planes the view is cut by now. */
    clippingPlanes: () => world.renderer.clippingPlanes,

    /**
     * Calls `listener` just before each frame is drawn (and only then: frames
     * are drawn on demand). What it changes is in that frame; a frame it asks
     * for is the next one. The function returned stops it.
     */
    onBeforeFrame(listener) {
      beforeFrame.add(listener);
      return () => beforeFrame.delete(listener);
    },
    /** The box around everything open, read before each frame for the near and far planes. */
    setSceneBox(provider) {
      sceneBox = provider;
    },
    /** The size of the drawing buffer in device pixels. */
    drawingSize: () => renderer.three.getDrawingBufferSize(new THREE.Vector2()),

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
      infinityDolly: controls.infinityDolly,
      // camera-controls' heading, unwrapped: turning adds to it, whole turns and all.
      azimuth: controls.azimuthAngle,
    }),

    /** How many fragments materials have a section cap, for the bench. */
    capped: () => capped,

    /** Lets go of the renderer, the WebGL context and the fragments worker. */
    destroy() {
      components.dispose();
    },
  };
  return engine;
}

/**
 * Builds streamed tiles AS THEY ARRIVE, also while a forced update waits, and has their geometry
 * uploaded at once, so a model's geometry never piles up in the page.
 *
 * The worker sends tiles in small batches (meshConnectionRate), and the page queues them
 * (core.models.requests). Fragments turns the queue into meshes a few milliseconds at a time
 * (core.models.update(), MeshManager.updateThreshold) on its own update loop - but a FORCED update,
 * `core.update(true)`, which is every update the viewer asks for, stops that loop until the
 * worker's FINISH for the whole view, and only then builds the lot at once (drainAll;
 * FragmentsModels.performUpdate in @thatopen/fragments 3.4.8). Opening a model is one such update:
 * the original BEVARAS (A1-400-WL-AB018000-999-01) held 1438 tile requests, 962 MB, in the page
 * before the first was built (2026-11-24) - and then, for a moment, that AND its GPU copy.
 *
 * A mesh built is not memory freed yet: fragments drops the page's copy of each attribute when
 * three.js uploads it (MeshManager.cleanAttributeMemory -> onUpload). So each slice builds what
 * fits in SLICE_MS and hands the meshes built to `upload` (the engine's upload pass), which may
 * decline while the GPU is still taking the last pass; those are offered again shortly.
 *
 * The slices run as tasks of their own (a MessageChannel), NOT once per animation frame: the
 * first version (fc5fef1) built 4 ms per frame and drew the whole scene to upload, which on the
 * iPad - frames far slower than on a computer - fell behind the stream, so the queue grew as
 * before with the GPU copies on top, and the page was stopped (2026-11-24). Nothing is skipped
 * or dropped: the same requests are processed in the same order fragments would process them,
 * only earlier.
 *
 * A fragments version without the queue or the method leaves it as it was and says so.
 */
const SLICE_MS = 8;
function keepDraining(core, upload) {
  const meshes = core.models;
  const requests = meshes?.requests;
  if (typeof meshes?.update !== "function" || typeof requests?.add !== "function" || !("arePending" in requests) || !meshes.list) {
    console.warn("keepDraining: this fragments version has no MeshManager.update or RequestsManager.add; tiles are built when fragments builds them");
    return;
  }
  /** The tiles whose geometry three.js has not uploaded yet (fragments deletes the arrays on upload). */
  const notUploaded = () => {
    const found = [];
    for (const [, model] of meshes.list) {
      for (const [, tile] of model.tiles) {
        if (tile.geometry?.attributes?.position?.array) {
          found.push(tile);
        }
      }
    }
    return found;
  };
  const channel = new MessageChannel();
  let scheduled = false;
  const schedule = () => {
    if (!scheduled) {
      scheduled = true;
      channel.port2.postMessage(0);
    }
  };
  /** Built meshes the GPU was too busy to take: looked at again shortly, queue or no queue. */
  let leftover = false;
  channel.port1.onmessage = () => {
    scheduled = false;
    if (!requests.arePending && !leftover) {
      return;
    }
    const start = performance.now();
    while (requests.arePending && performance.now() - start < SLICE_MS) {
      meshes.update();
    }
    try {
      leftover = !upload(notUploaded());
    } catch (error) {
      leftover = false;
      console.warn("keepDraining: upload", error);
    }
    if (requests.arePending) {
      schedule();
    } else if (leftover) {
      setTimeout(schedule, SLICE_MS);
    }
  };
  const add = requests.add.bind(requests);
  requests.add = (list) => {
    add(list);
    if (requests.arePending) {
      schedule();
    }
  };
}

/**
 * Caps fragments' cache of geometry that is NOT on screen at `bytes` for all models together.
 *
 * Fragments sizes that cache from the screen: width x height x pixelRatio^2 x 200 bytes, at most
 * 1 GB (GPU.estimateCapacity in @thatopen/fragments 3.4.8, FragmentsModels/src/utils/misc/gpu.mjs),
 * and splits it between a model's threads. On an iPad 10 that is ~770 MB, kept in the page, on top
 * of what is drawn - and the page is stopped by iOS at ~2.7 GB (measured 2026-11-24). Visible
 * geometry is never evicted, so a smaller cache only means re-streaming when the camera returns.
 *
 * Fragments exposes no setting for it: the budget is put on every view request the model's view
 * manager builds (ViewManager.newView -> view.graphicThreshold). A fragments version without that
 * method leaves the cache as it is and says so.
 */
function capTileCache(model, bytes) {
  const views = model._viewManager;
  if (!views || typeof views.newView !== "function") {
    console.warn("tileCacheBytes: this fragments version has no ViewManager.newView; the cache is not capped");
    return;
  }
  const newView = views.newView.bind(views);
  views.newView = (frustum, fov, target) => {
    const view = newView(frustum, fov, target);
    const threads = Math.max(1, target?.threads?.activeThreadCount ?? 1);
    view.graphicThreshold = Math.min(view.graphicThreshold, bytes / threads);
    return view;
  };
}

