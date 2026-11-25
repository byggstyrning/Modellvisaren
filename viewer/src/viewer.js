/**
 * The viewer: one IFC or several side by side, orbit / pan / zoom, a section
 * tool, a filter, and a click on an element gives its properties.
 *
 *   const viewer = createViewer(container, { assets, lang, theme, showSpaces, cache });
 *   viewer.on("select", ({ item }) => ...);
 *   await viewer.open({ name: "A-40.ifc", file });
 *
 * This is the library every app embeds (src/index.js exports it). It DECIDES
 * NOTHING about files or panes: a host hands it models (src/sources.js says in
 * what shapes) and hears back through events; the properties come out as plain
 * JSON (src/engine/props.js) for the host to show however it shows things.
 * Modellvisaren's own page (src/page.js) is one host: it turns the app's
 * WebView2 messages into these calls.
 *
 * Every `open` ADDS a model; `close` empties the view. The opens run one after
 * another, so only one conversion holds web-ifc's memory at a time, and each
 * open's events carry its `id`.
 *
 * Events (`on(type, listener)`; `on` returns the function that stops listening):
 *   ready      {format}                 the viewer can open models
 *   progress   {id, share}              0..1 of an open
 *   opened     {id, name, from}         on screen; from "ifc", "cache" or "fragments" (a .frag given)
 *   cloud-opened {id, name, from}       a point cloud on screen; from "pointcloud" or "pointcloud-preview"
 *   failed     {id?, message}           an open that failed; no id = the viewer's own error
 *   select     {item}                   the picked item's properties, or item null
 *   cached     {key, bytes}             a conversion handed to the cache
 *   cache-bad  {key}                    a cached model that would not load (the IFC was read instead)
 *   navigation {mode}                   "orbit" or "look" (Titta runt): the button, G, setNavigationMode, or a fit
 *
 * The viewer draws two pieces of UI itself, inside its container: the section
 * tool bottom left and the filter behind the gear top right
 * (src/filter-panel.js). IfcAnnotations are drawn too, as the standard means
 * them: their text and lines (src/annotations.js reads them while the model
 * converts, src/annotation-view.js draws them). Fragments alone drops them.
 *
 * Everything That Open does is behind src/engine/ (BESLUT 17).
 */

import * as THREE from "three";
import { createEngine } from "./engine/index.js";
import { AXES, boxPlanes, cloudNormal, extentAround, fitPlane, fromFace, isolationFor, offsetAlongAxis, plane as cutAt, range as cutRange } from "./section.js";
import { createBoxHandles, createBoxOutline, createGizmo } from "./gizmo.js";
import { createUncut, mergeParts } from "./uncut.js";
import { readSlices, readWhole } from "./slices.js";
import { toReader } from "./sources.js";
import { classKey } from "./filter.js";
import { cssColour } from "./engine/colour.js";
import { SCHEMA_NAMES, createFilterPanel } from "./filter-panel.js";
import { packCache, unpackCache } from "./annotations.js";
import { drawAnnotations } from "./annotation-view.js";
import { MARKUP } from "./markup.js";
import { Z_UP, createPointClouds } from "./pointcloud/clouds.js";
import { createCloudPanel } from "./pointcloud/panel.js";
import { isTyping, lookDirection, orbitDistance, panMetres, pinchStep, twoFingers, wheelStep } from "./look.js";
import { createTaps } from "./taps.js";

/**
 * The fragments format the viewer reads and writes, stamped in by build.mjs.
 * A host's cache key must include it: a cached model from another fragments
 * version is never loaded, it is converted again. The suffix: a cache entry is
 * the .frag with the model's annotations after it (annotations.packCache);
 * entries cached before carry none, so they are converted once more rather
 * than shown without their annotations.
 */
// eslint-disable-next-line no-undef
export const FORMAT = `${typeof __FRAGMENTS_FORMAT__ === "string" ? __FRAGMENTS_FORMAT__ : "fragments-dev"}+annotations-2+every-kind-1`;

/** The size of the slices a model is read and converted in. */
const DEFAULT_SLICE = 32 * 1024 * 1024;


// CASE-INSENSITIVE on purpose: fragments keeps the category as the schema
// writes it (`IfcSpace`) in one place and upper-case (`IFCSPACE`) in another,
// and a pattern that matches nothing hides nothing WITHOUT failing - the
// setting just looks dead (Koordinatverktyget, viewer/src/world.js). The
// filter keys every class by its upper-case name (filter.classKey) for the
// same reason.
const SPACES = classKey("IfcSpace");

/** Whether an open's source names an IFC to read (src/sources.js), besides a .frag. */
const hasIfc = (source) => typeof source.read === "function" || Boolean(source.file || source.bytes || source.url);
const ANNOTATIONS = classKey("IfcAnnotation");

/**
 * Puts a viewer in `container` (which it fills) and returns its handle.
 *
 * options:
 *   assets      URL of the folder with fragments-worker.mjs, convert-worker.js and
 *               web-ifc.wasm (the package's assets/), on the page's own origin:
 *               workers cannot load from another. Default "./".
 *   lang        "sv" (default) or "en": the tools' labels and the messages.
 *   theme       "dark" (default) or "light": the tools' default colours (viewer.css).
 *   drawSelection  draw the selected element in the selection colour (default true);
 *               off when the host colours it itself, "select" still follows
 *   showSpaces  draw IfcSpace (default false: a room is a solid box that hides
 *               the building and takes the clicks meant for its walls).
 *   cache       { get(key), put(key, bytes), drop?(key) } for converted models,
 *               used for opens that carry a cacheKey; see README.
 *   slice       bytes per slice a model is read in (default 32 MiB).
 *   lowMemory   for a tablet or phone: the canvas at pixel ratio 1; see engine/index.js
 *   tileCacheBytes  a cap on fragments' cache of geometry not on screen, all models
 *               together (0: fragments' own, ~0.8 GB on an iPad); see engine/index.js
 *   meshCacheBytes  a cap on the meshes each fragments worker keeps decoded (0: fragments'
 *               own, 100 MB x navigator.deviceMemory per worker); see engine/index.js
 *   progress    show an open's progress in the view (default true); off when the
 *               host shows it itself, as Modellvisaren's app does.
 */
