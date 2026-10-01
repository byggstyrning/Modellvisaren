/**
 * The model view: one IFC at a time, orbit / pan / zoom, and a click on an
 * element sends its properties to the app.
 *
 * The page DECIDES NOTHING about files. The app opens the file, serves it on
 * this page's own origin and says where (`open`); the page reads it, draws it
 * and reports back. The properties pane is the app's, in WinUI; what crosses
 * over is plain JSON (src/props.js).
 *
 * host -> page   {type:"open", url, name}   {type:"clear"}   {type:"fit"}
 * page -> host   {type:"ready"}   {type:"progress", share}   {type:"opened", name}
 *                {type:"failed", message}   {type:"select", item}   (item null = nothing)
 */

import * as THREE from "three";
import * as OBC from "@thatopen/components";
import { RenderedFaces } from "@thatopen/fragments";
import { ITEM_QUERY, describe } from "./props.js";

// ------------------------------------------------------------------ the host

/**
 * The app when the page runs in its WebView2; the bench (harness.mjs) when it
 * runs in a plain browser, where messages go to the console and to
 * `window.bench` for whoever drives the page.
 */
const webview = window.chrome?.webview;
const bench = { sent: [], receive: null };
window.bench = bench;

function post(message) {
  if (webview) {
    webview.postMessage(JSON.stringify(message));
  } else {
    bench.sent.push(message);
    console.log("viewer ->", message);
  }
}

function report(error) {
  post({ type: "failed", message: String(error?.message ?? error) });
}

// ----------------------------------------------------------------- the world

const container = document.getElementById("stage");
const components = new OBC.Components();
const world = components.get(OBC.Worlds).create();
world.scene = new OBC.SimpleScene(components);
world.renderer = new OBC.SimpleRenderer(components, container);
world.camera = new OBC.SimpleCamera(components);
world.scene.setup();
// No background of its own: the renderer is transparent and the app's theme
// shows through, so the view follows light and dark without a colour here.
world.scene.three.background = null;
components.init();

const grids = components.get(OBC.Grids);
const grid = grids.create(world);

const fragments = components.get(OBC.FragmentsManager);
// NOT FragmentsManager.getWorker(): that fetches the worker from unpkg.com, and
// the app is offline by design. build.mjs copies it in beside the bundle.
fragments.init(new URL("./fragments-worker.mjs", document.baseURI).href);
// Fragments streams geometry as the camera moves; without these the model
// loads and never appears.
world.camera.controls.addEventListener("rest", () => fragments.core.update(true));
world.onCameraChanged.add(() => fragments.core.update(true));

const loader = components.get(OBC.IfcLoader);
const ready = loader.setup({
  // The WASM sits next to the bundle. autoSetWasm points at a CDN.
  autoSetWasm: false,
  wasm: { path: "./", absolute: false },
});

// ----------------------------------------------------------------- the model

/** The one open model, and the item picked in it. */
let model = null;
let picked = null;
/** Bumped per open, so a slow read that has been superseded throws itself away. */
let generation = 0;

// For the bench and for a debugger: the page's own state, read-only by convention.
bench.world = world;
bench.fragments = fragments;
bench.model = () => model;
bench.select = (localId) => select(localId);

const HIGHLIGHT = {
  color: new THREE.Color("#2f80ff"),
  renderedFaces: RenderedFaces.TWO,
  opacity: 1,
  transparent: false,
};

async function close() {
  picked = null;
  if (model) {
    const old = model;
    model = null;
    world.scene.three.remove(old.object);
    await fragments.core.disposeModel(old.modelId);
  }
}

async function open(url, name) {
  const mine = ++generation;
  await ready;
  await close();
  post({ type: "progress", share: 0 });

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (mine !== generation) {
    return;
  }
  bench.stage = "converting";
  const loaded = await loader.load(bytes, true, `${mine}:${name}`, {
    processData: {
      progressCallback: (share) => post({ type: "progress", share }),
    },
  });
  if (mine !== generation) {
    await fragments.core.disposeModel(loaded.modelId);
    return;
  }
  model = loaded;
  bench.stage = "converted";
  model.useCamera(world.camera.three);
  world.scene.three.add(model.object);
  bench.stage = "updating";
  await fragments.core.update(true);
  bench.stage = "fitting";
  await fit(false);
  bench.stage = "opened";
  post({ type: "opened", name });
}

