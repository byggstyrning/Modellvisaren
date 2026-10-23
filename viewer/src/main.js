/**
 * The model view: one IFC or several side by side, orbit / pan / zoom, and a
 * click on an element sends its properties to the app.
 *
 * The page DECIDES NOTHING about files. The app opens the file, serves it on
 * this page's own origin and says where (`open`); the page reads it, draws it
 * and reports back. The properties pane is the app's, in WinUI; what crosses
 * over is plain JSON (src/props.js).
 *
 * host -> page   {type:"open", id, url, name, size, slice, cacheKey, frag?: {url, size}}
 *                {type:"close"}   {type:"clear"}   {type:"fit"}
 *                {type:"settings", spaces, theme}
 * page -> host   {type:"ready", format, protocol}   {type:"progress", id, share}   {type:"opened", id, name, from}
 *                {type:"cached", key, bytes}   {type:"cache-bad", key}
 *                {type:"failed", id?, message}   {type:"select", item}   (item null = nothing)
 *
 * Every `open` ADDS a model; `close` empties the view. The opens run one after
 * another, and `id` (the app's) says which open a progress, opened or failed
 * is about. A failed without an id is an error of the page's own.
 *
 * The page is opened with ?lang=sv|en, ?theme=light|dark and ?spaces=0|1;
 * `settings` changes the last two while it runs. The page draws two pieces of
 * UI itself: the section tool bottom left, and the filter behind the gear top
 * right (src/filter-panel.js), which hides IFC classes and narrows a class down
 * by a property's values. Neither crosses to the host.
 *
 * IfcAnnotations are drawn too, as the standard means them: their text and
 * their lines (src/annotations.js reads them while the model converts,
 * src/annotation-view.js draws them). Fragments alone drops them. They are
 * cached with the model, after the .frag, and are on and off in the filter as
 * the class IfcAnnotation; a click on one selects it like an element.
 *
 * There is a second host besides the app: claude-kit-byggstyrning's IFC viewer
 * (tools/ifc-viewer), which downloads this build from the update channel with
 * every release and puts its own page around it. Out of a WebView2 the
 * messages travel on the page itself: `window.viewer.receive(message)` in,
 * a window "viewer" CustomEvent with the message in `detail` out. The shape of
 * the messages is versioned by PROTOCOL (src/protocol.js).
 */

import * as THREE from "three";
import { createEngine } from "./engine/index.js";
import { AXES, fromFace, offsetAlongAxis, plane as cutAt, range as cutRange } from "./section.js";
import { createGizmo } from "./gizmo.js";
import { fetchSlices } from "./slices.js";
import { PROTOCOL } from "./protocol.js";
import { classKey } from "./filter.js";
import { createFilterPanel } from "./filter-panel.js";
import { packCache, unpackCache } from "./annotations.js";
import { drawAnnotations } from "./annotation-view.js";

const query = new URLSearchParams(location.search);
const english = query.get("lang") === "en";
const t = (sv, en) => (english ? en : sv);
document.documentElement.lang = english ? "en" : "sv";
document.documentElement.dataset.theme = query.get("theme") === "light" ? "light" : "dark";

/**
 * Whether IfcSpace is drawn. OFF unless the app says otherwise (Inställningar):
 * a space is a room-sized solid box that swallows the building and takes the
 * clicks meant for the walls inside it. The app owns the choice.
 */
let showSpaces = query.get("spaces") === "1";

// ------------------------------------------------------------------ the host

/**
 * The app when the page runs in its WebView2. In a plain browser it is the
 * page around the view (claude-kit-byggstyrning's IFC viewer), listening for "viewer"
 * events, or the bench (harness.mjs), where messages also go to the console
 * and to `window.bench` for whoever drives the page.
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
    window.dispatchEvent(new CustomEvent("viewer", { detail: message }));
  }
}

function report(error) {
  post({ type: "failed", message: String(error?.message ?? error) });
}

/**
 * web-ifc runs in 32-bit WebAssembly: 4 GB at most, and a model that needs
 * more ends in an abort or an allocation error whose text means nothing to a
 * user. Say what it is, with the size.
 */