export function createViewer(container, options = {}) {
  const english = options.lang === "en";
  const t = (sv, en) => (english ? en : sv);
  const assets = new URL(options.assets ?? "./", document.baseURI).href.replace(/\/?$/, "/");
  const cache = options.cache ?? null;
  const defaultSlice = options.slice ?? DEFAULT_SLICE;
  let showSpaces = Boolean(options.showSpaces);
  const drawSelection = options.drawSelection !== false;

  // ------------------------------------------------------------ events

  const listeners = new Map();
  function on(type, listener) {
    if (!listeners.has(type)) {
      listeners.set(type, new Set());
    }
    listeners.get(type).add(listener);
    return () => listeners.get(type)?.delete(listener);
  }
  function emit(type, detail) {
    for (const listener of listeners.get(type) ?? []) {
      try {
        listener(detail);
      } catch (error) {
        console.error(`viewer "${type}" listener`, error);
      }
    }
  }
  /** An error of the viewer's own, not of one open. */
  function report(error) {
    emit("failed", { message: String(error?.message ?? error) });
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

  // ------------------------------------------------------------ the elements

  const root = document.createElement("div");
  root.className = "mv-root";
  root.lang = english ? "en" : "sv";
  root.dataset.theme = options.theme === "light" ? "light" : "dark";
  root.tabIndex = -1;
  root.innerHTML = MARKUP;
  container.append(root);
  /** One of the viewer's own elements (src/markup.js), never one of the host's. */
  const $ = (name) => root.querySelector(`[data-mv="${name}"]`);
  const stage = $("stage");

  /** Every window listener the viewer adds goes when it is destroyed. */
  const lifetime = new AbortController();
  const { signal } = lifetime;

  const engine = createEngine(stage, {
    assets,
    lowMemory: Boolean(options.lowMemory),
    tileCacheBytes: options.tileCacheBytes ?? 0,
    meshCacheBytes: options.meshCacheBytes ?? 0,
  });

  /**
   * A colour from the theme's tokens (viewer.css): the accent for the cut,
   * the selection colour for what is picked. Read when needed, so a host's
   * own tokens and a theme change take effect.
   */
  const token = (name, fallback) => {
    const value = getComputedStyle(root).getPropertyValue(name).trim();
    return cssColour(value || fallback, fallback);
  };
  const selectionColour = () => token("--_mv-selection", "#2f80ff");

  // ------------------------------------------------------------ the rail

  /**
   * Top right, shown once a model is in: the filter (src/filter-panel.js) and
   * fit (what F does).
   */
  const rail = $("rail");
  const fitButton = $("fit");
  fitButton.title = t("Visa hela modellen (F)", "Fit the model (F)");
  fitButton.addEventListener("click", () => fit());

  // ------------------------------------------------------------ progress

  /**
   * An open on its way in, top centre: what is happening, how far, and the
   * file. Only with `progress` (the default); a host that shows progress its
   * own way turns it off and listens to "progress" itself.
   */
  const progressPill = $("progress");
  const progressLabel = $("progress-label");
  const progressBar = $("progress-bar");
  function showProgress(name, share) {
    if (options.progress === false) {
      return;
    }
    const stageText = debug.stage === "reading cache"
      ? t("Läser in", "Loading")
      : debug.stage === "reading" ? t("Läser", "Reading") : t("Bearbetar", "Processing");
    progressPill.hidden = false;
    progressLabel.textContent = `${stageText} ${name} · ${Math.round(share * 100)} %`;
    progressBar.style.width = `${Math.round(share * 100)}%`;
  }
  const hideProgress = () => {
    progressPill.hidden = true;
  };

  /**
   * For tests and a debugger: the viewer's state, read-only by convention and
   * NOT part of the API - it changes without notice. The canary checks
   * (test/canary/run.mjs) drive the viewer through it.
   */
  const debug = { engine, stage: "starting" };

  // ------------------------------------------------------------ the models

  /**
   * The models on screen, by fragments modelId, each with its file name and its
   * drawn IFC classes (`classes`, filter.drawnClasses). Fragments lays each
   * model after the first in the first one's coordinates (autoCoordinate), so
   * the models of one project stand where they belong to each other.
   */
  const models = new Map();
  /** The picked item: `{ model, localId }`, or null. */
  let picked = null;
  /** Bumped per close, so an open that was closed on its way throws itself away. */
  let generation = 0;
  /** The opens run one after another: one conversion at a time, in the order asked. */
  let queue = Promise.resolve();
  /** The point clouds' opens, one after another, beside the models' (a cloud never waits for a conversion). */
  let cloudQueue = Promise.resolve();
  /** For unique fragments modelIds, and ids for opens the host gave none. */
  let serial = 0;
  /** Throws away the conversion worker that is running, if one is. */
  let stopConversion = null;
  let destroyed = false;

  /**
   * The box around every model and point cloud shown (around them all when none
   * is; empty with none open). A cloud counts by its fit box, which leaves its
   * stray points out (a scanner's reflections metres away), unless `whole`.
   */
  function boxOfAll({ whole = false } = {}) {
    const all = [
      ...[...models.values()].map(({ model }) => ({ shown: model.shown, box: () => model.box })),
      ...[...pointClouds.clouds.values()].map((cloud) => ({ shown: cloud.visible, box: () => pointClouds.boxOf(cloud, { fit: !whole }) })),
    ];
    const shown = all.filter((entry) => entry.shown);
    const box = new THREE.Box3();
    for (const entry of shown.length > 0 ? shown : all) {
      box.union(entry.box());
    }
    return box;
  }

  // ------------------------------------------------------------ point clouds

  /**
   * The point clouds (src/pointcloud/): streamed from MVPC files, drawn beside
   * the models. Each frame the engine draws, they first choose and fetch what
   * to draw (clouds.frame), against the cut the section tool has on.
   */
  const pointClouds = createPointClouds({ scene: engine.scene, requestRender: engine.requestRender });
  debug.pointClouds = pointClouds;
  engine.onBeforeFrame(() => {
    const size = engine.drawingSize();
    pointClouds.frame({ camera: engine.camera, width: size.x, height: size.y, planes: engine.clippingPlanes() });
  });
  engine.setSceneBox(() => boxOfAll({ whole: true }));
  const cloudPanel = createCloudPanel({
    $,
    t,
    pointClouds,
    models: () => [...models.values()].map(({ id, name, model }) => ({ id, name, shown: model.shown })),
    setModelVisible: (id, on) => setModelVisible(id, on),
    setVisible: (id, on) => pointClouds.setVisible(id, on),
    closeOthers: () => filter?.close(),
  });
  /**
   * Where the clouds' project coordinates (metres, Z up) go in the scene. With an
   * IFC open, where that model's own coordinates are (model.frame): a scan placed
   * in the project's coordinates lands on the model, the way a second IFC of the
   * same project does (BESLUT 3). With none, the first cloud's middle is the
   * origin. Kept until the view is emptied; the first IFC to open replaces it.
   */
  let cloudPlacement = null;
  let cloudPlacementFromModel = false;
  async function placeClouds() {
    const first = [...models.values()][0];
    if (first && !cloudPlacementFromModel) {
      try {
        cloudPlacement = (await first.model.frame()).multiply(Z_UP);
        cloudPlacementFromModel = true;
      } catch (error) {
        console.warn("the model's coordinates", error);
      }
    }
    if (!cloudPlacement) {
      const cloud = [...pointClouds.clouds.values()][0];
      if (!cloud) {
        return;
      }
      const { min, max } = cloud.header.fit;
      const centre = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2).applyMatrix4(Z_UP);
      cloudPlacement = new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z).multiply(Z_UP);
    }
    pointClouds.place(cloudPlacement);
  }

  /**
   * Opens a point cloud (an MVPC file, src/pointcloud/format.js) beside what is
   * open. With the `id` of a cloud already open, its file is REPLACED (the app
   * shows a quick preview first and then the finished file): where it is, and
   * whether it is shown, stay.
   */
  async function openCloudNow(source, id, mine) {
    const name = source.name ?? source.file?.name ?? "punktmoln";
    emit("progress", { id, share: 0 });
    const reader = await toReader(source);
    if (mine !== generation) {
      return null;
    }
    let cloud;
    if (pointClouds.clouds.has(id)) {
      cloud = await pointClouds.replace(id, reader);
    } else {
      cloud = await pointClouds.add({ id, name, reader });
      if (mine !== generation) {
        pointClouds.remove(id);
        return null;
      }
    }
    if (!cloud) {
      return null;
    }
    await placeClouds();
    cloudPanel.refresh();
    if (!source.keepView) {
      fit(false);
      section.reset();
    }
    const from = cloud.header.preview ? "pointcloud-preview" : "pointcloud";
    // An event of its own: "opened" is a model's, and a host that reads its `from` knows three kinds.
    emit("cloud-opened", { id, name, from });
    return { id, name, from };
  }

  /**
   * Shows the model or point cloud of open `id`, or hides it (the library's
   * setModelVisible, and the layers panel's checkboxes). A model is hidden
   * whole, apart from what the filter hides item by item, so a filter change
   * leaves it hidden; what is hidden is not picked, and Fit leaves it out.
   */
  function setModelVisible(id, on) {
    if (pointClouds.clouds.has(id)) {
      pointClouds.setVisible(id, on);
      cloudPanel.refresh();
      return;
    }
    const entry = byId(id);
    entry.model.setShown(Boolean(on));
    if (entry.annotations) {
      entry.annotations.group.visible = Boolean(on) && filter.shows(ANNOTATIONS);
    }
    if (!on && picked?.model === entry.model) {
      select(null).catch(report);
    }
    cloudPanel.refresh();
    engine.requestRender();
  }

  /** The model entry of open `id`; throws for an id that is not open. */
  function byId(id) {
    for (const entry of models.values()) {
      if (entry.id === id) {
        return entry;
      }
    }
    throw new Error(`no model open with id ${id}`);
  }

  Object.assign(debug, {
    models: () => [...models.values()],
    box: boxOfAll,
    lookAt: engine.lookAt,
    camera: engine.cameraState,
    capped: engine.capped,
    onScreen: (point) => new THREE.Vector3(...point).project(engine.camera).toArray(),
    select: (localId, index = 0) => {
      const entry = [...models.values()][index];
      return select(entry && localId !== null ? { model: entry.model, localId } : null);
    },
  });

  /** Takes every model off the screen and out of the fragments worker. */
  async function clearModels() {
    picked = null;
    section.off();
    filter.clear();
    onlyGuids = null;
    guidColours = [];
    onlyModels = null;
    colourModels = null;
    uncut.clear();
    uncutKey = "";
    const gone = [...models.values()];
    models.clear();
    pointClouds.clear();
    cloudPlacement = null;
    cloudPlacementFromModel = false;
    cloudPanel.refresh();
    for (const { model, annotations } of gone) {
      annotations?.dispose();
      await engine.dispose(model);
    }
  }

  /**
   * Opens one model. With a cache and a cacheKey, a cached conversion is
   * loaded straight into the fragments worker - no IFC parse at all. Without
   * one, or when the cached one will not load, the IFC is converted, and the
   * result is handed to the cache AFTER the model is on screen.
   * `{ id, name, from }`, or null when a close cancelled it.
   */
  async function openNow(source, id, mine) {
    await engine.ready;
    if (mine !== generation) {
      return null;
    }
    const name = source.name ?? source.file?.name ?? "model.ifc";
    const slice = source.slice ?? defaultSlice;
    const key = source.cacheKey ?? null;
    const modelId = `${++serial}:${name}`;
    const progress = (share) => {
      showProgress(name, share);
      emit("progress", { id, share });
    };
    progress(0);

    let loaded = null;
    let annotations = null;
    let from = "ifc";
    // Whether the bytes loaded are wanted afterwards, for cache.put. Only then
    // does engine.load copy them; otherwise they are handed to the fragments
    // worker as they are - one full copy of the .frag fewer while it opens.
    const caching = Boolean(key && cache);
    const cached = key && cache ? await cache.get(key).catch((error) => {
      console.warn("cache", error);
      return null;
    }) : null;
    if (cached) {
      try {
        ({ loaded, annotations } = await loadCached(cached, slice, modelId, progress, false));
        from = "cache";
      } catch (error) {
        // A cache entry that will not load is the cache's problem, not the
        // model's: say so, drop it, and read the IFC instead.
        console.warn("cached model would not load", error);
        emit("cache-bad", { key });
        await Promise.resolve(cache.drop?.(key)).catch(() => {});
      }
    }
    // A model already converted (a .frag baked elsewhere): loaded as it is, the
    // IFC only when it will not load. What it downloaded goes to the cache.
    let downloaded = null;
    if (!loaded && source.fragments && mine === generation) {
      try {
        ({ loaded, annotations, bytes: downloaded } = await loadCached(source.fragments, slice, modelId, progress, caching));
        from = "fragments";
      } catch (error) {
        if (!hasIfc(source)) {
          throw error;
        }
        console.warn("the .frag would not load; reading the IFC", error);
      }
    }
    if (mine !== generation) {
      if (loaded) {
        await engine.dispose(loaded);
      }
      return null;
    }
    let converted = null;
    if (!loaded) {
      const result = await convert(source, slice, modelId, mine, progress, caching);
      if (!result) {
        return null;
      }
      ({ loaded, annotations } = result);
      converted = result.bytes;
    }
    if (!(await show(loaded, name, mine, annotations, id, source))) {
      return null;
    }
    debug.from = from;
    hideProgress();
    emit("opened", { id, name, from });
    if (downloaded && key && cache && mine === generation) {
      try {
        await cache.put(key, downloaded);
        emit("cached", { key, bytes: downloaded.byteLength });
      } catch (error) {
        console.warn("could not cache the model", error);
      }
    }
    if (converted && key && cache && mine === generation) {
      // The bytes are the worker's output, exactly what was just loaded, with
      // the annotations after them.
      try {
        const packed = packCache(converted, annotations);
        await cache.put(key, packed);
        emit("cached", { key, bytes: packed.byteLength });
      } catch (error) {
        console.warn("could not cache the model", error);
      }
    }
    return { id, name, from };
  }

  /**
   * A cached model, read in slices into one array and loaded into the
   * fragments worker. `keep`: the bytes are wanted afterwards (returned as
   * `bytes`, for the cache); otherwise they go to the worker without a copy and
   * `bytes` is null.
   */
  async function loadCached(cached, slice, modelId, progress, keep) {
    debug.stage = "reading cache";
    const reader = await toReader(cached);
    const bytes = await readWhole(reader, slice, { onProgress: (share) => progress(share * 0.9) });
    const entry = unpackCache(bytes);
    const loaded = await engine.load(entry.frag, modelId, { transfer: !keep });
    progress(1);
    return { loaded, annotations: entry.annotations, bytes: keep ? bytes : null };
  }

  /**
   * Converts the IFC: its slices first (the first third of the progress bar),
   * then web-ifc reads them through a callback while fragments converts (the
   * rest). The slices are dropped as soon as the conversion is done.
   */
  async function convert(source, slice, modelId, mine, progress, keep) {
    debug.stage = "reading";
    const reader = await toReader(source);
    const slices = await readSlices(reader, slice, { onProgress: (share) => progress(share / 3) });
    if (mine !== generation) {
      return null;
    }
    debug.stage = "converting";
    let bytes;
    let annotations;
    try {
      ({ bytes, annotations } = await convertInWorker(slices, slice, (share) => progress(1 / 3 + (share * 2) / 3)));
    } catch (error) {
      throw tooBig(error, reader.size);
    }
    if (mine !== generation) {
      return null;
    }
    // With a cache, engine.load copies the bytes: they are wanted for it
    // afterwards. Without one they go to the fragments worker as they are.
    const loaded = await engine.load(bytes, modelId, { transfer: !keep });
    if (mine !== generation) {
      await engine.dispose(loaded);
      return null;
    }
    return { loaded, bytes: keep ? bytes : null, annotations };
  }

  /**
   * Runs the conversion in convert-worker.js. The slices are TRANSFERRED to it
   * (the viewer keeps no copy) and the converted bytes are transferred back.
   * One worker per conversion, closed afterwards: a WebAssembly abort (a model
   * too big for web-ifc's 4 GB) leaves its module unusable, and a worker that is
   * thrown away takes that with it - the page never needs restarting.
   */
  function convertInWorker(slices, slice, onProgress) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL("convert-worker.js", assets));
      debug.converter = worker;
      const finish = () => {
        worker.terminate();
        debug.converter = null;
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
        wasmPath: assets,
        webIfc: engine.webIfcSettings(),
      }, slices.map((part) => part.buffer));
    });
  }

  /**
   * Puts a loaded model on screen beside the ones already there, and frames
   * them all. False when a close came while it was being put up.
   */
  async function show(model, name, mine, annotations, id, source = {}) {
    models.set(model.modelId, { model, name, id, noSpaces: source.showSpaces === false });
    debug.stage = "converted";
    const entry = models.get(model.modelId);
    entry.classes = await classesOf(model);
    if (annotations?.annotations?.length > 0) {
      entry.annotations = drawAnnotations(annotations, model, { theme: root.dataset.theme });
      engine.scene.add(entry.annotations.group);
      // A row in the filter even when fragments drew none of them.
      const known = entry.classes.get(ANNOTATIONS);
      entry.classes.set(ANNOTATIONS, {
        name: known?.name ?? "IfcAnnotation",
        ids: known?.ids ?? [],
        count: Math.max(known?.ids.length ?? 0, entry.annotations.count),
      });
    }
    debug.annotations = annotations ?? null;
    filter.refresh();
    cloudPanel.refresh();
    await inTurn(async () => {
      // Opening: frames are not held while the model streams in (engine/model.js, setHidden),
      // so its tiles go to the GPU as they arrive (engine/index.js, keepDraining).
      await applyVisibility(model, { opening: true });
      await applyColours(entry);
    });
    debug.stage = "updating";
    await engine.update();
    // Clouds opened before any model move onto it.
    if (pointClouds.clouds.size > 0 && !cloudPlacementFromModel) {
      await placeClouds();
    }
    debug.stage = "fitting";
    if (!source.keepView) {
      fit(false);
    }
    if (mine !== generation) {
      // Closed while it was being put up: the close has taken it down again.
      return false;
    }
    // The cut's range was the box of the models before this one: it starts over.
    if (!source.keepView) {
      section.reset();
    }
    debug.stage = "opened";
    return true;
  }

  /**
   * Frames every model, on the models' own boxes: they are known before every
   * tile has streamed in. The zoom limits, and waiting for a view that has no
   * size yet, are the engine's (engine.fit).
   */
  function fit(smooth = true) {
    engine.fit(boxOfAll(), smooth);
  }

  // ------------------------------------------------------- spaces and filter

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
    $,
    models,
    t,
    changed: () => applyVisibility().catch(report),
    locked: (k) => k === SPACES && !showSpaces,
  });
  debug.filter = filter;

  /** The host's elements, by GlobalId (showOnlyGuids, setGuidColours). Kept for models opened later. */
  let onlyGuids = null;
  let guidColours = [];
  const uncut = createUncut(engine.scene);
  debug.uncut = uncut;
  /** What was last asked for (setUncutGuids), so the same again costs nothing. */
  let uncutKey = "";
  /** The opens they apply to, as a list of ids; null: every model. */
  let onlyModels = null;
  let colourModels = null;
  /** One host call at a time: each rewrites a model's visibility or colours in several worker calls. */
  let hostWork = Promise.resolve();
  const inTurn = (work) => {
    const task = hostWork.then(work);
    hostWork = task.catch(() => {});
    return task;
  };

  /** The host's colours on a model, by GlobalId; a selected item stays drawn as selected. */
  async function applyColours(entry) {
    const { model } = entry;
    const groups = [];
    for (const { guids, colour, opacity } of !colourModels || colourModels.includes(entry.id) ? guidColours : []) {
      const ids = (await model.localIdsOf(guids)).filter((id) => id !== null && id !== undefined);
      if (ids.length > 0) {
        groups.push({ ids, colour, opacity });
      }
    }
    const changed = await model.paint(groups);
    if (drawSelection && picked?.model === model && !picked.annotation && changed.has(picked.localId)) {
      await model.select(picked.localId, selectionColour());
      await engine.update();
    }
  }

  /**
   * Puts what is hidden on screen, in one model or in every model: the IfcSpaces
   * unless the setting shows them, whatever the filter hides, and what the host
   * did not name in showOnlyGuids. Hidden
   * elements are not picked either; one that is selected when it is hidden is
   * let go. Never fails a model: one that will not answer is drawn whole.
   */
  async function applyVisibility(only, { opening = false } = {}) {
    for (const entry of only ? [models.get(only.modelId)] : [...models.values()]) {
      if (!entry) {
        continue;
      }
      const { model } = entry;
      try {
        debug.spaces = entry.classes?.get(SPACES)?.ids.length ?? 0;
        const annotationsOn = filter.shows(ANNOTATIONS) && entry.model.shown;
        if (entry.annotations && entry.annotations.group.visible !== annotationsOn) {
          entry.annotations.group.visible = annotationsOn;
          engine.requestRender();
        }
        const hidden = filter.hiddenIn(entry, (k) => k === SPACES && (!showSpaces || entry.noSpaces));
        if (onlyGuids && (!onlyModels || onlyModels.includes(entry.id))) {
          const kept = new Set(await model.localIdsOf(onlyGuids));
          for (const id of await model.drawnIds()) {
            if (!kept.has(id)) {
              hidden.add(id);
            }
          }
        }
        // Isolera, on top of it all: of what would be drawn, only these.
        const alone = section?.isolated;
        if (alone) {
          const kept = new Set(await model.localIdsOf(alone));
          for (const id of await model.drawnIds()) {
            if (!kept.has(id)) {
              hidden.add(id);
            }
          }
        }
        await model.setHidden(hidden, { holdFrames: !opening });
        if (picked?.model === model && hidden.has(picked.localId)) {
          await select(null);
        }
      } catch (error) {
        console.warn("visibility", error);
      }
    }
  }

  // ------------------------------------------------------------------ section

  /**
   * The section tool, bottom left: one cut at a time. Plan (horizontal) or
   * FACE: arm it, click a face in the model, and the cut
   * is laid on that face, facing the viewer, so what is in front of it is cut
   * away. The slider then moves the cut along its direction, the flip keeps the
   * other side. The arithmetic is src/section.js.
   *
   * A point cloud alone is cut too. A click on a scan has no face: the cut
   * lies along the plane fitted to the points around the clicked one,
   * snapped level or plumb, just in front of them (scanSurface below).
   *
   * The plane is a renderer clipping plane, so it cuts every model drawn, and
   * the engine hands it to each model's worker so picking agrees with what is
   * on screen. The point clouds read the same planes each frame
   * (clouds.frame, their own clipping uniforms: src/pointcloud/material.js).
   *
   * The cut is also DRAWN (src/gizmo.js): a translucent plane where it is, and a
   * double arrow through it that is grabbed and dragged along the cut's
   * direction. A press on the arrow is the drag's alone - not an orbit, not a
   * pick - and the slider follows it.
   *
   * MORE FACES: while a face cut is on, "+" arms the pick again, and the next
   * face clicked becomes the cut that moves while the one before stays where it
   * is (`kept`). Each is one more renderer clipping plane, so together they cut
   * away what is in front of any of them. "Klicka yta" pressed again, Plan, the
   * Box, or a reset takes them all off; `Esc` (or a click on nothing) leaves
   * the cuts as they were.
   */
  const section = (() => {
    const tool = $("section");
    const slider = $("section-slider");
    const flip = $("section-flip");
    const addButton = $("section-add");
    const buttons = [...tool.querySelectorAll("button[data-axis]")];
    const cut = new THREE.Plane();
    /** Earlier face cuts, fixed where they were when "+" picked the next one. */
    const kept = [];
    /** The active cut's name ("plan", "face") or null. */
    let mode = null;
    let direction = null;
    let flipped = false;
    /** True between pressing "face" and clicking a face in the model. */
    let armed = false;
    /** Armed by "+": the face clicked adds a cut instead of replacing it. */
    let adding = false;
    let span = { min: 0, max: 1 };
    const accent = () => `#${token("--_mv-accent", "#e8735a").getHexString()}`;
    const gizmo = createGizmo(engine.overlay, accent());
    const boxOutline = createBoxOutline(engine.overlay, accent());
    const boxHandles = createBoxHandles(engine.overlay);
    const axisButtons = [...tool.querySelectorAll("button[data-box-axis]")];
    /** The box as it is drawn and cut now. */
    const boxExtent = new THREE.Box3();
    /** The axes with arrows on their sides. */
    const boxAxes = new Set();
    /** While an arrow is being dragged: `{ side, y, from }`. */
    let boxDrag = null;
    /** A box is never thinner than this, in metres. */
    const BOX_THINNEST = 0.1;
    const boxButton = $("section-box");
    const boxCut = Array.from({ length: 6 }, () => new THREE.Plane());
    /** The section box is on. */
    let boxOn = false;
    /** What it goes around when the host named it (setBoxTarget); else the selected element. */
    let boxTarget = null;
    let selectedGuid = null;
    const target = () => boxTarget ?? (selectedGuid ? [selectedGuid] : []);
    /**
     * Isolera, beside the Box: only what the Box would go around is drawn - the selected element, or what
     * the host named (setBoxTarget: in the Ritning tab what is lit, a group of the table say) - until it is
     * pressed again. While it is on, a new target the host names is isolated instead (another row of the
     * table); a target cleared leaves it as it is, and so does a click in the 3D view (`follow: false`), which
     * can only hit what is isolated: one click does not narrow it to one element (isolationFor).
     */
    const isolateButton = $("section-isolate");
    let isolated = null;
    const refreshBox = () => {
      boxButton.disabled = !boxOn && target().length === 0;
      boxButton.classList.toggle("on", boxOn);
      isolateButton.disabled = !isolated && target().length === 0;
      isolateButton.classList.toggle("on", Boolean(isolated));
    };
    function isolate(guids) {
      isolated = guids && guids.length > 0 ? [...guids] : null;
      refreshBox();
      emit("isolate", { guids: isolated });
      return inTurn(() => applyVisibility());
    }
    /** The arrow lit or not; the view draws on demand, so a frame is asked for. */
    const hot = (on) => {
      gizmo.hot(on);
      engine.requestRender();
    };
    /** The cut's current offset along `direction`, in scene metres. */
    let offset = 0;
    /** While the arrow is being dragged: where the press started. */
    let dragging = null;

    $("section-title").textContent = t("Snitt", "Section");
    const LABELS = {
      plan: [t("Plan", "Plan"), t("Horisontellt snitt, som en planritning", "Horizontal cut, like a plan drawing")],
      face: [t("Klicka yta", "Pick face"), t(
        "Klicka sedan på en yta i modellen eller punktmolnet: snittet läggs i ytan och skär bort det som är framför den",
        "Then click a face in the model or the point cloud: the cut is laid on that face and removes what is in front of it")],
    };
    for (const button of buttons) {
      const [label, hint] = LABELS[button.dataset.axis];
      button.querySelector("span").textContent = label;
      button.title = hint;
    }
    addButton.title = t(
      "Ett snitt till: klicka sedan på en yta till. Snitten som redan finns ligger kvar",
      "One more cut: then click another face. The cuts already on stay");
    addButton.setAttribute("aria-label", addButton.title);
    boxButton.querySelector("span").textContent = t("Box", "Box");
    boxButton.title = t(
      "Snittbox runt det valda: visar bara det som finns där och en liten bit utanför",
      "Section box around the selection: shows only what is there and a little outside it");
    isolateButton.querySelector("span").textContent = t("Isolera", "Isolate");
    isolateButton.title = t(
      "Visa bara det valda i modellen. Tryck igen för att visa allt",
      "Show only the selection in the model. Press again to show everything");
    isolateButton.addEventListener("click", () => {
      isolate(isolated ? null : target()).catch(report);
    });
    refreshBox();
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
      refreshAdd();
      // Exactly where asked (a face cut starts IN the face), not rounded to
      // the slider's thousandths; moveTo sets the slider from it.
      moveTo(offset === undefined ? (span.min + span.max) / 2 : offset);
    }

    /** `add`: armed by "+", so the face clicked adds a cut (see takeClick). */
    function arm(on, add = false) {
      armed = on;
      adding = on && add;
      stage.classList.toggle("picking-face", on);
      tool.classList.toggle("armed", on);
      tool.classList.toggle("adding", adding);
      mark(on ? "face" : mode);
    }

    /** "+" shows while a face cut is on; how many cuts there are is in its label. */
    function refreshAdd() {
      tool.classList.toggle("face-cut", mode === "face");
      addButton.querySelector("span").textContent = kept.length > 0 ? String(kept.length + 1) : "";
    }

    /** The active cut stays where it is, as one of the kept ones. */
    function keep() {
      const plane = cut.clone();
      kept.push(plane);
      engine.setCut(plane, true);
    }

    /** Takes the kept cuts off (the active one is off()'s). */
    function dropKept() {
      for (const plane of kept.splice(0)) {
        engine.setCut(plane, false);
      }
      refreshAdd();
    }

    function add() {
      if (mode !== "face") {
        return;
      }
      boxOff();
      // Pressed again while waiting for the face: no more cut after all.
      arm(!adding, true);
    }

    function choose(name) {
      // A model or a scan to cut: a cut through a scan alone is as useful as through a model.
      if (models.size === 0 && pointClouds.clouds.size === 0) {
        return;
      }
      if (name !== "face") {
        dropKept();
      }
      if (name === "face") {
        // Pressed again while armed, or while a face cut is on: off.
        if (armed || mode === "face") {
          arm(false);
          off();
        } else {
          boxOff();
          arm(true);
        }
        return;
      }
      if (!AXES[name]) {
        return;
      }
      boxOff();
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
      const more = adding && mode === "face";
      arm(false);
      if (!hit || !hit.point) {
        return true;
      }
      const view = hit.point.clone().sub(engine.camera.position).normalize();
      // A hit with no normal still gets a cut: square to the line of sight.
      const normal = hit.normal ? hit.normal.toArray() : view.clone().negate().toArray();
      const face = fromFace(normal, hit.point.toArray(), view.toArray());
      if (more) {
        keep();
      } else {
        dropKept();
      }
      // A scan's points scatter about their surface: the cut goes just in front of them (scanSurface).
      place("face", face.direction, face.offset + (hit.margin ?? 0));
      return true;
    }

    /** The box around `guids`: the cut's six planes, the outline, and the view moved onto it. */
    async function boxAround(guids) {
      const around = new THREE.Box3();
      for (const { model } of models.values()) {
        const ids = (await model.localIdsOf(guids)).filter((id) => id !== null && id !== undefined);
        if (ids.length > 0) {
          around.union(await model.boxOf(ids));
        }
      }
      if (around.isEmpty()) {
        return false;
      }
      const extent = extentAround({ min: around.min.toArray(), max: around.max.toArray() }, options.boxMargin ?? 1, options.boxTop, options.boxBottom);
      boxExtent.min.fromArray(extent.min);
      boxExtent.max.fromArray(extent.max);
      if (!boxOn) {
        boxOn = true;
        arm(false);
        off();
        for (const plane of boxCut) {
          engine.setCut(plane, true);
        }
        tool.classList.add("boxing");
      }
      showExtent();
      engine.frame(boxExtent);
      refreshBox();
      return true;
    }

    /** The cut, the outline and the arrows where `boxExtent` says. */
    function showExtent() {
      boxPlanes({ min: boxExtent.min.toArray(), max: boxExtent.max.toArray() }).forEach(({ normal, constant }, i) => {
        boxCut[i].normal.set(...normal);
        boxCut[i].constant = constant;
      });
      boxOutline.place(boxExtent);
      boxHandles.place(boxExtent, boxAxes);
      boxHandles.fitToView(engine.camera, engine.canvas.clientHeight);
      engine.update();
      emit("section-box", { on: true, box: { min: boxExtent.min.toArray(), max: boxExtent.max.toArray() } });
    }

    /** Arrows on `axis`'s sides, or, if it has them, none. The other axes keep theirs. */
    function toggleAxis(axis) {
      if (!boxAxes.delete(axis)) {
        boxAxes.add(axis);
      }
      for (const button of axisButtons) {
        button.classList.toggle("on", boxAxes.has(Number(button.dataset.boxAxis)));
      }
      showExtent();
    }

    /** One side of the box to `at`, along `axis`, never past the other side. */
    function moveSide(axis, side, at) {
      if (side === 0) {
        boxExtent.min.setComponent(axis, Math.min(at, boxExtent.max.getComponent(axis) - BOX_THINNEST));
      } else {
        boxExtent.max.setComponent(axis, Math.max(at, boxExtent.min.getComponent(axis) + BOX_THINNEST));
      }
      showExtent();
    }

    function boxOff() {
      if (!boxOn) {
        return;
      }
      boxOn = false;
      for (const plane of boxCut) {
        engine.setCut(plane, false);
      }
      boxOutline.hide();
      boxAxes.clear();
      boxHandles.place(boxExtent, boxAxes);
      for (const button of axisButtons) {
        button.classList.remove("on");
      }
      tool.classList.remove("boxing");
      refreshBox();
      engine.update();
      emit("section-box", { on: false, box: null });
    }

    boxButton.addEventListener("click", () => {
      if (boxOn) {
        boxOff();
      } else {
        boxAround(target()).catch(report);
      }
    });
    for (const button of axisButtons) {
      button.title = t("Pilar på boxens sidor: dra för att ändra dess storlek", "Arrows on the box's sides: drag to resize it");
      button.addEventListener("click", () => toggleAxis(Number(button.dataset.boxAxis)));
    }

    /** Every cut off: the active one and the kept ones. */
    function off() {
      if (adding) {
        arm(false);
      }
      dropKept();
      mode = null;
      direction = null;
      gizmo.hide();
      engine.setCut(cut, false);
      tool.classList.remove("active");
      mark(armed ? "face" : null);
      refreshAdd();
      engine.update();
    }

    for (const button of buttons) {
      button.addEventListener("click", () => choose(button.dataset.axis));
    }
    addButton.addEventListener("click", add);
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
    engine.onCameraMove(() => {
      gizmo.fitToView(engine.camera, canvas.clientHeight);
      boxHandles.fitToView(engine.camera, canvas.clientHeight);
    });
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

    // A drag keeps to the pointer that started it: a second finger never moves the cut.
    window.addEventListener("pointerdown", (event) => {
      if (boxDrag || dragging) {
        return;
      }
      const touch = event.pointerType === "touch";
      const arrow = event.button === 0 && stage.contains(event.target) ? boxHandles.hit(ndcOf(event), engine.camera, touch) : null;
      if (arrow) {
        event.stopImmediatePropagation();
        event.preventDefault();
        boxDrag = { ...arrow, id: event.pointerId, y: event.clientY, from: (arrow.side === 0 ? boxExtent.min : boxExtent.max).getComponent(arrow.axis) };
        engine.setCameraEnabled(false);
        boxHandles.hot(arrow.axis);
        engine.requestRender();
        stage.classList.add("dragging-cut");
        return;
      }
      if (event.button !== 0 || !direction || !stage.contains(event.target)
          || !gizmo.onArrow(ndcOf(event), engine.camera, touch)) {
        return;
      }
      event.stopImmediatePropagation();
      event.preventDefault();
      dragging = { id: event.pointerId, y: event.clientY, from: offset };
      engine.setCameraEnabled(false);
      hot(true);
      stage.classList.add("dragging-cut");
    }, { capture: true, signal });

    window.addEventListener("pointermove", (event) => {
      if ((boxDrag && event.pointerId !== boxDrag.id) || (dragging && event.pointerId !== dragging.id)) {
        // Another finger, while one drags the cut: neither the cut nor the camera follows it.
        event.stopImmediatePropagation();
        return;
      }
      if (boxDrag) {
        event.stopImmediatePropagation();
        const ray = rayOf(event);
        const along = offsetAlongAxis(boxHandles.centre(boxDrag.axis, boxDrag.side).toArray(),
          new THREE.Vector3().setComponent(boxDrag.axis, 1).toArray(), ray.origin.toArray(), ray.direction.toArray());
        // Looking straight along the axis there is no closest point: up and down the screen moves the side.
        moveSide(boxDrag.axis, boxDrag.side, along ?? boxDrag.from
          + ((boxDrag.y - event.clientY) / canvas.clientHeight) * boxExtent.getSize(new THREE.Vector3()).length());
        return;
      }
      if (boxAxes.size > 0 && stage.contains(event.target) && event.buttons === 0) {
        const over = boxHandles.hit(ndcOf(event), engine.camera);
        boxHandles.hot(over?.axis ?? null);
        stage.classList.toggle("over-cut", over !== null);
        engine.requestRender();
      }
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
      if (direction && stage.contains(event.target) && event.buttons === 0) {
        const over = gizmo.onArrow(ndcOf(event), engine.camera);
        hot(over);
        stage.classList.toggle("over-cut", over);
      }
    }, { capture: true, signal });

    const endDrag = (event) => {
      if ((boxDrag && event.pointerId !== boxDrag.id) || (dragging && event.pointerId !== dragging.id)) {
        return;
      }
      if (boxDrag) {
        event.stopImmediatePropagation();
        boxDrag = null;
        engine.setCameraEnabled(true);
        boxHandles.hot(null);
        engine.requestRender();
        stage.classList.remove("dragging-cut");
        return;
      }
      if (!dragging) {
        return;
      }
      event.stopImmediatePropagation();
      dragging = null;
      engine.setCameraEnabled(true);
      hot(false);
      stage.classList.remove("dragging-cut");
    };
    window.addEventListener("pointerup", endDrag, { capture: true, signal });
    window.addEventListener("pointercancel", endDrag, { capture: true, signal });

    debug.section = {
      choose,
      add,
      off,
      get mode() { return mode; },
      get armed() { return armed; },
      get adding() { return adding; },
      /** The kept face cuts, as `{ normal, constant }`. */
      get kept() { return kept.map((p) => ({ normal: p.normal.toArray(), constant: p.constant })); },
      get offset() { return offset; },
      get dragging() { return dragging !== null; },
      gizmo,
      boxHandles,
      boxExtent,
      plane: cut,
      slider,
    };
    return {
      off,
      takeClick,
      get armed() { return armed; },
      disarm: () => arm(false),
      boxOff,
      get boxOn() { return boxOn; },
      isolate,
      /** The elements that alone are drawn (Isolera), by GlobalId, or null. */
      get isolated() { return isolated; },
      /** What the box goes around from now on; a box that is on moves there, and Isolera, if on, follows (isolationFor). */
      setBoxTarget(guids, { follow = true } = {}) {
        boxTarget = guids ? [...guids] : null;
        const next = isolationFor(isolated, boxTarget, follow);
        refreshBox();
        const box = boxOn && target().length > 0 ? boxAround(target()) : Promise.resolve(false);
        return next ? Promise.all([box, isolate(next)]).then(([moved]) => moved) : box;
      },
      /** The element selected now, by GlobalId, or null. */
      selected(guid) {
        selectedGuid = guid;
        refreshBox();
      },
      boxAround,
      /** The theme changed: the cut in the new accent. */
      retint() {
        gizmo.setAccent(accent());
        boxOutline.setAccent(accent());
        engine.requestRender();
      },
      reset() {
        arm(false);
        boxOff();
        off();
        isolated = null;
        refreshBox();
        tool.hidden = false;
        rail.hidden = false;
      },
      /** No model: no cut and no tool. */
      hide() {
        arm(false);
        boxOff();
        off();
        isolated = null;
        refreshBox();
        tool.hidden = true;
        rail.hidden = true;
      },
    };
  })();

  // ------------------------------------------------------------------ picking

  /**
   * Picks `{ model, localId }`, or nothing (null). One item at a time across
   * all the models: picking in one lets go of what was picked in another. The
   * item says which file it is from.
   */
  async function select(target) {
    if (models.size === 0) {
      return;
    }
    const previous = picked;
    picked = target;
    const same = previous && target && previous.model === target.model && previous.localId === target.localId;
    if (drawSelection && previous && !same && models.has(previous.model.modelId)) {
      await previous.model.unselect(previous.localId);
    }
    for (const entry of models.values()) {
      entry.annotations?.mark(target?.annotation ?? null, selectionColour());
    }
    if (target?.annotation) {
      await selectAnnotation(target);
      return;
    }
    if (target === null) {
      section.selected(null);
      await engine.update();
      emit("select", { item: null });
      return;
    }
    if (drawSelection) {
      await target.model.select(target.localId, selectionColour());
      await engine.update();
    }
    const [item] = await target.model.items([target.localId]);
    if (picked !== target) {
      return;
    }
    item.file = models.get(target.model.modelId)?.name ?? "";
    section.selected(item.guid || null);
    emit("select", { item });
  }

  /**
   * An annotation picked: its properties as fragments has them when it kept the
   * item (it keeps the attributes and sets of an annotation it drew no geometry
   * for, when it keeps them at all), else what the IFC's annotation says itself.
   */
  async function selectAnnotation(target) {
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
    emit("select", { item });
  }

  /**
   * A point of a scan clicked: what the properties pane shows of it - the file,
   * and where the point is in the project's coordinates (the scan's own, metres,
   * Z up), which is what is compared with a drawing or a survey.
   */
  async function selectPoint({ point, cloud }) {
    if (models.size > 0) {
      await select(null);
    }
    const project = point.clone().applyMatrix4(cloud.group.matrixWorld.clone().invert());
    const metres = (v) => v.toLocaleString(english ? "en-GB" : "sv-SE", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
    const item = {
      localId: null,
      category: t("Punktmoln", "Point cloud"),
      guid: "",
      name: cloud.name,
      type: null,
      file: cloud.name,
      attributes: [
        { name: "X", value: metres(project.x) },
        { name: "Y", value: metres(project.y) },
        { name: "Z", value: metres(project.z) },
      ],
      groups: [{
        name: t("Punktmoln", "Point cloud"),
        origin: "instance",
        properties: [
          { name: t("Punkter", "Points"), value: cloud.header.points.toLocaleString(english ? "en-GB" : "sv-SE") },
          { name: t("Färg", "Colour"), value: cloud.header.colour ? t("ja", "yes") : t("nej", "no") },
        ],
      }],
      point: project.toArray(),
    };
    emit("select", { item });
  }

  /** Pixels around a clicked point of a scan whose points a surface is fitted to. */
  const SCAN_REACH = 15;

  /**
   * The surface a scan's clicked point (`point`, from clouds.pick) lies on, for
   * a face cut: `{ normal, margin }`. The normal is section.js cloudNormal's (a
   * plane fitted to the drawn points within SCAN_REACH pixels, snapped level or
   * plumb). A scan's surface is a few millimetres thick: a cut laid exactly in it
   * takes away half its points, so it goes `margin` in front of them (three times
   * their spread off the plane, at least 5 mm).
   */
  function scanSurface(point, projection) {
    const eye = engine.camera.position;
    const distance = point.point.distanceTo(eye);
    const radius = Math.max((SCAN_REACH * distance) / projection, 0.02);
    const points = pointClouds.around(point.cloud, point.point, radius);
    const fitted = fitPlane(points);
    const view = point.point.clone().sub(eye).normalize().toArray();
    const normal = cloudNormal(fitted, view);
    let spread = 0;
    if (fitted) {
      const c = [0, 1, 2].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length);
      const off = points.map((p) => (p[0] - c[0]) * normal[0] + (p[1] - c[1]) * normal[1] + (p[2] - c[2]) * normal[2]);
      spread = Math.sqrt(off.reduce((sum, d) => sum + d * d, 0) / off.length);
    }
    const margin = Math.max(3 * spread, 0.005);
    debug.lastScanFit = { radius, points: points.length, fitted, normal, margin };
    return { normal: new THREE.Vector3(...normal), margin };
  }

  /**
   * What is under the pointer: every model is asked, and the hit nearest the
   * camera wins - a model in front hides the one behind it, as on screen.
   */
  async function pick(event) {
    if (models.size === 0 && pointClouds.clouds.size === 0) {
      return;
    }
    const eye = engine.camera.position;
    let hit = null;
    let model = null;
    for (const entry of [...models.values()]) {
      if (!entry.model.shown) {
        continue;
      }
      const found = await entry.model.raycast(event.clientX, event.clientY);
      if (found && (!hit || found.point.distanceTo(eye) < hit.point.distanceTo(eye))) {
        hit = found;
        model = entry.model;
      }
    }
    const ray = new THREE.Raycaster();
    const rect = engine.canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1), engine.camera);
    ray.clippingPlanes = engine.clippingPlanes();
    // A point of a scan in front of the model is what was clicked: the scan is
    // what is seen there.
    const projection = rect.height / (2 * Math.tan(THREE.MathUtils.degToRad(engine.camera.fov) / 2));
    const point = pointClouds.pick(ray.ray, { projection, pixels: 5, planes: engine.clippingPlanes() });
    const pointFirst = point && (!hit || point.point.distanceTo(eye) < hit.point.distanceTo(eye));
    if (pointFirst) {
      // A scan has no faces: for a face cut, the surface the points around the click lie on.
      const surface = section.armed ? scanSurface(point, projection) : null;
      hit = { point: point.point, normal: surface?.normal ?? null, margin: surface?.margin ?? 0, cloud: point.cloud };
      model = null;
    }
    debug.lastHit = hit && { point: hit.point?.toArray(), normal: hit.normal?.toArray(), cloud: Boolean(hit.cloud) };
    if (section.takeClick(hit)) {
      return;
    }
    if (pointFirst) {
      await selectPoint(point);
      return;
    }
    // The annotations are the viewer's own drawing: asked with three's
    // raycaster, and nearer than the model's hit they win.
    let label = null;
    for (const entry of models.values()) {
      const found = entry.model.shown ? entry.annotations?.hit(ray) : null;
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
   * pointer on the canvas and the release never bubbled up to the stage: a
   * drag orbited and a click selected nothing. A synthetic event dispatched on
   * the stage in a test passes either way, which is how it got through the
   * bench once.
   */
  // Which presses are taps (src/taps.js): with fingers, one finger only, so a pinch or a
  // two-finger pan never ends in a selection.
  const taps = createTaps();
  const onStage = (event) => stage.contains(event.target);
  // The canvas takes keyboard focus on a press, so Esc and F reach the viewer after a click.
  engine.canvas.tabIndex = -1;
  window.addEventListener("pointerdown", (event) => {
    if (onStage(event)) {
      engine.canvas.focus({ preventScroll: true });
    }
    taps.down(event, onStage(event));
  }, { capture: true, signal });
  window.addEventListener("pointerup", (event) => {
    if (taps.up(event)) {
      pick(event).catch(report);
    }
  }, { capture: true, signal });
  window.addEventListener("pointercancel", (event) => taps.cancel(event), { capture: true, signal });

  // ------------------------------------------------------------- looking around

  /**
   * Orbit or Titta runt (look around, src/look.js): the rail's globe button and
   * G switch. The globe stands for Orbit: lit by default, off in Titta runt.
   * Looking around, a drag turns the camera where it stands, the way
   * one looks around a room; the wheel moves it toward the cursor and back; the
   * right and middle buttons pan, as in Orbit. No key moves it. Switching moves
   * nothing: into the mode the camera stays put, and back to Orbit the orbit
   * point goes onto what is straight ahead. The camera is still
   * camera-controls' (engine.enterLook), so picking, the cut, the filter and the
   * point clouds work the same in both. A fit or a frame (F, frameGuids, the
   * section box) goes back to Orbit.
   */
  // The globe is Orbit: lit (pressed) in Orbit, the default, and off in Titta runt.
  // Its data-mv stays "look", the handle hosts and the canary know it by.
  const lookButton = $("look");
  lookButton.title = t(
    "Orbit (på): dra för att snurra runt modellen. Stäng av för Titta runt: dra för att vända blicken där kameran står, hjulet går framåt och bakåt, höger- eller mittknappen panorerar (G)",
    "Orbit (on): drag to turn about the model. Switch off for Look around: drag to turn the view where the camera stands, the wheel moves forward and back, the right or middle button pans (G)");
  lookButton.addEventListener("click", () => {
    setNavigationMode(engine.navigation === "look" ? "orbit" : "look").catch(report);
  });

  /** The bounding-sphere radius of what is shown, for the wheel's step; 10 m with nothing open. */
  const radiusOfAll = () => {
    const box = boxOfAll();
    return box.isEmpty() ? 10 : box.getBoundingSphere(new THREE.Sphere()).radius;
  };

  /** The nearest surface of the shown models along a ray (engine raycastAlong), or null. */
  async function castAlong(origin, direction) {
    let best = null;
    for (const entry of models.values()) {
      if (!entry.model.shown) {
        continue;
      }
      try {
        const hit = await entry.model.raycastAlong(origin, direction);
        if (hit && (!best || hit.distance < best.distance)) {
          best = hit;
        }
      } catch (error) {
        console.warn("look raycast", error);
      }
    }
    return best;
  }

  /** The switches run one after another: each waits for the raycast of the one before. */
  let switching = Promise.resolve();
  function setNavigationMode(mode) {
    const task = switching.then(() => switchNavigation(mode));
    switching = task.catch(() => {});
    return task;
  }

  /**
   * Into Titta runt the camera stays where it is, looking the way it looked (a
   * view steeper than 85°, a plan, is tipped back to 85°). Back to Orbit the
   * orbit point goes onto what is straight ahead, or a room's depth ahead
   * (look.orbitDistance); the camera does not move.
   */
  async function switchNavigation(mode) {
    if (mode !== "look" && mode !== "orbit") {
      throw new Error(`no navigation mode "${mode}": "orbit" or "look"`);
    }
    if (mode === engine.navigation) {
      return mode;
    }
    const { position, direction, up } = engine.view();
    if (mode === "look") {
      engine.enterLook(position.toArray(), lookDirection(direction.toArray(), up.toArray()));
    } else {
      const ahead = await castAlong(position, direction);
      engine.leaveLook(orbitDistance(ahead?.distance ?? null, radiusOfAll()));
    }
    return engine.navigation;
  }

  /** The point under the pointer as normalised device coordinates. */
  const ndcAt = (event) => {
    const rect = engine.canvas.getBoundingClientRect();
    return new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  };

  // The wheel: a step toward the point under the cursor, or back from it.
  stage.addEventListener("wheel", (event) => {
    if (engine.navigation !== "look") {
      return;
    }
    event.preventDefault();
    const { x, y } = ndcAt(event);
    const camera = engine.camera;
    const toward = new THREE.Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
    engine.step(wheelStep(event.deltaY, radiusOfAll()), toward);
  }, { passive: false, signal });

  /**
   * Panning with the right or middle button: what is under the pointer
   * follows it. Its depth is the model's surface under the press, a room's
   * depth until that raycast answers or when it hits nothing.
   */
  let panning = null;
  /**
   * Sets `into.depth` to how far the model's surface is under the screen point (x, y): a
   * room's depth at once, the surface's distance when the raycast answers.
   */
  function probeDepth(x, y, into) {
    into.depth = orbitDistance(null, radiusOfAll());
    const eye = engine.camera.position.clone();
    (async () => {
      let nearest = Infinity;
      for (const entry of models.values()) {
        const hit = entry.model.shown ? await entry.model.raycast(x, y) : null;
        if (hit) {
          nearest = Math.min(nearest, hit.point.distanceTo(eye));
        }
      }
      if (Number.isFinite(nearest) && nearest > 0.05) {
        into.depth = nearest;
      }
    })().catch((error) => console.warn("pan depth", error));
  }
  stage.addEventListener("pointerdown", (event) => {
    if (engine.navigation !== "look" || (event.button !== 1 && event.button !== 2)) {
      return;
    }
    const drag = { x: event.clientX, y: event.clientY, depth: 0 };
    panning = drag;
    probeDepth(event.clientX, event.clientY, drag);
  }, { signal });
  window.addEventListener("pointermove", (event) => {
    if (!panning) {
      return;
    }
    const camera = engine.camera;
    const height = engine.canvas.clientHeight;
    const dx = event.clientX - panning.x;
    const dy = event.clientY - panning.y;
    panning.x = event.clientX;
    panning.y = event.clientY;
    // The camera goes the other way from the pointer, so the scene follows it.
    engine.pan(-panMetres(dx, panning.depth, height, camera.fov), panMetres(dy, panning.depth, height, camera.fov));
  }, { signal });
  const endPan = () => {
    panning = null;
  };
  window.addEventListener("pointerup", endPan, { signal });
  window.addEventListener("pointercancel", endPan, { signal });
  window.addEventListener("blur", endPan, { signal });

  /**
   * Two fingers while looking around, the touch form of the right button and the wheel:
   * moved together they pan (what is between them follows them), spread or pinched they
   * step toward what is between them or back. One finger turns the view (camera-controls'
   * TOUCH_ROTATE, set in engine.enterLook, which leaves two fingers to this).
   */
  const fingers = new Map();
  let pair = null;
  stage.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch" || engine.navigation !== "look") {
      return;
    }
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    pair = null;
    if (fingers.size === 2) {
      const [a, b] = [...fingers.values()];
      const { mid, spread } = twoFingers(a, b);
      pair = { mid, spread, depth: 0 };
      probeDepth(mid[0], mid[1], pair);
    }
  }, { signal });
  window.addEventListener("pointermove", (event) => {
    if (!fingers.has(event.pointerId)) {
      return;
    }
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!pair || fingers.size !== 2 || engine.navigation !== "look") {
      return;
    }
    const [a, b] = [...fingers.values()];
    const { mid, spread } = twoFingers(a, b);
    const camera = engine.camera;
    const height = engine.canvas.clientHeight;
    const dx = mid[0] - pair.mid[0];
    const dy = mid[1] - pair.mid[1];
    if (dx !== 0 || dy !== 0) {
      engine.pan(-panMetres(dx, pair.depth, height, camera.fov), panMetres(dy, pair.depth, height, camera.fov));
    }
    const step = pinchStep(pair.depth, pair.spread, spread);
    if (step !== 0) {
      const { x, y } = ndcAt({ clientX: mid[0], clientY: mid[1] });
      const toward = new THREE.Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
      engine.step(step, toward);
      pair.depth = Math.max(0.3, pair.depth - step);
    }
    pair.mid = mid;
    pair.spread = spread;
  }, { signal });
  const lift = (event) => {
    fingers.delete(event.pointerId);
    if (fingers.size < 2) {
      pair = null;
    }
  };
  window.addEventListener("pointerup", lift, { signal });
  window.addEventListener("pointercancel", lift, { signal });
  debug.lookTouch = { get fingers() { return fingers.size; }, get pair() { return pair; } };

  engine.onNavigation((mode) => {
    const on = mode === "look";
    // The globe is lit in Orbit, off in Titta runt.
    lookButton.classList.toggle("on", !on);
    lookButton.setAttribute("aria-pressed", String(!on));
    stage.classList.toggle("looking", on);
    if (!on) {
      panning = null;
    }
    emit("navigation", { mode });
  });
  debug.look = { castAlong, get panning() { return panning; } };

  /**
   * The keys, while the focus is in the viewer (a click on the model puts it
   * there): Esc first cancels a "pick face" that is waiting for its click, then
   * closes the filter panel, then clears the SELECTION - a cut that is on
   * stays, as does the filter; F frames every model; G switches Orbit and
   * Titta runt. No other key moves the camera. Keys pressed elsewhere on the
   * host's page are the host's: it calls clearSelection(), fit() or
   * setNavigationMode().
   */
  root.addEventListener("keydown", (event) => {
    // Typing in the filter panel's lists, or in an input a host put in the view, is not a shortcut.
    if (isTyping(event.target)) {
      if (event.key === "Escape") {
        event.target.blur();
      }
      return;
    }
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
    if (plain && !event.repeat && (event.key === "g" || event.key === "G")) {
      setNavigationMode(engine.navigation === "look" ? "orbit" : "look").catch(report);
      return;
    }
    if (event.key === "Escape") {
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
      fit();
    }
  }, { signal });

  // ------------------------------------------------------------------ the API

  const ready = engine.ready.then(() => {
    debug.stage = "ready";
    emit("ready", { format: FORMAT });
  });
  ready.catch(report);

  return {
    /** Settles when the viewer can open models (it queues opens before that anyway). */
    ready,
    /** The fragments format: put it in your cache keys (see FORMAT). */
    format: FORMAT,

    /**
     * ADDS a model to the view. `source`: `{ name?, id?, cacheKey?, slice? }`
     * with one of `file`, `bytes`, `url`, or `read` + `size` (src/sources.js) for
     * the IFC, and/or `fragments`: the same model already converted to a .frag
     * (any of those shapes), loaded instead of the IFC and the IFC read only
     * when it will not load.
     * Resolves to `{ id, name, from }` once it is on screen, or null when a
     * close() cancelled it; rejects when it fails (a "failed" event says so too).
     */
    open(source) {
      if (destroyed) {
        return Promise.reject(new Error("the viewer was destroyed"));
      }
      const mine = generation;
      const id = source.id ?? `open-${++serial}`;
      const task = queue.then(() => openNow(source, id, mine));
      queue = task.catch(() => {});
      return task.catch((error) => {
        // An open that was closed on its way is not a failure: its worker is
        // gone and its source no longer wanted.
        if (mine !== generation) {
          return null;
        }
        hideProgress();
        emit("failed", { id, message: String(error?.message ?? error) });
        throw error;
      });
    },

    /**
     * ADDS a point cloud to the view: an MVPC file (README, "Point clouds") as
     * `{ name?, id?, keepView? }` with one of `read` + `size`, `file` or `url`.
     * Only its header and hierarchy are read now; its points stream in as the
     * camera asks for them. With the `id` of a cloud already open the file is
     * replaced in place (a preview by the finished file). Point clouds open in a
     * queue of their own, so one never waits for an IFC's conversion.
     * Resolves to `{ id, name, from }` ("pointcloud" or "pointcloud-preview").
     */
    openPointCloud(source) {
      if (destroyed) {
        return Promise.reject(new Error("the viewer was destroyed"));
      }
      const mine = generation;
      const id = source.id ?? `open-${++serial}`;
      const task = cloudQueue.then(() => openCloudNow(source, id, mine));
      cloudQueue = task.catch(() => {});
      return task.catch((error) => {
        if (mine !== generation) {
          return null;
        }
        emit("failed", { id, message: String(error?.message ?? error) });
        throw error;
      });
    },

    /** How the point clouds are drawn: `{ mode: "auto"|"rgb"|"intensity"|"height", size }` (size 1 = the spacing). The style now. */
    setPointCloudStyle(style) {
      const now = pointClouds.setStyle(style);
      cloudPanel.refresh();
      return now;
    },

    /**
     * Settles once the opens asked for are done and fragments has gone quiet: no model still
     * set up, updating its view or waiting for tiles (model.busy), for `quiet` ms on end, so
     * what the streaming held can be let go before more is asked for. A host opening several
     * large models awaits it between them: on a 4 GB iPad two opens on top of each other's
     * peak are more than the page is allowed. Never rejects; gives up after `timeout` ms (a
     * camera that keeps moving keeps fragments busy) and resolves to false then, else true.
     */
    async settled({ quiet = 750, timeout = 30000 } = {}) {
      const until = performance.now() + timeout;
      await queue;
      let calmSince = null;
      while (!destroyed) {
        const now = performance.now();
        if ([...models.values()].some(({ model }) => model.busy)) {
          calmSince = null;
        } else {
          calmSince ??= now;
          if (now - calmSince >= quiet) {
            return true;
          }
        }
        if (now >= until) {
          return false;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return true;
    },

    /** Empties the view: every model goes, also one that is still opening. */
    async close() {
      hideProgress();
      generation++;
      stopConversion?.();
      section.hide();
      await clearModels();
      await engine.update();
      debug.stage = "closed";
    },

    /** Frames every model (and goes back to Orbit from Titta runt). */
    fit,

    /**
     * "orbit" (the default) or "look" (Titta runt: a drag turns the camera
     * where it stands, the wheel moves toward the cursor, right or middle drag
     * pans; the rail's globe button and G do the same). Switching does not move
     * the camera. Resolves to the mode now. A fit or frameGuids goes back to
     * Orbit; a "navigation" event says so.
     */
    setNavigationMode,
    /** "orbit" or "look". */
    get navigationMode() {
      return engine.navigation;
    },

    /**
     * The models and point clouds in the view: `[{ id, name, shown, kind }]`,
     * kind "ifc" or "pointcloud", the models first, each in the order opened.
     */
    getModels() {
      return [
        ...[...models.values()].map(({ id, name, model }) => ({ id, name, shown: model.shown, kind: "ifc" })),
        ...[...pointClouds.clouds.values()].map(({ id, name, visible }) => ({ id, name, shown: visible, kind: "pointcloud" })),
      ];
    },

    /** Shows the model or point cloud of open `id`, or hides it. What is hidden is not picked. */
    setModelVisible,

    /**
     * Tints the model of open `id` toward `colour` (any CSS colour), each
     * material's own colour moved `strength` (0..1, default 0.35) of the way;
     * null takes the tint off. A model's discipline at a glance.
     */
    async setModelTint(id, colour, strength) {
      await byId(id).model.setTint(colour, strength);
      if (drawSelection && picked?.model === byId(id).model) {
        await picked.model.select(picked.localId, selectionColour());
      }
      await engine.update();
    },

    /**
     * Selects the element with IFC GlobalId `guid`, in whichever model holds it,
     * as a click would (a "select" event follows). The item, or null when no
     * model shown holds it.
     */
    async selectGuid(guid) {
      for (const entry of models.values()) {
        if (!entry.model.shown) {
          continue;
        }
        const [localId] = await entry.model.localIdsOf([guid]);
        if (localId !== null && localId !== undefined) {
          await select({ model: entry.model, localId });
          return (await entry.model.items([localId]))[0] ?? null;
        }
      }
      return null;
    },

    /**
     * The IFC classes that have drawn elements, across the models (or the opens
     * `models` names): `[{ key, name, count }]`, the largest first. `key` is the
     * class in upper case (IFCWALL), `name` as the schema writes it (IfcWall).
     */
    getClasses({ models: scope } = {}) {
      const found = new Map();
      for (const entry of models.values()) {
        if (scope && !scope.includes(entry.id)) {
          continue;
        }
        for (const [key, { name, ids }] of entry.classes ?? []) {
          if (ids.length === 0) {
            continue;
          }
          const known = found.get(key) ?? { key, name: SCHEMA_NAMES.get(key) ?? name, count: 0 };
          known.count += ids.length;
          found.set(key, known);
        }
      }
      return [...found.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    },

    /**
     * Every drawn element of the class `key` (as getClasses gives it), read as a
     * click reads one: each an Item, with `model` the id of the open it is from,
     * and where it stands in the building: `storey` and `building`, the Name of
     * its IfcBuildingStorey and of its IfcBuilding ("" where the model puts it
     * in none). Read 500 at a time; `progress(done, total)` follows it. A
     * close() while it reads ends it with what it has.
     */
    async readClass(key, { progress, models: scope } = {}) {
      const wanted = classKey(key);
      const work = [];
      for (const entry of models.values()) {
        const ids = (!scope || scope.includes(entry.id)) ? entry.classes?.get(wanted)?.ids ?? [] : [];
        if (ids.length > 0) {
          work.push({ entry, ids });
        }
      }
      const total = work.reduce((sum, { ids }) => sum + ids.length, 0);
      const out = [];
      const mine = generation;
      for (const { entry, ids } of work) {
        for (let at = 0; at < ids.length; at += 500) {
          if (mine !== generation) {
            return out;
          }
          const batch = ids.slice(at, at + 500);
          const [items, places] = await Promise.all([entry.model.items(batch), entry.model.placesOf(batch)]);
          items.forEach((item, i) => {
            out.push({ ...item, storey: places[i].storey, building: places[i].building, file: entry.name, model: entry.id });
          });
          progress?.(out.length, total);
        }
      }
      return out;
    },

    /** Turns the camera onto the elements `guids`, wherever they are. False when no model shown holds any. */
    async frameGuids(guids) {
      const box = new THREE.Box3();
      for (const entry of models.values()) {
        if (!entry.model.shown) {
          continue;
        }
        const ids = (await entry.model.localIdsOf(guids)).filter((localId) => localId !== null && localId !== undefined);
        if (ids.length > 0) {
          box.union(await entry.model.boxOf(ids));
        }
      }
      if (box.isEmpty()) {
        return false;
      }
      engine.frame(box);
      return true;
    },

    /**
     * Draws only the elements `guids`, in every model and in models opened later;
     * the rest are hidden and not picked. An empty list draws nothing, null shows
     * everything again. The filter and the IfcSpace setting still apply on top, so
     * a host showing rooms also sets `showSpaces`. `models` limits it to those opens,
     * the others being left whole. A close() forgets it. Resolves to how many of the
     * elements are in the models.
     */
    showOnlyGuids(guids, { models: scope } = {}) {
      return inTurn(async () => {
        onlyGuids = guids ? [...guids] : null;
        onlyModels = scope ? [...scope] : null;
        await applyVisibility();
        let found = 0;
        if (onlyGuids) {
          for (const { model } of models.values()) {
            found += (await model.localIdsOf(onlyGuids)).filter((id) => id !== null && id !== undefined).length;
          }
        }
        return found;
      });
    },

    /**
     * Colours elements by GlobalId, replacing the last colours: `[{ guids, colour }]`
     * with any CSS colour, drawn solid. Null or an empty list takes them off, and
     * the elements go back to their own colour, or the model's tint. The selection
     * is still drawn over them. `opacity` (0..1, default 1) makes a group see-through.
     * `models` limits them to those opens. Also for models opened later; a close()
     * forgets it.
     */
    setGuidColours(groups, { models: scope } = {}) {
      return inTurn(async () => {
        guidColours = (groups ?? []).map(({ guids, colour, opacity }) => ({ guids: [...guids], colour, opacity }));
        colourModels = scope ? [...scope] : null;
        for (const entry of models.values()) {
          await applyColours(entry);
        }
      });
    },

    /**
     * What the section tool's Box goes around, by GlobalId; null: the selected
     * element. A box that is on moves there. With nothing to go around the button
     * is off. While Isolera is on, a new non-empty target is isolated instead of
     * what was; null or [] leaves the isolation alone, and so does `follow: false`
     * (a pick that came from a click in the 3D view).
     */
    setBoxTarget(guids, options) {
      return section.setBoxTarget(guids, options);
    },
    /** Puts the section box around the elements `guids`. False when no model holds any. */
    sectionBox(guids) {
      return section.boxAround(guids);
    },
    /** The elements' boxes in the scene, by GlobalId, from every model: `{ min, max }`, each `[x, y, z]`. */
    async boxesOfGuids(guids) {
      const out = new Map();
      for (const { model } of models.values()) {
        const ids = await model.localIdsOf(guids);
        const held = [];
        for (const [i, id] of ids.entries()) {
          if (id !== null && id !== undefined && !out.has(guids[i])) {
            held.push({ guid: guids[i], id });
          }
        }
        if (held.length === 0) {
          continue;
        }
        // One call for them all: a table's worth of elements, one at a time, was a worker call each.
        const boxes = await model.boxesOf(held.map((h) => h.id));
        for (const [i, { guid }] of held.entries()) {
          const box = boxes[i];
          if (box && box.min.x <= box.max.x) {
            out.set(guid, { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] });
          }
        }
      }
      return out;
    },

    /**
     * The named attributes of EVERY drawn element, without its property sets:
     * `[{ guid, model, values: { name: text } }]`. For one attribute of a whole
     * model (its Tags), which `readClass` would read every set for. Read 5 000
     * at a time; `progress(done, total)` follows it.
     */
    async readAttributes(names, { progress, models: scope } = {}) {
      const work = [];
      for (const entry of models.values()) {
        if (!scope || scope.includes(entry.id)) {
          work.push({ entry, ids: await entry.model.drawnIds() });
        }
      }
      const total = work.reduce((sum, { ids }) => sum + ids.length, 0);
      const out = [];
      const mine = generation;
      for (const { entry, ids } of work) {
        for (let at = 0; at < ids.length; at += 5000) {
          if (mine !== generation) {
            return out;
          }
          for (const found of await entry.model.attributesOf(ids.slice(at, at + 5000), names)) {
            out.push({ ...found, model: entry.id });
          }
          progress?.(out.length, total);
        }
      }
      return out;
    },

    /**
     * The elements' geometry in the scene, by GlobalId: a `Float32Array` of
     * triangles, nine numbers each (three corners, x y z, metres, Y up). For a
     * host that draws an element somewhere else: its footprint on a drawing.
     */
    async trianglesOfGuids(guids) {
      const out = new Map();
      const point = new THREE.Vector3();
      const matrix = new THREE.Matrix4();
      for (const { model } of models.values()) {
        const ids = await model.localIdsOf(guids);
        for (const [i, id] of ids.entries()) {
          if (id === null || id === undefined || out.has(guids[i])) {
            continue;
          }
          const { parts, world } = await model.geometryOf([id]);
          const flat = [];
          for (const part of parts) {
            if (!part.positions || !part.indices) {
              continue;
            }
            matrix.fromArray(part.transform.elements).premultiply(world);
            for (const index of part.indices) {
              point.set(part.positions[index * 3], part.positions[index * 3 + 1], part.positions[index * 3 + 2]).applyMatrix4(matrix);
              flat.push(point.x, point.y, point.z);
            }
          }
          out.set(guids[i], new Float32Array(flat));
        }
      }
      return out;
    },
    /** Takes the section box away. */
    clearSectionBox() {
      section.boxOff();
    },
    get sectionBoxOn() {
      return section.boxOn;
    },
    /**
     * Draws only the elements `guids` (the tool's Isolera, from code), on top of showOnlyGuids, the
     * filter and the IfcSpace setting; null draws the rest again. A close() forgets it.
     */
    isolate(guids) {
      return section.isolate(guids);
    },
    /** The isolated elements, by GlobalId, or null. */
    get isolated() {
      return section.isolated;
    },

    /**
     * Draws elements whole, whatever is cut: see-through with dashed edges, behind what is in
     * front of them, `[{ guids, colour, edge?, opacity? }]`, from the first model holding each. Null
     * or an empty list takes them away. Hide the element itself with showOnlyGuids.
     */
    setUncutGuids(groups) {
      const list = groups ?? [];
      const key = JSON.stringify(list);
      if (key === uncutKey) {
        return Promise.resolve();
      }
      uncutKey = key;
      return inTurn(async () => {
        const items = [];
        for (const { guids, colour, edge, opacity = 0.25 } of list) {
          for (const { model } of models.values()) {
            const ids = (await model.localIdsOf(guids)).filter((id) => id !== null && id !== undefined);
            if (ids.length > 0) {
              const { parts, world } = await model.geometryOf(ids);
              items.push({ geometry: mergeParts(parts, world), colour, edge: edge ?? colour, opacity });
              break;
            }
          }
        }
        if (key === uncutKey) {
          uncut.show(items);
          engine.requestRender();
        }
      });
    },

    /** Lets go of the selection (and of a "pick face" waiting for its click). */
    clearSelection() {
      section.disarm();
      return select(null);
    },
    /** "light" or "dark": the tools' default colours. */
    setTheme(theme) {
      root.dataset.theme = theme === "light" ? "light" : "dark";
      for (const entry of models.values()) {
        entry.annotations?.setTheme(root.dataset.theme);
      }
      section.retint();
    },
    /** Draws IfcSpace, or not. */
    setShowSpaces(on) {
      if (Boolean(on) === showSpaces) {
        return;
      }
      showSpaces = Boolean(on);
      filter.redraw();
      // In its turn: beside a showOnlyGuids on its way, the one that ends last would decide what is drawn.
      inTurn(() => applyVisibility()).catch(report);
    },

    on,

    /**
     * The three.js scene and camera, for a host that draws things of its own
     * in the view (markers, measurements). Use the THREE the library exports,
     * not another copy. The camera object changes when the view does: read it
     * when you need it.
     */
    get scene() {
      return engine.scene;
    },
    get camera() {
      return engine.camera;
    },
    get canvas() {
      return engine.canvas;
    },

    /** Stops everything, frees the WebGL context and the workers, and takes the viewer out of the container. */
    async destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      generation++;
      stopConversion?.();
      lifetime.abort();
      await clearModels().catch(() => {});
      engine.destroy();
      listeners.clear();
      root.remove();
    },

    /** Unstable internals for tests; not part of the API. */
    debug,
  };
}
