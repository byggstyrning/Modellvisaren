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
import { LOOK_DISTANCE, lookSpeeds, polarRange } from "../look.js";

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
 *
 * `tileCacheBytes` and `meshCacheBytes` cap two caches fragments keeps (capTileCache); 0 leaves
 * fragments' own size.
 *
 * `cullMargin` is how much wider than the view fragments culls (see cullCamera): what lies
 * beside the view is loaded before it is turned to. 1 culls with the view itself - for a
 * device where everything loaded is held in a page with a hard limit (the iPad app).
 */
export function createEngine(container, { assets, origin = null, lowMemory = false, tileCacheBytes = 0, meshCacheBytes = 0, cullMargin = 2 }) {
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
  /**
   * NO SMOOTHING on what the user does (StreamBIM's, user 2026-11-24): a drag, the
   * wheel and the keys move the camera on the frame they come in, with nothing
   * coasting on after them. Components sets 0.2 s and camera-controls drags with
   * 0.125 s. Only a jump the viewer makes itself - a fit, home, setView - glides
   * there, as StreamBIM's fly-to does (FLY_TIME, glide()).
   */
  controls.smoothTime = 0;
  controls.draggingSmoothTime = 0;
  /** camera-controls' smooth time for a jump: about half a second to land, as StreamBIM's 500 ms fly-to. */
  const FLY_TIME = 0.12;
  let gliding = 0;
  /** Runs `move` (a camera-controls call with a transition) as a glide; the smoothing goes back to none once the camera is still. */
  function glide(move) {
    gliding++;
    controls.smoothTime = FLY_TIME;
    const done = () => {
      controls.removeEventListener("sleep", done);
      gliding = Math.max(0, gliding - 1);
      if (gliding === 0) {
        controls.smoothTime = 0;
      }
    };
    controls.addEventListener("sleep", done);
    return move();
  }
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
        const gpuIndex = geometry.index?.array;
        const fullIndex = geometry.userData.fullIndex;
        cpuBytes += (gpuIndex?.byteLength ?? 0) + (fullIndex && fullIndex !== gpuIndex ? fullIndex.byteLength : 0);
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
  // The LEFT drag is the viewer's own in Orbit (src/viewer.js, orbitBy): it turns
  // about the point under the press, which camera-controls' own drag cannot (its
  // setOrbitPoint must not run during a drag). Titta runt hands it back (enterLook).
  controls.mouseButtons.left = CameraControls.ACTION.NONE;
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
  /**
   * STREAMING (BESLUT 30, measured 2026-11-25): fragments loads geometry as the
   * camera moves, in small steps - an unforced update on every camera update, at
   * most every STREAM_MS (fragments' default is 100 ms) - and ONE forced update
   * REST_MS after the camera has come to rest. A forced update is a full re-cull
   * and a drain on the main thread (about 100 ms on the A1-400 models); with no
   * camera smoothing camera-controls fires "rest" on nearly every mouse move, and
   * forcing on each one stalled a drag for 75-155 ms. The project portal's viewer
   * streams the same way.
   */
  const STREAM_MS = 16;
  const REST_MS = 120;
  fragments.core.settings.maxUpdateRate = STREAM_MS;
  /**
   * The camera fragments CULLS with: a margin round the view (CULL_MARGIN times the
   * field of view, at most CULL_MAX_FOV degrees, same aspect), so what lies beside
   * the view is loaded before the view turns onto it. It SHARES the real camera's
   * position, rotation and scale (the same objects), so it always stands where the
   * real one does, and its `fov` reads the real camera's: that is what fragments'
   * size culling ("too small to see") uses, so small items are judged as on screen.
   * three.js still draws only what the real camera sees. Loading everything instead
   * (no camera for fragments) drew 18 M triangles at 28 ms a frame on an RTX 5070 Ti.
   */
  const CULL_MARGIN = Math.max(1, Number(cullMargin) || 1);
  const CULL_MAX_FOV = 140;
  const realCamera = world.camera.three;
  const cullCamera = new THREE.PerspectiveCamera();
  for (const key of ["position", "quaternion", "scale"]) {
    Object.defineProperty(cullCamera, key, { value: realCamera[key], configurable: true, enumerable: true });
  }
  Object.defineProperty(cullCamera, "fov", { get: () => realCamera.fov, set: () => {}, configurable: true });
  const wide = new THREE.PerspectiveCamera();
  cullCamera.updateProjectionMatrix = () => {
    wide.fov = Math.min(CULL_MAX_FOV, realCamera.fov * CULL_MARGIN);
    wide.aspect = realCamera.aspect;
    wide.near = realCamera.near;
    wide.far = realCamera.far;
    wide.updateProjectionMatrix();
    cullCamera.projectionMatrix.copy(wide.projectionMatrix);
    cullCamera.projectionMatrixInverse.copy(wide.projectionMatrixInverse);
  };
  cullCamera.updateProjectionMatrix();
  let restTimer = 0;
  controls.addEventListener("update", () => {
    fragments.core.update(false)?.catch?.(() => {});
  });
  controls.addEventListener("rest", () => {
    clearTimeout(restTimer);
    restTimer = setTimeout(() => {
      update().catch(() => {});
    }, REST_MS);
  });
  // Without these the model loads and never appears.
  world.onCameraChanged.add(update);
  keepDraining(fragments.core, requestRender);
  dropUnreadAttributes(fragments.core);
  shareTileIndex(fragments.core);
  packNormals(fragments.core);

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
    (smooth ? glide(() => controls.fitToSphere(sphere, true)) : controls.fitToSphere(sphere, false))
      .catch((error) => console.warn("fit", error));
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
    settleOrbit();
    const pitch = polarRange();
    const speeds = lookSpeeds(canvas.clientWidth, canvas.clientHeight);
    Object.assign(controls, {
      minDistance: LOOK_DISTANCE / 2,
      maxDistance: LOOK_DISTANCE * 2,
      infinityDolly: false,
      // Both positive, with the orbit point in front of the camera: the view
      // turns the way it is dragged, right looks right and up looks up, at
      // StreamBIM's speed (look.js lookSpeeds; canary look-mode).
      azimuthRotateSpeed: speeds.azimuth,
      polarRotateSpeed: speeds.polar,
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

  /**
   * ORBIT ABOUT A POINT (StreamBIM's orbit): the left drag turns about what is under
   * the press. camera-controls does it with a focal offset (setOrbitPoint): the
   * point becomes the orbit point and the camera stays exactly where it is. Before
   * anything that sets the camera by eye and target (setLookAt: Titta runt, lookAt,
   * a step) the offset is folded back in (settleOrbit), else the view would jump by it.
   */
  function orbitAbout(point) {
    if (looking || !point) {
      return;
    }
    // Not during a move: setOrbitPoint reads where the camera is NOW.
    controls.stop();
    controls.update(0);
    controls.setOrbitPoint(point.x, point.y, point.z);
  }

  /** Turns about the orbit point for a drag of `dx`, `dy` pixels, as camera-controls' own left drag would. */
  function orbitBy(dx, dy) {
    const height = canvas.clientHeight || 1;
    controls.rotate(
      (-2 * Math.PI * controls.azimuthRotateSpeed * dx) / height,
      (-2 * Math.PI * controls.polarRotateSpeed * dy) / height,
      true,
    );
  }

  /**
   * The focal offset folded back in: the same view, the orbit point straight ahead
   * at the same distance. Nothing when there is no offset. At once, so it is for a
   * camera at rest (after a drag: the viewer waits for camera-controls' "sleep").
   */
  let orbitDragging = false;
  function settleOrbit() {
    if (orbitDragging) {
      return;
    }
    const offset = controls.getFocalOffset(new THREE.Vector3(), true);
    if (offset.lengthSq() < 1e-12) {
      return;
    }
    controls.stop();
    controls.update(0);
    const camera = world.camera.three;
    camera.updateMatrixWorld();
    const eye = camera.position.clone();
    const ahead = eye.clone().addScaledVector(camera.getWorldDirection(new THREE.Vector3()), Math.max(controls.distance, 1e-3));
    controls.setFocalOffset(0, 0, 0, false);
    controls.setLookAt(eye.x, eye.y, eye.z, ahead.x, ahead.y, ahead.z, false);
    controls.update(0);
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
    // A focal offset left by an orbit about a point is not in getPosition: fold it in first.
    settleOrbit();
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
    // Looking around, a drag across the view turns as far whatever its shape.
    if (looking && size.x > 0 && size.y > 0) {
      controls.azimuthRotateSpeed = lookSpeeds(size.x, size.y).azimuth;
    }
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
    /** three's WebGLRenderer (for a host that draws its own objects with clipping and stencils). */
    get renderer() {
      return renderer.three;
    },
    /** camera-controls, as the viewer drives it. */
    controls,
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
      // A FIXED world origin (the `origin` option, MV-1): fragments puts every model at
      // its IFC placement turned Y up plus this, whatever opens first. Left alone, the
      // first model to finish loading becomes the origin, and the library forgets it
      // when its list empties. A host that keeps points in the IFC frame (homes, BCF
      // viewpoints, plan overlays) gives [0, 0, 0] and the scene IS that frame.
      if (origin && fragments.core.baseCoordinates === null) {
        fragments.core.baseCoordinates = [origin[0], origin[1], origin[2], 1, 0, 0, 0, 1, 0];
      }
      // The camera from the start: fragments warns of a model drawn before it has one, and does not cull it until then.
      // It is the culling camera, the view with its margin (cullCamera, above).
      const model = await fragments.core.load(transfer ? bytes : bytes.slice(), { modelId, camera: cullCamera });
      // Fragments MOVES a second model into the first one's coordinates; its
      // box is read through matrixWorld, which no render has updated yet.
      model.object.updateMatrixWorld(true);
      // A view update done (tiles streamed in, a highlight, a visibility
      // change) is a picture changed: on demand, it asks for a frame.
      model.onViewUpdated.add(requestRender);
      model.useCamera(cullCamera);
      // FULL GEOMETRY, NEVER LOD BOXES. In DEFAULT fragments draws an item
      // under 2 m that is under ~16 px on screen as a wire box (LodMaterial),
      // decided when the view refreshes - when the camera rests. A drawing
      // placed in the model (text and hatch as small face sets, S2-400-6-000-12)
      // then turned into boxes and orange-and-white noise the moment the camera
      // stopped. ALL_GEOMETRY still culls what is
      // out of view or too small to see; it only drops the boxes.
      await model.setLodMode(LodMode.ALL_GEOMETRY);
      if (tileCacheBytes > 0 || meshCacheBytes > 0) {
        capTileCache(model, tileCacheBytes, meshCacheBytes);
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
      (smooth ? glide(() => controls.fitToSphere(sphere, true)) : controls.fitToSphere(sphere, false))
        .catch((error) => console.warn("frame", error));
      update();
    },
    /** Asks for a frame after the viewer changed something it draws itself (the cut, a label's colour). */
    requestRender,
    /** Draws a frame now and reads it as a PNG data URL, in the same task (no preserved buffer needed). */
    capture({ tools = false } = {}) {
      // The viewer's tools (the cut's arrows, measurements) left out unless asked: a snapshot is the model.
      const shown = tools ? [] : overlay.children.filter((child) => child.visible);
      for (const child of shown) {
        child.visible = false;
      }
      try {
        renderer.needsUpdate = true;
        renderer.update();
        return canvas.toDataURL("image/png");
      } finally {
        for (const child of shown) {
          child.visible = true;
        }
        requestRender();
      }
    },
    /** The viewer's tools, drawn on top of the model (the cut's outline and arrow). */
    overlay,
    /**
     * What has been drawn so far, for the bench: frames, overlays, LOD meshes on screen, and
     * fragments' tiles with the geometry still held in the page (tileMemory).
     */
    renderStats: () => ({
      frames: renderer.three.info.render.frame,
      overlayFrames,
      lodTiles: lodTiles(),
      ...tileMemory(),
    }),
    fit,
    /**
     * Puts the camera at `eye` (`[x, y, z]`, scene) looking at `target`, smoothly
     * or at once, in Orbit (a home or a saved view, like a fit, ends a look
     * around). A focal offset left by an orbit about a point is dropped first, or
     * the view would land beside the one asked for.
     */
    goTo(eye, target, smooth = true) {
      leaveLook(1);
      controls.stop();
      controls.setFocalOffset(0, 0, 0, false);
      pendingFit = null;
      (smooth ? glide(() => controls.setLookAt(...eye, ...target, true)) : controls.setLookAt(...eye, ...target, false))
        .catch((error) => console.warn("view", error));
      if (!smooth) {
        controls.update(0);
      }
    },
    /** The fragments base coordinates (the first open model's own, at the scene's origin), or null with nothing open. */
    origin() {
      const base = fragments.core.baseCoordinates;
      return Array.isArray(base) && base.length >= 3 ? [...base] : null;
    },
    /** Puts the camera at `eye` looking at `target`, at once. */
    lookAt(eye, target) {
      leaveLook(1);
      settleOrbit();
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
    orbitAbout,
    orbitBy,
    settleOrbit,
    /**
     * Moves the camera `right`, `up` and `forward` metres in its own frame (the
     * keys), at once, in either mode: the orbit point goes with it, so the view
     * turns nowhere (camera-controls' moveTo keeps the camera's offset from it).
     */
    translate(right, up, forward) {
      if (!right && !up && !forward) {
        return;
      }
      const camera = world.camera.three;
      camera.updateMatrixWorld();
      const way = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(right)
        .addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion), up)
        .addScaledVector(camera.getWorldDirection(new THREE.Vector3()), forward);
      const target = controls.getTarget(new THREE.Vector3(), true).add(way);
      controls.moveTo(target.x, target.y, target.z, false);
    },
    /** An orbit drag is on (true) or over: no settleOrbit meanwhile, which would move the orbit point off the pressed one. */
    set orbitDragging(on) {
      orbitDragging = on;
    },
    /** Calls `listener` once when the camera has come to a stop (camera-controls' "sleep"). */
    onceStill(listener) {
      const done = () => {
        controls.removeEventListener("sleep", done);
        listener();
      };
      controls.addEventListener("sleep", done);
    },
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

    /** Calls `listener` on every camera move, as it happens. The function returned stops it. */
    onCameraMove(listener) {
      controls.addEventListener("update", listener);
      return () => controls.removeEventListener("update", listener);
    },
    /** Calls `listener` when the camera comes to rest. The function returned stops it. */
    onCameraRest(listener) {
      controls.addEventListener("rest", listener);
      return () => controls.removeEventListener("rest", listener);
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
 * Leaves two of fragments' per-vertex attributes off the GPU, which nothing on this page reads.
 * three.js uploads every attribute a geometry has, and on an iPad that memory is the page's,
 * which iOS stops at 2867 MB (2026-11-24).
 *
 * - "color": face ids, three Float32 per vertex (VirtualTilesController.getFaceIds in
 *   @thatopen/fragments 3.4.8) - 12 of a vertex's 34 bytes. No fragments material and no
 *   three.js material here has vertexColors.
 * - "id": item ids, four Uint8 per vertex, for GPU read-back pickers (components'
 *   FastModelPicker, VisibilityCuller), which this viewer does not create.
 *
 * Picking, a face included, is a raycast in the worker; highlights and visibility work on
 * index ranges. So MeshManager.setFaceIds and setItemIds attach nothing; the bytes go with the
 * request. Together they were 16 of 34 bytes a vertex: the original BEVARAS's GPU buffers went
 * from 749 to 501 MB with the face ids gone (headless Edge).
 *
 * A fragments version without those methods keeps the attributes and says so.
 */
function dropUnreadAttributes(core) {
  const meshes = core.models;
  for (const name of ["setFaceIds", "setItemIds"]) {
    if (typeof meshes?.[name] !== "function") {
      console.warn(`dropUnreadAttributes: this fragments version has no MeshManager.${name}; that attribute stays on the GPU`);
      continue;
    }
    meshes[name] = () => {};
  }
}

/**
 * Normals as four Int8 a vertex instead of three Int16: 4 bytes instead of 6, and 4-byte
 * aligned. Fragments sends them as Int16 x3 normalized (6 bytes a vertex, a stride Metal does
 * not take as it is: on an iPad, ANGLE may have to convert them on top). For lighting a normal
 * needs no more than 8 bits a component (1/127, under half a degree); the fourth byte is
 * padding the shader does not read (its `normal` is a vec3). MeshManager.setNormals is
 * replaced with the same steps on the packed array.
 *
 * A fragments version without setNormals or cleanAttributeMemory keeps its normals and says so.
 */
function packNormals(core) {
  const meshes = core.models;
  if (typeof meshes?.setNormals !== "function" || typeof meshes?.cleanAttributeMemory !== "function") {
    console.warn("packNormals: this fragments version has no MeshManager.setNormals; normals stay Int16 x3");
    return;
  }
  const setNormals = meshes.setNormals.bind(meshes);
  meshes.setNormals = (normals, geometry) => {
    if (!(normals instanceof Int16Array) || normals.length % 3 !== 0) {
      setNormals(normals, geometry);
      return;
    }
    const count = normals.length / 3;
    const packed = new Int8Array(count * 4);
    const scale = 127 / 32767;
    for (let i = 0, j = 0; i < normals.length; i += 3, j += 4) {
      packed[j] = Math.round(normals[i] * scale);
      packed[j + 1] = Math.round(normals[i + 1] * scale);
      packed[j + 2] = Math.round(normals[i + 2] * scale);
    }
    geometry.setAttribute("normal", new THREE.BufferAttribute(packed, 4, true));
    meshes.cleanAttributeMemory(geometry, "normal");
  };
}

/**
 * One copy of a tile's index in the page, not two, until a second is needed. Fragments keeps the
 * index it was sent (geometry.userData.fullIndex) AND a copy as the GPU attribute's array
 * (MeshManager.setIndex: `full.slice()`), because it may rewrite the attribute's array to draw
 * only the visible runs in one call (applyCompactIndex) and then needs the full one back. Most
 * tiles are never compacted - everything in them is shown, or they have fewer runs than
 * MeshManager.compactMinRuns - so their copy is never written. Here the attribute starts on the
 * very array fragments keeps, and gets its own copy the first time fragments is about to write
 * into it (the same test applyCompactIndex makes). three.js re-uploads it as it would anyway.
 *
 * A fragments version without those methods keeps its two copies and says so.
 */
function shareTileIndex(core) {
  const meshes = core.models;
  const compactMin = meshes?.constructor?.compactMinRuns;
  if (typeof meshes?.setIndex !== "function" || typeof meshes?.applyCompactIndex !== "function" || typeof compactMin !== "number") {
    console.warn("shareTileIndex: this fragments version has no MeshManager.setIndex / applyCompactIndex; tiles keep two index copies");
    return;
  }
  meshes.setIndex = (geometry, indices) => {
    if (!indices) {
      throw new Error("Fragments: no indices provided to create the mesh.");
    }
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.userData.fullIndex = indices;
    geometry.userData.compactIndex = false;
  };
  const applyCompactIndex = meshes.applyCompactIndex.bind(meshes);
  meshes.applyCompactIndex = (geometry, visibilityData, hasHighlight) => {
    const full = geometry.userData.fullIndex;
    const index = geometry.index;
    const runs = visibilityData ? visibilityData.position.length : 0;
    // About to be written (applyCompactIndex's own test): from now on the attribute has its own copy.
    if (full && index && index.array === full && !hasHighlight && runs >= compactMin) {
      index.array = full.slice();
    }
    return applyCompactIndex(geometry, visibilityData, hasHighlight);
  };
}

/**
 * Builds streamed tiles AS THEY ARRIVE and asks for a frame, so a model's geometry goes to the
 * GPU while it streams in and never piles up in the page.
 *
 * The worker sends tiles in small batches (meshConnectionRate) and the page queues them
 * (core.models.requests). Fragments turns the queue into meshes a few milliseconds at a time
 * (core.models.update(), MeshManager.updateThreshold) on its own update loop - but a FORCED
 * update, `core.update(true)`, which is every update the viewer asks for, stops that loop until
 * the worker's FINISH for the whole view, and only then builds the lot at once (drainAll;
 * FragmentsModels.performUpdate in @thatopen/fragments 3.4.8). Opening a model is one such
 * update: the original BEVARAS (A1-400-WL-AB018000-999-01) held 1438 tile requests, 962 MB, in
 * the page before the first was built, and then that and its GPU copy at once - on the iPad 10
 * the page was stopped at its 2867 MB limit while it opened (2026-11-24).
 *
 * So the queue is worked through in slices of SLICE_MS, tasks of their own (a MessageChannel,
 * not once per animation frame, which falls behind where frames are slow), and each slice asks
 * for a frame: three.js uploads a mesh the first time it draws it, and fragments drops the
 * page's copy then (MeshManager.cleanAttributeMemory -> onUpload). Nothing is drawn that a
 * frame on screen would not draw; while a model opens the frames are not held either
 * (model.js setHidden, holdFrames). The same requests are processed in the same order fragments
 * would process them, only earlier. On the iPad this was what let that model open at all
 * (2026-11-24, every way of uploading early tried; fragments' own way died every time).
 *
 * A fragments version without the queue or the method leaves it as it was and says so.
 */
const SLICE_MS = 8;
function keepDraining(core, requestRender) {
  const meshes = core.models;
  const requests = meshes?.requests;
  if (typeof meshes?.update !== "function" || typeof requests?.add !== "function" || !("arePending" in requests)) {
    console.warn("keepDraining: this fragments version has no MeshManager.update or RequestsManager.add; tiles are built when fragments builds them");
    return;
  }
  const channel = new MessageChannel();
  let scheduled = false;
  const schedule = () => {
    if (!scheduled) {
      scheduled = true;
      channel.port2.postMessage(0);
    }
  };
  channel.port1.onmessage = () => {
    scheduled = false;
    if (!requests.arePending) {
      return;
    }
    const start = performance.now();
    while (requests.arePending && performance.now() - start < SLICE_MS) {
      meshes.update();
    }
    requestRender();
    if (requests.arePending) {
      schedule();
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
 *
 * `meshBytes` caps the other cache, inside each fragments WORKER: the meshes it has decoded from
 * the model (positions, normals, indices and face ids per shell), kept in an LRU so a tile built
 * again need not decode them again (VirtualMemoryController in @thatopen/fragments 3.4.8). Its
 * size is view.meshThreshold, which fragments' own view never sets, so it falls back to
 * 100 MB x navigator.deviceMemory per worker: 800 MB in a desktop Chromium, 200 MB in Safari,
 * which has no deviceMemory - and each worker has its own. Measured with BEVARAS and NYTT open
 * in desktop Edge (2026-11-24): 420 MB of BEVARAS's worker was this cache, settled. An evicted
 * mesh is decoded again from the model when a tile needs it (getMesh hands out a copy of the
 * template, so eviction does free the buffers): it costs time when the camera moves, never what
 * is drawn. The LRU counts positions, normals and indices only, so face ids come on top
 * (~15 %). Changing the cap clears that worker's cache once (setCapacity).
 */
function capTileCache(model, bytes, meshBytes = 0) {
  const views = model._viewManager;
  if (!views || typeof views.newView !== "function") {
    console.warn("tileCacheBytes: this fragments version has no ViewManager.newView; the cache is not capped");
    return;
  }
  const newView = views.newView.bind(views);
  views.newView = (frustum, fov, target) => {
    const view = newView(frustum, fov, target);
    if (bytes > 0) {
      const threads = Math.max(1, target?.threads?.activeThreadCount ?? 1);
      view.graphicThreshold = Math.min(view.graphicThreshold, bytes / threads);
    }
    if (meshBytes > 0) {
      view.meshThreshold = meshBytes;
    }
    return view;
  };
}