function tooBig(error, size) {
  const text = String(error?.message ?? error);
  if (/memory|OOM|Aborted|allocat|RangeError|out of bounds/i.test(text)) {
    const gb = (size / 1e9).toLocaleString(english ? "en-GB" : "sv-SE", { maximumFractionDigits: 1 });
    const failure = new Error(t(
      `Modellen (${gb} GB) är för stor för visarens IFC-läsare, som har 4 GB minne. (${text})`,
      `The model (${gb} GB) is too large for the viewer's IFC reader, which has 4 GB of memory. (${text})`));
    failure.fatal = true;
    return failure;
  }
  return error;
}

// ----------------------------------------------------------------- the world

/**
 * The scene, the camera and fragments: everything That Open does for the page
 * is behind src/engine/, so an upgrade of it touches that folder only.
 */
const container = document.getElementById("stage");
const engine = createEngine(container, {
  fragmentsWorker: new URL("./fragments-worker.mjs", document.baseURI).href,
});
const ready = engine.ready;

// ----------------------------------------------------------------- the model

/**
 * The models on screen, by fragments modelId, each with its file name and its
 * drawn IFC classes (`classes`, filter.drawnClasses). Every
 * open ADDS one; only `close` empties the view. Fragments lays each model after
 * the first in the first one's coordinates (settings.autoCoordinate), so the
 * models of one project stand where they belong to each other.
 */
const models = new Map();
/** The picked item: `{ model, localId }`, or null. */
let picked = null;
/** Bumped per close, so an open that was closed on its way throws itself away. */
let generation = 0;
/** The opens run one after another: one conversion at a time, in the order asked. */
let queue = Promise.resolve();
/** For unique fragments modelIds: the same file name may be open twice from two folders. */
let serial = 0;
/** Throws away the conversion worker that is running, if one is. */
let stopConversion = null;

/** The box around every model on screen (empty with none). */
function boxOfAll() {
  const box = new THREE.Box3();
  for (const { model } of models.values()) {
    box.union(model.box);
  }
  return box;
}

// For the bench and for a debugger: the page's own state, read-only by convention.
bench.engine = engine;
bench.model = () => models.values().next().value?.model ?? null;
bench.models = () => [...models.values()];
bench.box = boxOfAll;
/** For the canary checks: the camera put somewhere, where it is, and where a point lands on screen. */
bench.lookAt = engine.lookAt;
bench.camera = engine.cameraState;
bench.capped = engine.capped;
bench.onScreen = (point) => new THREE.Vector3(...point).project(engine.camera).toArray();
bench.select = (localId, index = 0) => {
  const entry = [...models.values()][index];
  return select(entry && localId !== null ? { model: entry.model, localId } : null);
};

/** The colour of the picked item. */
const HIGHLIGHT = new THREE.Color("#2f80ff");

/** Takes every model off the screen and out of the fragments worker. */
async function close() {
  picked = null;
  section.off();
  filter.clear();
  const gone = [...models.values()];
  models.clear();
  for (const { model, annotations } of gone) {
    annotations?.dispose();
    await engine.dispose(model);
  }
}

/**
 * The fragments format this page reads and writes, stamped in by build.mjs. It
 * is part of the app's cache key: a cached .frag from another fragments
 * version is never loaded, it is converted again.
 */
// The suffix: a cache entry is the .frag with the model's annotations after it
// (annotations.packCache). Entries cached before carry none, so they are
// converted once more rather than shown without their annotations.
// eslint-disable-next-line no-undef
const FORMAT = `${typeof __FRAGMENTS_FORMAT__ === "string" ? __FRAGMENTS_FORMAT__ : "fragments-dev"}+annotations-1`;

/**
 * Opens a model. With a cached .frag (`frag`, from the app's cache of earlier
 * opens) it is loaded straight into the fragments worker - no IFC parse at all.
 * Without one, or when the cached one will not load, the IFC is converted
 * (`convert`), and the result is handed back to the app to cache (`store`).
 */