/**
 * Frames the whole model, on the model's own box: it is known before every
 * tile has streamed in.
 *
 * The camera move is NOT awaited. camera-controls settles its promise on an
 * animation frame, and a page that is not on screen (a minimised window, a
 * hidden pane) gets none: awaited, the open hung at this line and never said
 * `opened` (seen on the bench, 2026-10-01).
 */
async function fit(smooth = true) {
  if (!model) {
    return;
  }
  const box = model.box;
  if (box.isEmpty()) {
    return;
  }
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  // The grid stands under the model, not at the origin it may be far from.
  grid.three.position.set(sphere.center.x, box.min.y, sphere.center.z);
  world.camera.controls.fitToSphere(sphere, smooth).catch(report);
  await fragments.core.update(true);
}

// ------------------------------------------------------------------ picking

async function select(localId) {
  if (!model) {
    return;
  }
  await model.resetHighlight();
  picked = localId;
  if (localId === null) {
    await fragments.core.update(true);
    post({ type: "select", item: null });
    return;
  }
  await model.highlight([localId], HIGHLIGHT);
  await fragments.core.update(true);
  const [data] = await model.getItemsData([localId], ITEM_QUERY);
  if (picked !== localId) {
    return;
  }
  post({ type: "select", item: describe(data ?? {}, localId) });
}

async function pick(event) {
  if (!model) {
    return;
  }
  const hit = await model.raycast({
    camera: world.camera.three,
    // Client pixels: fragments maps them onto the canvas itself.
    mouse: new THREE.Vector2(event.clientX, event.clientY),
    dom: world.renderer.three.domElement,
  });
  await select(hit ? hit.localId : null);
}

/**
 * A click is a press and release in nearly the same place. Anything further is
 * an orbit or a pan, and must not change the selection under it.
 *
 * Listened for on the WINDOW in the capture phase. camera-controls takes the
 * pointer on the canvas and the release never bubbled up to the container: in
 * the app a drag orbited and a click selected nothing. A synthetic event
 * dispatched on the container in a test passes either way, which is how it
 * got through the bench.
 */
let pressed = null;
const onStage = (event) => container.contains(event.target);
window.addEventListener("pointerdown", (event) => {
  pressed = event.button === 0 && onStage(event) ? { x: event.clientX, y: event.clientY } : null;
}, { capture: true });
window.addEventListener("pointerup", (event) => {
  if (pressed && event.button === 0 && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 5) {
    pick(event).catch(report);
  }
  pressed = null;
}, { capture: true });
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    select(null).catch(report);
  } else if (event.key === "f" || event.key === "F") {
    fit().catch(report);
  }
});

// ----------------------------------------------------------------- messages

function receive(message) {
  switch (message.type) {
    case "open":
      open(message.url, message.name).catch((error) => {
        report(error);
      });
      break;
    case "clear":
      select(null).catch(report);
      break;
    case "fit":
      fit().catch(report);
      break;
    default:
      break;
  }
}

if (webview) {
  webview.addEventListener("message", (event) => {
    try {
      receive(typeof event.data === "string" ? JSON.parse(event.data) : event.data);
    } catch (error) {
      report(error);
    }
  });
} else {
  // The bench: `?model=<url>` opens a model the way the app's `open` would.
  bench.receive = receive;
  const asked = new URLSearchParams(location.search).get("model");
  if (asked) {
    receive({ type: "open", url: asked, name: decodeURIComponent(asked.split("/").pop()) });
  }
}

window.addEventListener("error", (event) => report(event.error ?? event.message));
window.addEventListener("unhandledrejection", (event) => report(event.reason));

ready.then(() => post({ type: "ready" })).catch(report);