async function open({ id, url, name, size, slice, cacheKey, frag }, mine) {
  await ready;
  if (mine !== generation) {
    return;
  }
  const modelId = `${++serial}:${name}`;
  const progress = (share) => post({ type: "progress", id, share });
  progress(0);

  let loaded = null;
  let annotations = null;
  let from = "ifc";
  if (frag) {
    try {
      ({ loaded, annotations } = await loadCached(frag, slice, modelId, progress));
      from = "cache";
    } catch (error) {
      // A cache entry that will not load is the cache's problem, not the
      // model's: say so (the app deletes it) and read the IFC instead.
      console.warn("cached model would not load", error);
      post({ type: "cache-bad", key: cacheKey });
    }
  }
  if (mine !== generation) {
    if (loaded) {
      await engine.dispose(loaded);
    }
    return;
  }
  let converted = null;
  if (!loaded) {
    const result = await convert(url, modelId, size, slice, mine, progress);
    if (!result) {
      return;
    }
    ({ loaded, annotations } = result);
    converted = result.bytes;
  }
  await show(loaded, id, name, from, mine, annotations);
  if (converted && cacheKey && mine === generation) {
    // AFTER the model is on screen: caching never delays the first view.
    // The bytes are the worker's output, exactly what was just loaded, with
    // the annotations after them.
    try {
      await store(cacheKey, packCache(converted, annotations), slice);
    } catch (error) {
      console.warn("could not cache the model", error);
    }
  }
}

/** A cached .frag, fetched in slices and loaded into the fragments worker. */
async function loadCached(frag, slice, modelId, progress) {
  bench.stage = "reading cache";
  const parts = await fetchSlices(frag.url, frag.size, slice, {
    onProgress: (share) => progress(share * 0.9),
  });
  const bytes = new Uint8Array(frag.size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  const entry = unpackCache(bytes);
  const loaded = await engine.load(entry.frag, modelId);
  progress(1);
  return { loaded, annotations: entry.annotations };
}

/** Hands a converted model to the app to cache, in slices, one after another. */
async function store(key, bytes, slice) {
  if (!bytes || bytes.byteLength === 0) {
    throw new Error("nothing to cache: the converted model's bytes are empty");
  }
  for (let offset = 0; offset < bytes.byteLength; offset += slice) {
    const part = bytes.subarray(offset, Math.min(offset + slice, bytes.byteLength));
    const response = await fetch(`./cache/${encodeURIComponent(key)}?offset=${offset}&total=${bytes.byteLength}`, {
      method: "POST",
      body: part,
    });
    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }
  }
  post({ type: "cached", key, bytes: bytes.byteLength });
}

/**
 * Converts the IFC: its slices first (the first third of the progress bar),
 * then web-ifc reads them through a callback while fragments converts (the
 * rest). The slices are dropped as soon as the conversion is done.
 */
async function convert(url, modelId, size, slice, mine, progress) {
  bench.stage = "reading";
  const slices = await fetchSlices(url, size, slice, {
    onProgress: (share) => progress(share / 3),
  });
  if (mine !== generation) {
    return null;
  }
  bench.stage = "converting";
  let bytes;
  let annotations;
  try {
    ({ bytes, annotations } = await convertInWorker(slices, slice, (share) => progress(1 / 3 + (share * 2) / 3)));
  } catch (error) {
    throw tooBig(error, size);
  }
  if (mine !== generation) {
    return null;
  }
  // engine.load copies the bytes: they are wanted for the cache afterwards.
  const loaded = await engine.load(bytes, modelId);
  if (mine !== generation) {
    await engine.dispose(loaded);
    return null;
  }
  return { loaded, bytes, annotations };
}

/**
 * Runs the conversion in src/convert-worker.js. The slices are TRANSFERRED to
 * it (the page keeps no copy) and the converted bytes are transferred back.
 * One worker per conversion, closed afterwards: a WebAssembly abort (a model
 * too big for web-ifc's 4 GB) leaves its module unusable, and a worker that is
 * thrown away takes that with it - the page itself never needs restarting.
 */
function convertInWorker(slices, slice, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./convert-worker.js", document.baseURI));
    bench.converter = worker;
    const finish = () => {
      worker.terminate();
      bench.converter = null;
      stopConversion = null;
    };
    // A close while converting: the worker and its gigabytes go at once.
    stopConversion = () => {
      finish();
      reject(new Error("the conversion was cancelled"));
    };
    worker.onmessage = ({ data }) => {
      if (data.type === "progress") {
        onProgress(data.share);
      } else if (data.type === "done") {
        finish();
        resolve({ bytes: data.bytes, annotations: data.annotations });
      } else if (data.type === "error") {
        finish();
        reject(new Error(data.message));
      }
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || "the conversion worker stopped"));
    };
    worker.postMessage({
      slices,
      slice,
      wasmPath: new URL("./", document.baseURI).href,
      webIfc: engine.webIfcSettings(),
    }, slices.map((part) => part.buffer));
  });
}

/**
 * Puts a loaded model on screen beside the ones already there, and frames
 * them all.
 */
async function show(model, id, name, from, mine, annotations) {
  models.set(model.modelId, { model, name });
  bench.stage = "converted";
  const entry = models.get(model.modelId);
  entry.classes = await classesOf(model);
  if (annotations?.annotations?.length > 0) {
    entry.annotations = drawAnnotations(annotations, model);
    engine.scene.add(entry.annotations.group);
    // A row in the filter even when fragments drew none of them.
    const known = entry.classes.get(ANNOTATIONS);
    entry.classes.set(ANNOTATIONS, {
      name: known?.name ?? "IfcAnnotation",
      ids: known?.ids ?? [],
      count: Math.max(known?.ids.length ?? 0, entry.annotations.count),
    });
  }
  bench.annotations = annotations ?? null;
  filter.refresh();
  await applyVisibility(model);
  bench.stage = "updating";
  await engine.update();
  bench.stage = "fitting";
  await fit(false);
  if (mine !== generation) {
    // Closed while it was being put up: close() has taken it down again.
    return;
  }
  // The cut's range was the box of the models before this one: it starts over.
  section.reset();
  bench.stage = "opened";
  bench.from = from;
  post({ type: "opened", id, name, from });
}

/**
 * Frames every model, on the models' own boxes: they are known before every
 * tile has streamed in. The zoom limits, and waiting for a view that has no
 * size yet, are the engine's (engine.fit).
 */
async function fit(smooth = true) {
  engine.fit(boxOfAll(), smooth);
}

// ------------------------------------------------------- spaces and filter

// CASE-INSENSITIVE on purpose: fragments keeps the category as the schema
// writes it (`IfcSpace`) in one place and upper-case (`IFCSPACE`) in another,
// and a pattern that matches nothing hides nothing WITHOUT failing - the
// setting just looks dead (Koordinatverktyget, viewer/src/world.js). The
// filter keys every class by its upper-case name (filter.classKey) for the
// same reason.
const SPACES = classKey("IfcSpace");
const ANNOTATIONS = classKey("IfcAnnotation");

/** A model's drawn IFC classes, for the filter. A model that will not answer has none. */
async function classesOf(model) {
  try {
    return await model.classes();
  } catch (error) {
    console.warn("classes", error);
    return new Map();
  }
}

const filter = createFilterPanel({
  models,
  t,
  changed: () => applyVisibility().catch(report),
  locked: (k) => k === SPACES && !showSpaces,
});
bench.filter = filter;

/**
 * Puts what is hidden on screen, in one model or in every model: the IfcSpaces
 * unless the setting shows them, and whatever the filter hides. Hidden
 * elements are not picked either; one that is selected when it is hidden is
 * let go. Never fails a model: one that will not answer is drawn whole.
 */
async function applyVisibility(only) {
  for (const entry of only ? [models.get(only.modelId)] : [...models.values()]) {
    if (!entry) {
      continue;
    }
    const { model } = entry;
    try {
      bench.spaces = entry.classes?.get(SPACES)?.ids.length ?? 0;
      if (entry.annotations) {
        entry.annotations.group.visible = filter.shows(ANNOTATIONS);
      }
      const hidden = filter.hiddenIn(entry, (k) => k === SPACES && !showSpaces);
      await model.setHidden(hidden);
      if (picked?.model === model && hidden.has(picked.localId)) {
        await select(null);
      }
      await engine.update();
    } catch (error) {
      console.warn("visibility", error);
    }
  }
}

// ------------------------------------------------------------------ section

/**
 * The section tool, bottom left: one cut at a time. Plan (horizontal), X or Y
 * in the IFC's terms, or FACE: arm it, click a face in the model, and the cut
 * is laid on that face, facing the viewer, so what is in front of it is cut
 * away. The slider then moves the cut along its direction, the flip keeps the
 * other side. The arithmetic is src/section.js.
 *
 * The plane is a renderer clipping plane, so it cuts everything drawn, and it
 * is handed to the model's worker (getClippingPlanesEvent above) so picking
 * agrees with what is on screen.
 *
 * The cut is also DRAWN (src/gizmo.js): a translucent plane where it is, and a
 * double arrow through it that is grabbed and dragged along the cut's
 * direction. A press on the arrow is the drag's alone - not an orbit, not a
 * pick - and the slider follows it.
 */
const section = (() => {
  const tool = document.getElementById("section");
  const slider = document.getElementById("section-slider");
  const flip = document.getElementById("section-flip");
  const buttons = [...tool.querySelectorAll("button[data-axis]")];
  const cut = new THREE.Plane();
  /** The active cut's name ("plan", "x", "y", "face") or null. */
  let mode = null;
  let direction = null;
  let flipped = false;
  /** True between pressing "face" and clicking a face in the model. */
  let armed = false;
  let span = { min: 0, max: 1 };
  const gizmo = createGizmo(engine.scene);
  /** The cut's current offset along `direction`, in scene metres. */
  let offset = 0;
  /** While the arrow is being dragged: where the press started. */
  let dragging = null;

  document.getElementById("section-title").textContent = t("Snitt", "Section");
  const LABELS = {
    plan: [t("Plan", "Plan"), t("Horisontellt snitt, som en planritning", "Horizontal cut, like a plan drawing")],
    x: ["X", t("Snitt vinkelrätt mot X", "Cut across X")],
    y: ["Y", t("Snitt vinkelrätt mot Y", "Cut across Y")],
    face: [t("Klicka yta", "Pick face"), t(
      "Klicka sedan på en yta i modellen: snittet läggs i ytan och skär bort det som är framför den",
      "Then click a face in the model: the cut is laid on that face and removes what is in front of it")],
  };
  for (const button of buttons) {
    const [label, hint] = LABELS[button.dataset.axis];
    button.textContent = label;
    button.title = hint;
  }
  flip.title = t("Visa andra sidan", "Show the other side");
  slider.title = t("Dra för att flytta snittet", "Drag to move the cut");

  const boxOf = () => {
    const box = boxOfAll();
    return { min: box.min.toArray(), max: box.max.toArray() };
  };

  function mark(name) {
    for (const button of buttons) {
      button.classList.toggle("on", button.dataset.axis === name);
    }
  }

  function apply() {
    if (!direction) {
      return;
    }
    const at = span.min + (span.max - span.min) * (Number(slider.value) / 1000);
    moveTo(at);
  }

  /** Puts the cut at `at` (clamped to the model), the gizmo and the slider with it. */
  function moveTo(at) {
    offset = Math.min(span.max, Math.max(span.min, at));
    const { normal, constant } = cutAt(direction, offset, flipped);
    cut.normal.set(...normal);
    cut.constant = constant;
    slider.value = String(Math.round(((offset - span.min) / (span.max - span.min)) * 1000));
    gizmo.place(direction, offset, boxOfAll());
    gizmo.fitToView(engine.camera, canvas.clientHeight);
    engine.update();
  }

  /** Puts a cut along `along` at `offset` (the middle of the model when omitted). */
  function place(name, along, offset) {
    span = cutRange(along, boxOf());
    direction = along;
    mode = name;
    flipped = false;
    engine.setCut(cut, true);
    tool.classList.add("active");
    mark(name);
    // Exactly where asked (a face cut starts IN the face), not rounded to
    // the slider's thousandths; moveTo sets the slider from it.
    moveTo(offset === undefined ? (span.min + span.max) / 2 : offset);
  }

  function arm(on) {
    armed = on;
    container.classList.toggle("picking-face", on);
    tool.classList.toggle("armed", on);
    mark(on ? "face" : mode);
  }

  function choose(name) {
    if (models.size === 0) {
      return;
    }
    if (name === "face") {
      // Pressed again while armed, or while a face cut is on: off.
      if (armed || mode === "face") {
        arm(false);
        off();
      } else {
        arm(true);
      }
      return;
    }
    arm(false);
    if (name === mode) {
      off();
      return;
    }
    place(name, AXES[name]);
  }

  /**
   * The click that ends an armed "face": true when it was taken (whether or
   * not it hit anything), so that click selects nothing.
   */
  function takeClick(hit) {
    if (!armed) {
      return false;
    }
    arm(false);
    if (!hit || !hit.point) {
      return true;
    }
    const view = hit.point.clone().sub(engine.camera.position).normalize();
    // A hit with no normal still gets a cut: square to the line of sight.
    const normal = hit.normal ? hit.normal.toArray() : view.clone().negate().toArray();
    const face = fromFace(normal, hit.point.toArray(), view.toArray());
    place("face", face.direction, face.offset);
    return true;
  }

  function off() {
    mode = null;
    direction = null;
    gizmo.hide();
    engine.setCut(cut, false);
    tool.classList.remove("active");
    mark(armed ? "face" : null);
    engine.update();
  }

  for (const button of buttons) {
    button.addEventListener("click", () => choose(button.dataset.axis));
  }
  slider.addEventListener("input", apply);
  flip.addEventListener("click", () => {
    flipped = !flipped;
    apply();
  });
  // The tool is a sibling of the stage, not inside it, so a press on it is
  // neither an orbit (camera-controls listens on the canvas) nor a pick
  // (onStage below).

  // ---- dragging the arrow. Window, capture phase, registered BEFORE the
  // picking listeners below: a press on the arrow stops right here, so
  // camera-controls never starts an orbit and no click selects anything.
  const { canvas } = engine;
  // The arrow keeps its size on screen as the camera moves (gizmo.fitToView).
  engine.onCameraMove(() => gizmo.fitToView(engine.camera, canvas.clientHeight));
  const ndcOf = (event) => {
    const box = canvas.getBoundingClientRect();
    return new THREE.Vector2(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      -((event.clientY - box.top) / box.height) * 2 + 1,
    );
  };
  const rayOf = (event) => {
    const caster = new THREE.Raycaster();
    caster.setFromCamera(ndcOf(event), engine.camera);
    return caster.ray;
  };

  window.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !direction || !container.contains(event.target)
        || !gizmo.onArrow(ndcOf(event), engine.camera)) {
      return;
    }
    event.stopImmediatePropagation();
    event.preventDefault();
    dragging = { y: event.clientY, from: offset };
    engine.setCameraEnabled(false);
    gizmo.hot(true);
    container.classList.add("dragging-cut");
  }, { capture: true });

  window.addEventListener("pointermove", (event) => {
    if (dragging) {
      event.stopImmediatePropagation();
      const ray = rayOf(event);
      const along = offsetAlongAxis(
        gizmo.centre.toArray(), direction, ray.origin.toArray(), ray.direction.toArray());
      // Looking straight along the axis (down on a plan cut) there is no
      // closest point: then up and down the screen moves the cut.
      const at = along ?? dragging.from
        + ((dragging.y - event.clientY) / canvas.clientHeight) * (span.max - span.min);
      moveTo(at);
      return;
    }
    if (direction && container.contains(event.target) && event.buttons === 0) {
      const over = gizmo.onArrow(ndcOf(event), engine.camera);
      gizmo.hot(over);
      container.classList.toggle("over-cut", over);
    }
  }, { capture: true });

  const endDrag = (event) => {
    if (!dragging) {
      return;
    }
    event.stopImmediatePropagation();
    dragging = null;
    engine.setCameraEnabled(true);
    gizmo.hot(false);
    container.classList.remove("dragging-cut");
  };
  window.addEventListener("pointerup", endDrag, { capture: true });
  window.addEventListener("pointercancel", endDrag, { capture: true });

  bench.section = {
    choose,
    off,
    get mode() { return mode; },
    get armed() { return armed; },
    get offset() { return offset; },
    get dragging() { return dragging !== null; },
    gizmo,
    plane: cut,
    slider,
  };
  return {
    off,
    takeClick,
    get armed() { return armed; },
    disarm: () => arm(false),
    reset() {
      arm(false);
      off();
      tool.hidden = false;
    },
    /** No model: no cut and no tool. */
    hide() {
      arm(false);
      off();
      tool.hidden = true;
    },
  };
})();

// ------------------------------------------------------------------ picking

/**
 * Picks `{ model, localId }`, or nothing (null). One item at a time across
 * all the models: picking in one lets go of what was picked in another. The
 * pane is told which file the item is from.
 */
async function select(target) {
  if (models.size === 0) {
    return;
  }
  const previous = picked?.model;
  picked = target;
  if (previous && previous !== target?.model && models.has(previous.modelId)) {
    await previous.resetHighlight();
  }
  for (const entry of models.values()) {
    entry.annotations?.mark(target?.annotation ?? null, HIGHLIGHT);
  }
  if (target?.annotation) {
    await selectAnnotation(target);
    return;
  }
  if (target === null) {
    await engine.update();
    post({ type: "select", item: null });
    return;
  }
  await target.model.resetHighlight();
  await target.model.highlight([target.localId], HIGHLIGHT);
  await engine.update();
  const [item] = await target.model.items([target.localId]);
  if (picked !== target) {
    return;
  }
  item.file = models.get(target.model.modelId)?.name ?? "";
  post({ type: "select", item });
}

/**
 * An annotation picked: its properties as fragments has them when it kept the
 * item (it keeps the attributes and sets of an annotation it drew no geometry
 * for, when it keeps them at all), else what the IFC's annotation says itself.
 */
async function selectAnnotation(target) {
  await target.model.resetHighlight();
  await engine.update();
  const { annotation } = target;
  let known = null;
  try {
    [known] = await target.model.items([annotation.id]);
  } catch (error) {
    console.warn("annotation data", error);
  }
  if (picked !== target) {
    return;
  }
  const item = known?.category
    ? known
    : {
      localId: annotation.id, category: "IFCANNOTATION", guid: "", name: annotation.name, type: null,
      attributes: [{ name: "Name", value: annotation.name }], groups: [],
    };
  const texts = annotation.texts.map((x) => x.text).filter(Boolean);
  if (texts.length > 0) {
    item.groups.unshift({ name: "IfcTextLiteral", origin: "instance",
      properties: texts.map((value, i) => ({ name: texts.length > 1 ? `Literal ${i + 1}` : "Literal", value })) });
  }
  item.file = models.get(target.model.modelId)?.name ?? "";
  post({ type: "select", item });
}

/**
 * What is under the pointer: every model is asked, and the hit nearest the
 * camera wins - a model in front hides the one behind it, as on screen.
 */
async function pick(event) {
  if (models.size === 0) {
    return;
  }
  const eye = engine.camera.position;
  let hit = null;
  let model = null;
  for (const entry of [...models.values()]) {
    const found = await entry.model.raycast(event.clientX, event.clientY);
    if (found && (!hit || found.point.distanceTo(eye) < hit.point.distanceTo(eye))) {
      hit = found;
      model = entry.model;
    }
  }
  bench.lastHit = hit && { point: hit.point?.toArray(), normal: hit.normal?.toArray() };
  if (section.takeClick(hit)) {
    return;
  }
  // The annotations are the page's own drawing: asked with three's raycaster,
  // and nearer than the model's hit they win.
  const ray = new THREE.Raycaster();
  const rect = engine.canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1), engine.camera);
  ray.clippingPlanes = engine.clippingPlanes();
  let label = null;
  for (const entry of models.values()) {
    const found = entry.annotations?.hit(ray);
    if (found && (!label || found.distance < label.distance)) {
      label = { ...found, model: entry.model };
    }
  }
  if (label && (!hit || label.distance <= hit.point.distanceTo(eye))) {
    await select({ model: label.model, localId: label.annotation.id, annotation: label.annotation });
    return;
  }
  await select(hit && models.has(model.modelId) ? { model, localId: hit.localId } : null);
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
// The canvas takes keyboard focus on a press, so Esc reaches the page after a click.
engine.canvas.tabIndex = -1;
window.addEventListener("pointerdown", (event) => {
  if (onStage(event)) {
    engine.canvas.focus({ preventScroll: true });
  }
  pressed = event.button === 0 && onStage(event) ? { x: event.clientX, y: event.clientY } : null;
}, { capture: true });
window.addEventListener("pointerup", (event) => {
  if (pressed && event.button === 0 && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 5) {
    pick(event).catch(report);
  }
  pressed = null;
}, { capture: true });
window.addEventListener("keydown", (event) => {
  // Typing in the filter panel's lists is not a shortcut.
  if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) {
    if (event.key === "Escape") {
      event.target.blur();
    }
    return;
  }
  if (event.key === "Escape") {
    // Esc first cancels a "pick face" that is waiting for its click, then
    // closes the filter panel, then clears the SELECTION; a cut that is on
    // stays, as does the filter. The app sends `clear` for an Esc pressed
    // anywhere else in the window (ModelPage).
    if (section.armed) {
      section.disarm();
      return;
    }
    if (filter.open) {
      filter.close();
      return;
    }
    select(null).catch(report);
  } else if (event.key === "f" || event.key === "F") {
    fit().catch(report);
  }
});

// ----------------------------------------------------------------- messages

function receive(message) {
  switch (message.type) {
    case "open": {
      // Queued behind the opens before it, and ADDED to what is on screen.
      const mine = generation;
      const task = queue.then(() => open(message, mine));
      queue = task.catch(() => {});
      task.catch((error) => {
        // An open that was closed on its way fails quietly: its slices are
        // no longer served and its worker is gone, and that is not news.
        // Otherwise the app is told WHICH open failed; the models already
        // on screen stay. A web-ifc abort happened inside the conversion
        // worker, which has been thrown away with it.
        if (mine === generation) {
          post({ type: "failed", id: message.id, message: String(error?.message ?? error) });
        }
      });
      break;
    }
    case "close":
      // Every model off the screen and out of memory, the opens on their way
      // stopped where they are. The page is left as it started: empty.
      generation++;
      stopConversion?.();
      section.hide();
      close()
        .then(() => engine.update())
        .then(() => { bench.stage = "closed"; })
        .catch(report);
      break;
    case "clear":
      section.disarm();
      select(null).catch(report);
      break;
    case "fit":
      fit().catch(report);
      break;
    case "settings":
      if (message.theme === "light" || message.theme === "dark") {
        document.documentElement.dataset.theme = message.theme;
      }
      if (typeof message.spaces === "boolean" && message.spaces !== showSpaces) {
        showSpaces = message.spaces;
        filter.redraw();
        applyVisibility().catch(report);
      }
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
  // A page around the view drives it through window.viewer.
  window.viewer = { receive, protocol: PROTOCOL };
  // The bench: `?model=<url>` opens a model the way the app's `open` would,
  // and `bench.add(url)` opens another beside it.
  bench.receive = receive;
  let opened = 0;
  bench.add = (url) => fetch(`${url}?size`).then((r) => r.json()).then(({ size, cacheKey, frag }) => receive({
    type: "open", id: ++opened, url, name: decodeURIComponent(url.split("/").pop()), size, slice: 32 * 1024 * 1024,
    // ?nocache=1 converts even with a cached copy, to compare the two.
    cacheKey, frag: new URLSearchParams(location.search).has("nocache") ? null : frag,
  }));
  const asked = new URLSearchParams(location.search).get("model");
  if (asked) {
    bench.add(asked).catch(report);
  }
}

window.addEventListener("error", (event) => report(event.error ?? event.message));
window.addEventListener("unhandledrejection", (event) => report(event.reason));

ready.then(() => post({ type: "ready", format: FORMAT, protocol: PROTOCOL })).catch(report);
