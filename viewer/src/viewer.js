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
 * So are the model's grid lines (IfcGrid, src/grids.js), on the rail's # when
 * the host asks for it (`grids` option, setShowGrids).
 *
 * Everything That Open does is behind src/engine/ (BESLUT 17).
 */

import * as THREE from "three";
import { createEngine } from "./engine/index.js";
import { AXES, boxFrame, boxPlanes, cloudNormal, extentAround, fitPlane, fromFace, isolationFor, offsetAlongAxis, orientedExtent, plane as cutAt, range as cutRange, toLocal, toWorld } from "./section.js";
import { createBoxHandles, createBoxOutline, createGizmo, createPivot } from "./gizmo.js";
import { createContextMenu } from "./context-menu.js";
import { fromScene, parseView, toScene } from "./view.js";
import { createUncut, mergeParts } from "./uncut.js";
import { plan, readSlices } from "./slices.js";
import { toReader } from "./sources.js";
import { classKey } from "./filter.js";
import { cssColour } from "./engine/colour.js";
import { SCHEMA_NAMES, createFilterPanel } from "./filter-panel.js";
import { createInfoPanel, rememberedInfo } from "./info-panel.js";
import { apply, packCache, unpackCache, viewerFrame } from "./annotations.js";
import { drawTextures } from "./texture-view.js";
import { drawAnnotations } from "./annotation-view.js";
import { gridCopies, gridsFromStored, gridsToViewer, hiddenCopies, rememberGrids, rememberedGrids } from "./grids.js";
import { MARKUP } from "./markup.js";
import { Z_UP, createPointClouds } from "./pointcloud/clouds.js";
import { createCloudPanel } from "./pointcloud/panel.js";
import { createDrawings } from "./drawings.js";
import { MOVE_KEYS, isTyping, keySpeed, lookDirection, moveDirection, orbitDistance, panMetres, wheelStepToward } from "./look.js";

/**
 * The fragments format the viewer reads and writes, stamped in by build.mjs.
 * A host's cache key must include it: a cached model from another fragments
 * version is never loaded, it is converted again. The suffix: a cache entry is
 * the .frag with the model's annotations after it (annotations.packCache);
 * entries cached before carry none, so they are converted once more rather
 * than shown without their annotations. `spatial-zones-1`: entries cached
 * before IfcSpatialZone was drawn have no zones, so they are converted again.
 * The grids (src/grids.js) ride in the annotations' part without a bump of
 * their own: an entry made before them is converted again only if its .frag
 * holds a grid at all (gridsOfCached), so no model without one is converted twice.
 * The textures (src/textures.js) ride there too, without a bump: a bump changes every cache key
 * (the app's FragCache.KeyFor holds FORMAT), so every cached model would be converted again. An
 * entry made since holds `textures` (null for none); for one made before, the IFC is scanned for a
 * texture map's name after the model is on screen, and only a model that has one has its textures
 * read, without a conversion (texturesOfCached).
 */
// eslint-disable-next-line no-undef
export const FORMAT = `${typeof __FRAGMENTS_FORMAT__ === "string" ? __FRAGMENTS_FORMAT__ : "fragments-dev"}+annotations-3+every-kind-1+spatial-zones-1`;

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
 *   info        the rail's "i" (default true): while on, a click shows the element's
 *               properties in a panel top left. "open" starts it on; false leaves it out.
 *               A person's own on or off is remembered (localStorage "mv-info") and wins.
 *   grids       the model's grid lines (IfcGrid) and the rail's # that shows them:
 *               false (default) neither, true the # with the lines off, "on" the # with
 *               them on (Modellvisaren's app). The # shows only while an open model has
 *               a grid. A person's own on or off is remembered (localStorage "mv-grids")
 *               and wins. setShowGrids(on) draws them or not, with or without the #.
 *   gridsFromIfc  for a .frag the host hands over with its IFC beside it: read the grids from
 *               the IFC (convert that model once, and cache it) instead of drawing what the
 *               .frag stores. Default false: a .frag is not converted for its grids. Also per open.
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
    if (type === "select") {
      info.show(detail.item);
    }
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
    console.error(error);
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

  /**
   * THE WINDOW THE VIEWER IS IN. Drags, keys and the menu's outside presses are heard on the window, and a host may
   * move the viewer's element into another window of its origin (the Ritning page's pop-out, sheet-page.js). So every
   * window listener goes through onWindow, which keeps it, and moved() lays them all on the window the viewer is in now.
   */
  const windowListeners = [];
  let heardOn = root.ownerDocument.defaultView ?? window;
  let windowScope = new AbortController();
  signal.addEventListener("abort", () => windowScope.abort());
  function onWindow(type, listener, options = {}) {
    const { signal: _, ...rest } = options;
    windowListeners.push([type, listener, rest]);
    heardOn.addEventListener(type, listener, { ...rest, signal: windowScope.signal });
  }
  function rehome() {
    const now = root.ownerDocument.defaultView ?? window;
    if (now === heardOn || signal.aborted) {
      return;
    }
    windowScope.abort();
    windowScope = new AbortController();
    heardOn = now;
    for (const [type, listener, options] of windowListeners) {
      now.addEventListener(type, listener, { ...options, signal: windowScope.signal });
    }
  }

  // A fixed origin only as three finite numbers: anything else would place the models at NaN.
  const origin = Array.isArray(options.origin) && options.origin.length === 3 && options.origin.every((v) => Number.isFinite(Number(v)))
    ? options.origin.map(Number)
    : null;
  if (options.origin !== undefined && options.origin !== null && !origin) {
    console.warn("Modellvisaren: origin must be [x, y, z], three finite numbers; ignored", options.origin);
  }
  const engine = createEngine(stage, { assets, origin, lighting: options.lighting === "classic" ? "classic" : "default" });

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

  /** The "i": the picked element's properties in a panel top left (src/info-panel.js). */
  const info = createInfoPanel({ $, t });
  if (options.info === false) {
    info.disable();
  } else {
    // What the person chose last time wins over the host's default.
    info.setOn(rememberedInfo() ?? options.info === "open");
  }

  /**
   * The grid lines (IfcGrid, src/grids.js; drawn like the annotations, never
   * picked) and the rail's # that turns them on and off: only with the `grids`
   * option, and only while an open model has a grid. Each model's grid follows
   * that model (hidden or closed: no grid) and the section cut (the renderer's
   * clipping planes are global, as for the annotations).
   */
  const gridToggle = $("grid-toggle");
  gridToggle.title = t("Rutnät: modellens axlar (IfcGrid)", "Grid: the model's grid lines (IfcGrid)");
  const gridsButton = options.grids === true || options.grids === "on";
  let showGrids = gridsButton ? (rememberedGrids() ?? options.grids === "on") : false;
  function setGrids(on) {
    showGrids = Boolean(on);
    if (showGrids) {
      for (const entry of models.values()) {
        if (entry.gridsDeferred) {
          resolveDeferredGrids(entry);
        }
      }
    }
    gridToggle.classList.toggle("on", showGrids);
    gridToggle.setAttribute("aria-pressed", String(showGrids));
    for (const entry of models.values()) {
      if (entry.grids) {
        entry.grids.group.visible = showGrids && entry.model.shown;
      }
    }
    engine.requestRender();
  }
  /**
   * Of each set of copies of one grid (src/grids.js gridCopies), which is drawn: with no
   * level cut, the lowest at its own elevation; under one (the Plan cut, a box's top: a
   * plane facing down), the copy of the storey in view, the highest at or below the cut.
   * Checked before each frame, acted on when the cut's height changes.
   */
  let gridCut;
  function chooseGridCopies() {
    let cut = null;
    for (const plane of engine.clippingPlanes() ?? []) {
      if (plane.normal.y < -0.999) {
        const height = plane.constant / -plane.normal.y;
        cut = cut === null ? height : Math.min(cut, height);
      }
    }
    if (cut !== null) {
      cut = Math.round(cut * 1000) / 1000;
    }
    if (cut === gridCut) {
      return;
    }
    gridCut = cut;
    for (const entry of models.values()) {
      if (entry.grids && entry.gridSets?.some((set) => set.ids.length > 1)) {
        entry.gridHidden = hiddenCopies(entry.gridSets, cut);
        entry.grids.setHidden(entry.gridHidden);
      }
    }
    engine.requestRender();
  }
  /** The # shows while an open model has a grid, or a cached one whose .frag holds one (and the host asked for it). */
  function refreshGridToggle() {
    gridToggle.hidden = !gridsButton || ![...models.values()].some((entry) => entry.grids || entry.gridsDeferred?.items > 0);
  }
  gridToggle.classList.toggle("on", showGrids);
  gridToggle.setAttribute("aria-pressed", String(showGrids));
  gridToggle.addEventListener("click", () => {
    setGrids(!showGrids);
    rememberGrids(showGrids);
  });

  // ------------------------------------------------------------ the home view

  /**
   * The HOME view (src/view.js): a view the host sets (`home` option,
   * setHome), in the scene's frame or the "model" frame, the IFC placement
   * turned Y up, which is the project hub's saved `viewer_home`. A fresh open
   * goes there instead of staying fitted, and the house on the rail (shown only
   * with a home) and H go back to it. Saving one is the host's: it reads
   * getView() and calls setHome().
   */
  let home = null;
  if (options.home) {
    home = parseView(options.home);
    if (!home) {
      console.warn("Modellvisaren: the home option is not a view ({ position, target, frame? })", options.home);
    }
  }
  const homeButton = $("home");
  homeButton.title = t("Hem: den sparade vyn (H)", "Home: the saved view (H)");
  homeButton.hidden = !home;
  homeButton.addEventListener("click", () => goHome());

  /** To the home view, smoothly or at once: false when there is none, or it is in the model's frame and nothing is open. */
  function goHome(smooth = true) {
    const at = home && toScene(home, engine.origin());
    if (!at) {
      return false;
    }
    engine.goTo(at.position, at.target, smooth);
    return true;
  }

  /** The camera's view now, in `frame` ("scene" or "model"; "model" needs a model open). */
  function currentView(frame = "scene") {
    const { position, target } = engine.view();
    return fromScene({ position: position.toArray(), target: target.toArray() }, frame, engine.origin());
  }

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
  /** For the bench: the level cut the copies were chosen by, and per model the grids drawn. */
  debug.gridChoice = () => ({
    cut: gridCut ?? null,
    drawn: [...models.values()].filter((e) => e.gridData).map((e) => e.gridData.grids.filter((g) => !e.gridHidden?.has(g.id)).map((g) => ({ id: g.id, storey: g.container?.name ?? null, elevation: g.elevation }))),
  });
  /**
   * The viewer's work in flight that the host did not await: its queue (inTurn), a Box being laid
   * (boxAround), a camera being turned onto elements (frameGuids). `debug.settled()` resolves once none
   * is left, so a check waits for what a click started instead of for a guessed number of ms.
   */
  const pending = new Set();
  const track = (promise) => {
    pending.add(promise);
    promise.then(() => pending.delete(promise), () => pending.delete(promise));
    return promise;
  };
  debug.settled = async () => {
    while (pending.size > 0) {
      await Promise.allSettled([...pending]);
    }
  };
  Object.defineProperty(debug, "busy", { get: () => pending.size > 0, enumerable: true });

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
  /** Stops a model's background read of its textures (texturesOfCached), if one runs. */
  let stopTextures = null;
  let destroyed = false;

  /**
   * The box around every model and point cloud shown (around them all when none
   * is; empty with none open). A cloud counts by its fit box, which leaves its
   * stray points out (a scanner's reflections metres away), unless `whole`.
   */
  function boxOfAll({ whole = false } = {}) {
    const all = [
      ...[...models.values()].map(({ model, annotations }) => ({
        shown: model.shown,
        // The model's drawings too (IfcAnnotation): fitted and kept inside the near and far planes with it.
        box: () => {
          const box = model.box.clone();
          if (annotations?.group.visible) {
            box.union(annotations.box());
          }
          return box;
        },
      })),
      ...[...pointClouds.clouds.values()].map((cloud) => ({ shown: cloud.visible, box: () => pointClouds.boxOf(cloud, { fit: !whole }) })),
      ...[...drawingSet.drawings.values()].map((drawing) => ({ shown: drawing.visible, box: () => drawing.view.box().clone() })),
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
  /** DWG and DXF drawings (src/drawings.js), placed with the clouds. */
  const drawingSet = createDrawings({ scene: engine.scene, theme: root.dataset.theme });
  debug.drawings = drawingSet;
  /** Nothing to look at: no model, scan or drawing. */
  const nothingOpen = () => models.size === 0 && pointClouds.clouds.size === 0 && drawingSet.drawings.size === 0;
  engine.onBeforeFrame(() => {
    // The annotations' level of detail: what each chunk shows by its size on screen (annotation-view.js LOD).
    for (const entry of models.values()) {
      entry.annotations?.update(engine.camera, engine.canvas.clientHeight);
      entry.grids?.update(engine.camera, engine.canvas.clientHeight);
    }
    chooseGridCopies();
    drawingSet.update(engine.camera, engine.canvas.clientHeight);
    const size = engine.drawingSize();
    pointClouds.frame({ camera: engine.camera, width: size.x, height: size.y, planes: engine.clippingPlanes() });
  });
  engine.setSceneBox(() => boxOfAll({ whole: true }));
  const cloudPanel = createCloudPanel({
    $,
    t,
    pointClouds,
    models: () => [
      ...[...models.values()].map(({ id, name, model }) => ({ id, name, shown: model.shown })),
      ...[...drawingSet.drawings.values()].map(({ id, name, visible }) => ({ id, name, shown: visible })),
    ],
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
      const drawing = [...drawingSet.drawings.values()][0];
      if (!cloud && !drawing) {
        return;
      }
      // With no model, the first scan's middle is the origin, else the first drawing's.
      const [min, max] = cloud ? [cloud.header.fit.min, cloud.header.fit.max] : [drawing.data.origin, drawing.data.origin];
      const centre = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2).applyMatrix4(Z_UP);
      cloudPlacement = new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z).multiply(Z_UP);
    }
    pointClouds.place(cloudPlacement);
    drawingSet.place(cloudPlacement);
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
      goHome(false);
      section.reset();
    }
    const from = cloud.header.preview ? "pointcloud-preview" : "pointcloud";
    // An event of its own: "opened" is a model's, and a host that reads its `from` knows three kinds.
    emit("cloud-opened", { id, name, from });
    return { id, name, from };
  }

  /**
   * Opens a DWG or DXF the app has read (app/Services/Drawings/DrawingReader.cs):
   * `{ id, name, url }` of its JSON, or `{ data }` itself. Placed with the scans.
   */
  async function openDrawingNow(source, id, mine) {
    emit("progress", { id, share: 0 });
    let data = source.data;
    if (!data) {
      const response = await fetch(source.url);
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`);
      }
      data = await response.json();
    }
    if (mine !== generation) {
      return null;
    }
    const name = source.name ?? data.name ?? "ritning";
    if ((data.annotations?.length ?? 0) === 0) {
      throw new Error(t("ritningen har inget i modellrymden som kan visas", "the drawing has nothing in model space that can be shown"));
    }
    drawingSet.add({ id, name, data });
    await placeClouds();
    cloudPanel.refresh();
    if (!source.keepView) {
      fit(false);
      goHome(false);
      section.reset();
    }
    engine.requestRender();
    emit("opened", { id, name, from: "drawing" });
    return { id, name, from: "drawing" };
  }

  /** A DWG entity clicked: what the properties pane shows of it. */
  async function selectDrawing({ annotation, drawing }) {
    await select(null);
    drawingSet.mark(annotation, selectionColour());
    engine.requestRender();
    const attributes = [
      { name: t("Typ", "Type"), value: annotation.type ?? "" },
      { name: t("Lager", "Layer"), value: annotation.layer ?? "" },
    ];
    if (annotation.block) {
      attributes.push({ name: "Block", value: annotation.block });
    }
    if (annotation.text) {
      attributes.push({ name: "Text", value: annotation.text });
    }
    attributes.push({ name: "Handle", value: annotation.handle ?? "" });
    emit("select", {
      item: {
        localId: null,
        category: t("Ritning", "Drawing"),
        guid: "",
        name: annotation.block ?? annotation.type ?? "",
        type: null,
        file: drawing.name,
        attributes,
        groups: [{
          name: t("Ritning", "Drawing"),
          origin: "instance",
          properties: [
            { name: t("Enhet", "Units"), value: `${drawing.data.units}${drawing.data.unitless ? t(" (antagen: filen anger ingen)", " (assumed: the file gives none)") : ""}` },
            { name: t("Objekt", "Entities"), value: String(drawing.data.annotations.length) },
          ],
        }],
      },
    });
  }

  /**
   * Shows the model or point cloud of open `id`, or hides it (the library's
   * setModelVisible, and the layers panel's checkboxes). A model is hidden
   * whole, apart from what the filter hides item by item, so a filter change
   * leaves it hidden; what is hidden is not picked, and Fit leaves it out.
   */
  function setModelVisible(id, on) {
    if (drawingSet.drawings.has(id)) {
      drawingSet.setVisible(id, on);
      cloudPanel.refresh();
      engine.requestRender();
      return;
    }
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
    if (entry.grids) {
      entry.grids.group.visible = Boolean(on) && showGrids;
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
    measure.clear();
    section.off();
    filter.clear();
    hiddenGuids.clear();
    onlyGuids = null;
    guidColours = [];
    onlyModels = null;
    colourModels = null;
    uncut.clear();
    uncutKey = "";
    const gone = [...models.values()];
    models.clear();
    pointClouds.clear();
    drawingSet.clear();
    cloudPlacement = null;
    cloudPlacementFromModel = false;
    cloudPanel.refresh();
    refreshGridToggle();
    for (const { model, annotations, grids } of gone) {
      annotations?.dispose();
      grids?.dispose();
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
    /** Grids off and an entry made before they were read: what it holds is found out when they are turned on. */
    let deferGrids = false;
    /** The model came as a .frag the host baked (or that .frag kept in the cache): its grids are what it stores. */
    let hostFrag = false;
    const cached = key && cache ? await cache.get(key).catch((error) => {
      console.warn("cache", error);
      return null;
    }) : null;
    if (cached) {
      try {
        ({ loaded, annotations } = await loadCached(cached, slice, modelId, progress));
        from = "cache";
        // An entry with no annotations part at all is a host's .frag kept as it came (below), not one of ours.
        hostFrag = annotations === null;
        const grids = annotations?.grids ?? (showGrids ? await gridsOfCached(loaded, annotations, source, hostFrag) : DEFER);
        if (grids === DEFER) {
          deferGrids = true;
        } else if (grids === null) {
          // Cached before the grids were read, and it has some: this one model is converted again.
          await engine.dispose(loaded);
          loaded = null;
          from = "ifc";
        } else {
          annotations = { annotations: [], skipped: {}, ...annotations, grids };
        }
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
        ({ loaded, annotations, bytes: downloaded } = await loadCached(source.fragments, slice, modelId, progress));
        from = "fragments";
        hostFrag = true;
        const grids = annotations?.grids ?? (showGrids ? await gridsOfCached(loaded, annotations, source, hostFrag) : DEFER);
        if (grids === DEFER) {
          deferGrids = true;
        } else if (grids === null) {
          await engine.dispose(loaded);
          loaded = null;
          downloaded = null;
          from = "ifc";
        } else {
          annotations = { annotations: [], skipped: {}, ...annotations, grids };
        }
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
      const result = await convert(source, slice, modelId, mine, progress);
      if (!result) {
        return null;
      }
      ({ loaded, annotations } = result);
      converted = result.bytes;
    }
    if (!(await show(loaded, name, mine, annotations, id, source))) {
      return null;
    }
    if (deferGrids && loaded) {
      const entry = models.get(loaded.modelId);
      if (entry) {
        entry.gridsDeferred = { source, key, slice, hostFrag };
        // With the # on the rail, whether this model has a grid to turn on (its items: no conversion).
        if (gridsButton) {
          entry.gridsDeferred.items = await loaded.storedGrids().then((f) => f.items + f.stored.length, () => 0);
          refreshGridToggle();
        }
      }
    }
    if (from === "cache" && !hostFrag && annotations && !("textures" in annotations) && hasIfc(source) && loaded) {
      const entry = models.get(loaded.modelId);
      if (entry) {
        entry.texturesReady = texturesOfCached(entry, source, key, slice, mine);
      }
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
   * The grids of a model that came from a cache entry or a .frag:
   * - ours, when the entry has them (src/grids.js readGrids, read when it was converted);
   * - none, when the .frag holds no IFCGRID / ThatOpenGrid item (no conversion for a model
   *   without a grid);
   * - null (convert this one model again, to read them) when it holds some, the IFC is at
   *   hand, and the .frag is one of the viewer's own cache entries, or the host asked for
   *   the IFC's reading (`gridsFromIfc`, on the open or the viewer);
   * - else, and always for a .frag the host handed over (`hostFrag`), the straight axes
   *   fragments' importer stored (gridsFromStored): the IFC beside it is not fetched for
   *   grids. A host bakes .frag files so that browsers do not convert (BESLUT 32).
   */
  async function gridsOfCached(loaded, annotations, source, hostFrag = false) {
    if (annotations?.grids) {
      return annotations.grids;
    }
    let found = { items: 0, stored: [], version: null };
    try {
      found = await loaded.storedGrids();
    } catch (error) {
      console.warn("Modellvisaren: the .frag's grid items would not read", error);
    }
    if (found.items === 0 && found.stored.length === 0) {
      return { grids: [], refused: [], coordination: null };
    }
    const fromIfc = hostFrag ? (source.gridsFromIfc ?? options.gridsFromIfc) === true : true;
    if (fromIfc && hasIfc(source)) {
      return null;
    }
    const grids = gridsFromStored(found.stored, found.items, { version: found.version });
    const axes = grids.grids.reduce((n, g) => n + g.axes.length, 0);
    console.warn(`Modellvisaren: ${source.name ?? "a model"}: its grids are drawn from what the .frag stores `
      + `(fragments ${grids.writer}), straight point-list axes only: ${grids.grids.length} grid(s), ${axes} axis/axes`
      + (grids.refused.length ? `; not drawn: ${grids.refused.map((r) => `${r.tag ? `"${r.tag}"` : r.grid ? `grid #${r.grid}` : "-"} (${r.reason})`).join(", ")}` : "")
      + (grids.complete ? "" : `; the list may be incomplete: ${grids.note}`));
    return grids;
  }

  /** A cached model, read in slices and loaded into the fragments worker. */
  async function loadCached(cached, slice, modelId, progress) {
    debug.stage = "reading cache";
    const reader = await toReader(cached);
    const parts = await readSlices(reader, slice, { onProgress: (share) => progress(share * 0.9) });
    const bytes = new Uint8Array(reader.size);
    let at = 0;
    for (const part of parts) {
      bytes.set(part, at);
      at += part.byteLength;
    }
    const entry = unpackCache(bytes);
    const loaded = await engine.load(entry.frag, modelId);
    progress(1);
    return { loaded, annotations: entry.annotations, bytes };
  }

  /**
   * Converts the IFC: its slices first (the first third of the progress bar),
   * then web-ifc reads them through a callback while fragments converts (the
   * rest). The slices are dropped as soon as the conversion is done.
   */
  async function convert(source, slice, modelId, mine, progress) {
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
    // engine.load copies the bytes: they are wanted for the cache afterwards.
    const loaded = await engine.load(bytes, modelId);
    if (mine !== generation) {
      await engine.dispose(loaded);
      return null;
    }
    return { loaded, bytes, annotations };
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
   * A model's grids on screen: drawn by the annotations' drawing (lines and flat labels),
   * never picked (no hit), copies of one grid drawn once (chooseGridCopies), what was not
   * drawn said in the console and by the "grids" event.
   */
  function attachGrids(entry, gridData, name, id) {
    if (gridData?.grids?.length > 0) {
      entry.grids = drawAnnotations(gridsToViewer(gridData), entry.model, { theme: root.dataset.theme, linesFrom: 0 });
      entry.grids.group.name = "IfcGrid";
      entry.grids.group.visible = showGrids && entry.model.shown !== false;
      engine.scene.add(entry.grids.group);
      // Copies of one grid (Revit: one per storey) are drawn once (chooseGridCopies).
      const frame = viewerFrame(1, gridData.coordination ?? undefined);
      const lift = entry.grids.group.matrixWorld.elements[13];
      entry.gridSets = gridCopies(gridData).map(({ ids, elevations }) => ({
        ids, elevations: elevations.map((z) => apply(frame, [0, 0, z])[1] + lift),
      }));
      gridCut = undefined;
    }
    // What was not drawn is said, also when nothing at all could be: then no # is offered for this model.
    const left = gridData?.refused ?? [];
    if (left.length > 0) {
      console.warn(`Modellvisaren: ${name}: ${left.length} grid axis/axes or grid(s) not drawn: `
        + left.map((r) => `${r.tag ? `"${r.tag}"` : r.name ? `grid "${r.name}"` : r.grid ? `grid #${r.grid}` : `#${r.id ?? "-"}`}: ${r.reason}`).join("; "));
    }
    if (gridData && (gridData.grids?.length > 0 || left.length > 0)) {
      emit("grids", gridSummary(id, gridData));
    }
    debug.grids = gridData ?? null;
    entry.gridData = gridData && (gridData.grids?.length > 0 || left.length > 0) ? gridData : null;
    refreshGridToggle();
  }

  /**
   * One model's grids for gridReport() and the "grids" event: the grids and axes DRAWN (a grid
   * with no axis drawn is not counted), what was not and why, and where they came from.
   */
  function gridSummary(id, data) {
    return {
      id,
      grids: data.grids.length,
      axes: data.grids.reduce((n, g) => n + g.axes.length, 0),
      refused: data.refused ?? [],
      fallback: data.fallback ?? null,
      // False when the grids come from an unstamped .frag (before fragments 3.4.8): it lists none of the axes it left out.
      complete: data.complete ?? true,
      note: data.note ?? null,
    };
  }

  /** Marks an entry whose grids are found out once they are turned on (openNow, setGrids). */
  const DEFER = Symbol("defer grids");

  /**
   * Grids turned on for a model that came from a cache entry made before they were read
   * (it was put up with grids off, so it cost nothing then): its .frag's grid items say
   * whether it has any (gridsOfCached); if it has and the IFC is at hand, the IFC is
   * converted again in the background, in the opens' queue, for the grids alone (the model
   * on screen stays) and the cache gets the new entry; with no IFC, fragments' stored axes.
   */
  async function resolveDeferredGrids(entry) {
    const deferred = entry.gridsDeferred;
    entry.gridsDeferred = null;
    const mine = generation;
    try {
      let grids = await gridsOfCached(entry.model, null, deferred.source, deferred.hostFrag);
      if (grids === null) {
        const task = queue.then(async () => {
          if (mine !== generation || !models.has(entry.model.modelId)) {
            return null;
          }
          const name = entry.name;
          const reader = await toReader(deferred.source);
          const slices = await readSlices(reader, deferred.slice, { onProgress: (share) => showProgress(name, share / 3) });
          const { bytes, annotations } = await convertInWorker(slices, deferred.slice, (share) => showProgress(name, 1 / 3 + (share * 2) / 3));
          hideProgress();
          if (deferred.key && cache && mine === generation) {
            await Promise.resolve(cache.put(deferred.key, packCache(bytes, annotations))).catch((error) => console.warn("could not cache the model", error));
          }
          return annotations?.grids ?? null;
        });
        queue = task.catch(() => {});
        grids = await task;
      }
      if (grids && mine === generation && models.has(entry.model.modelId) && !entry.grids) {
        attachGrids(entry, grids, entry.name, entry.id);
        gridCut = undefined;
        engine.requestRender();
      }
    } catch (error) {
      hideProgress();
      console.warn("Modellvisaren: the grids could not be read", error);
    }
  }

  /**
   * Puts a loaded model on screen beside the ones already there, and frames
   * them all. False when a close came while it was being put up.
   */
  async function show(model, name, mine, annotations, id, source = {}) {
    const wasSpacesOnly = spacesOnly();
    models.set(model.modelId, { model, name, id, noSpaces: source.showSpaces === false });
    debug.stage = "converted";
    const entry = models.get(model.modelId);
    entry.classes = await classesOf(model);
    if (annotations?.annotations?.length > 0) {
      entry.annotations = drawAnnotations(annotations, model, { theme: root.dataset.theme, ink: annotationInk });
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
    attachGrids(entry, annotations?.grids, name, id);
    attachTextures(entry, annotations?.textures, source);
    refreshGridToggle();
    filter.refresh();
    cloudPanel.refresh();
    await inTurn(async () => {
      // A model beside a rooms-only one: that one's spaces go back to the setting.
      await applyVisibility(wasSpacesOnly !== spacesOnly() ? undefined : model);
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
      // Fitted first, so the zoom limits and the orbit fence are the models'; then home, if the host gave one.
      fit(false);
      goHome(false);
    }
    if (mine !== generation) {
      // Closed while it was being put up: the close has taken it down again.
      return false;
    }
    // The cut's range was the box of the models before this one: it starts over.
    if (!source.keepView) {
      section.reset();
    } else {
      // A host that places the camera itself opens everything with keepView: the tools show all the same.
      section.reveal();
    }
    debug.stage = "opened";
    return true;
  }

  /**
   * The textures of a model that came from a cache entry made before they were read (no
   * `textures` in its annotations; the entry loaded and the model shows exactly as before). In
   * the background: the IFC is scanned for a texture map's name, a piece at a time in a worker
   * (no parse, one piece in memory); only when one is there is the IFC read for its textures alone
   * (engine/convert.js readTexturesOnly: web-ifc's parse, no fragments conversion), in the opens'
   * queue so it never runs beside a conversion, and they are drawn. Either way the answer is
   * written into the cache entry (its .frag as it was), so the IFC is never scanned for it again.
   * Resolves to the drawn textures or null.
   */
  async function texturesOfCached(entry, source, key, slice, mine) {
    const still = () => mine === generation && models.get(entry.model.modelId) === entry;
    let worker = null;
    let cancel = null;
    const stop = () => {
      worker?.terminate();
      worker = null;
      cancel?.(new Error("closed"));
      cancel = null;
      stopTextures = null;
    };
    const start = () => {
      worker = new Worker(new URL("convert-worker.js", assets));
      stopTextures = stop;
    };
    const ask = (message, transfer) => new Promise((resolve, reject) => {
      cancel = reject;
      worker.onmessage = ({ data }) => (data.type === "error" ? reject(new Error(data.message)) : resolve(data));
      worker.onerror = (event) => reject(new Error(event.message || "the worker stopped"));
      worker.postMessage(message, transfer);
    });
    try {
      const started = performance.now();
      const reader = await toReader(source);
      start();
      let found = false;
      for (const { offset, length } of plan(reader.size, slice)) {
        if (!still()) {
          return null;
        }
        const bytes = await reader.read(offset, length);
        ({ found } = await ask({ task: "scan", bytes }, [bytes.buffer]));
        if (found) {
          break;
        }
      }
      stop();
      const scanned = performance.now() - started;
      let data = null;
      if (found) {
        const task = queue.then(async () => {
          if (!still()) {
            return undefined;
          }
          const slices = await readSlices(reader, slice);
          start();
          const { textures } = await ask({ task: "textures", slices, slice, wasmPath: assets, webIfc: engine.webIfcSettings() },
            slices.map((part) => part.buffer));
          stop();
          return textures;
        });
        queue = task.catch(() => {});
        data = await task;
        if (data === undefined) {
          return null;
        }
        if (data?.coordinated === false) {
          // Into the converted model's frame: its coordination matrix times the IFC's placement.
          const coordination = await entry.model.coordination();
          const m = new THREE.Matrix4();
          for (const mesh of data.meshes) {
            mesh.matrix = coordination.clone().multiply(m.fromArray(mesh.matrix)).toArray();
          }
          delete data.coordinated;
        }
      }
      console.info(`Modellvisaren: ${entry.name}: cached before textures were read; its IFC `
        + (found ? `names a texture map (scanned in ${scanned.toFixed(0)} ms) and was read for its textures alone, `
          + `${(performance.now() - started).toFixed(0)} ms in all` : `names no texture map (scanned in ${scanned.toFixed(0)} ms)`)
        + "; no conversion.");
      if (!still()) {
        return null;
      }
      if (key && cache) {
        try {
          const cached = await cache.get(key);
          const parts = cached ? await readSlices(await toReader(cached), slice) : [];
          const bytes = new Uint8Array(parts.reduce((n, part) => n + part.byteLength, 0));
          let at = 0;
          for (const part of parts) {
            bytes.set(part, at);
            at += part.byteLength;
          }
          const stored = unpackCache(bytes);
          if (stored.annotations && !("textures" in stored.annotations)) {
            stored.annotations.textures = data;
            const packed = packCache(stored.frag, stored.annotations);
            await cache.put(key, packed);
            emit("cached", { key, bytes: packed.byteLength });
          }
        } catch (error) {
          console.warn("could not cache the model's textures", error);
        }
      }
      if (!data || !still()) {
        return null;
      }
      attachTextures(entry, data, source);
      return entry.texturesReady;
    } catch (error) {
      if (still()) {
        console.warn(`Modellvisaren: ${entry.name}: its textures could not be read`, error);
      }
      return null;
    } finally {
      stop();
    }
  }

  /**
   * The textures the IFC holds (src/textures.js), drawn over the model's bodies when their images
   * are decoded (src/texture-view.js): the model is on screen in its colours before that, and a
   * model without any does nothing here. `entry.texturesReady` settles when they are drawn.
   */
  function attachTextures(entry, data, source) {
    if (!data) {
      entry.texturesReady = Promise.resolve(null);
      return;
    }
    let base = null;
    try {
      const at = source.base ?? source.url;
      base = at ? new URL(at, location.href).href : null;
    } catch {
      base = null;
    }
    const { model } = entry;
    entry.texturesReady = drawTextures(data, model, { renderer: engine.renderer, base, name: entry.name, onChange: () => engine.requestRender() })
      .then((view) => {
        if (models.get(model.modelId) !== entry) {
          // Closed while the images were decoded.
          view?.dispose();
          return null;
        }
        model.attachTextures(view);
        engine.requestRender();
        return view;
      })
      .catch((error) => {
        console.warn("textures", error);
        return null;
      });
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

  /** Whether the models on screen draw IfcSpace and nothing else. */
  function spacesOnly() {
    let any = false;
    for (const { classes } of models.values()) {
      for (const [k, { ids, count }] of classes ?? []) {
        if ((count ?? ids.length) === 0) {
          continue;
        }
        if (k !== SPACES) {
          return false;
        }
        any = true;
      }
    }
    return any;
  }

  const filter = createFilterPanel({
    $,
    models,
    t,
    changed: () => applyVisibility().catch(report),
    // Off while Visa rum is off, unless spaces are all there is: a model of rooms only shows them.
    offByDefault: (k) => k === SPACES && !showSpaces && !spacesOnly(),
  });
  debug.filter = filter;

  /**
   * The INK of the drawings (`annotationInk` option, setAnnotationInk), as a PDF viewer
   * replaces a document's colours: every label, and the black, white and grey lines, in
   * one colour; coloured lines and fills keep theirs. Null: the file's own, black and
   * white swapped on the dark theme, which made a drawing's black text and lines white
   * (user, 2026-11-24: "should be a setting").
   */
  let annotationInk = typeof options.annotationInk === "string" && options.annotationInk !== "auto" ? options.annotationInk : null;
  /** Hidden from the right-click menu (Dölj), by GlobalId, until "Visa allt" or clearHidden(). Kept for models opened later. */
  const hiddenGuids = new Set();
  /** The host's elements, by GlobalId (showOnlyGuids, setGuidColours). Kept for models opened later. */
  let onlyGuids = null;
  /**
   * Referens (user, 2026-12-02): what showOnlyGuids leaves out is drawn as it
   * is instead of hidden, and what it names is marked (REFERENCE_MARK) - the
   * rest of the model as reference, to see whether something there should have
   * been in the table too.
   */
  let reference = false;
  /**
   * The colour of what the host shows while Referens is on (user, 2026-12-02:
   * a see-through rest took seconds to draw on a large model; the rest is
   * drawn as it is instead, and what the table lists is marked). Under the
   * host's own colours (setGuidColours), which win where they are.
   */
  const REFERENCE_MARK = "#2563eb";
  let guidColours = [];
  const uncut = createUncut(engine.scene);
  debug.uncut = uncut;

  /**
   * Mät yta (sheet/measure.js): the faces measured, lit in a colour on the
   * element's own surface - drawn a hair in front of it, so the side behind
   * stays as it is - and the hook a click goes to instead of the selection.
   */
  const measured = new THREE.Group();
  measured.renderOrder = 7;
  engine.scene.add(measured);
  let measureHook = null;
  function showMeasured(triangles, colour = "#06b6d4") {
    for (const child of [...measured.children]) {
      child.geometry.dispose();
      child.material.dispose();
      measured.remove(child);
    }
    if (triangles && triangles.length >= 9) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(triangles, 3));
      const fill = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        color: new THREE.Color(colour), transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
      }));
      fill.renderOrder = 7;
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 20), new THREE.LineBasicMaterial({ color: new THREE.Color(colour) }));
      edges.renderOrder = 8;
      measured.add(fill, edges);
    }
    engine.requestRender();
  }
  /** What was last asked for (setUncutGuids), so the same again costs nothing. */
  let uncutKey = "";
  /** The opens they apply to, as a list of ids; null: every model. */
  let onlyModels = null;
  let colourModels = null;
  /** One host call at a time: each rewrites a model's visibility or colours in several worker calls. */
  let hostWork = Promise.resolve();
  const inTurn = (work) => {
    const task = track(hostWork.then(work));
    hostWork = task.catch(() => {});
    return task;
  };

  /**
   * GHOSTED isolation (isolate(guids, { ghost })): what Isolera leaves out is drawn
   * see-through at this opacity instead of hidden, so the rest stays as context (MV-3).
   * Null: left out is hidden.
   */
  let ghostOpacity = null;
  /** The colour the ghosted context is drawn in. */
  const GHOST = "#b4b9c2";

  /** The host's colours on a model, by GlobalId; a selected item stays drawn as selected. */
  async function applyColours(entry) {
    const { model } = entry;
    const groups = [];
    // The ghosted context first: the host's colours below win on the elements they name.
    const alone = section?.isolated;
    if (alone && ghostOpacity !== null) {
      const kept = new Set(await model.drawnIdsOf(alone));
      const ghosted = (await model.drawnIds()).filter((id) => !kept.has(id));
      if (ghosted.length > 0) {
        groups.push({ ids: ghosted, colour: GHOST, opacity: ghostOpacity });
      }
    }
    // Referens: what the host shows, marked, under its own colours.
    if (entry.markedIds?.length > 0) {
      groups.push({ ids: entry.markedIds, colour: REFERENCE_MARK });
    }
    for (const { guids, colour, opacity } of !colourModels || colourModels.includes(entry.id) ? guidColours : []) {
      const ids = await model.drawnIdsOf(guids);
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
  async function applyVisibility(only) {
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
        if (entry.grids && entry.grids.group.visible !== (showGrids && entry.model.shown)) {
          entry.grids.group.visible = showGrids && entry.model.shown;
          engine.requestRender();
        }
        const hidden = filter.hiddenIn(entry, (k) => k === SPACES && entry.noSpaces);
        // Referens: what the host left out is drawn as it is, and what it named marked (applyColours).
        let marked = [];
        if (onlyGuids && (!onlyModels || onlyModels.includes(entry.id))) {
          const kept = new Set(await model.drawnIdsOf(onlyGuids));
          if (reference) {
            marked = [...kept].filter((id) => !hidden.has(id));
          } else {
            for (const id of await model.drawnIds()) {
              if (!kept.has(id)) {
                hidden.add(id);
              }
            }
          }
        }
        // Dölj, from the right-click menu: these never, whatever else is drawn.
        if (hiddenGuids.size > 0) {
          for (const id of await model.localIdsOf([...hiddenGuids])) {
            if (id !== null && id !== undefined) {
              hidden.add(id);
            }
          }
        }
        // Isolera, on top of it all: of what would be drawn, only these (ghosted: all, the rest see-through).
        const alone = section?.isolated;
        if (alone && ghostOpacity === null) {
          const kept = new Set(await model.drawnIdsOf(alone));
          for (const id of await model.drawnIds()) {
            if (!kept.has(id)) {
              hidden.add(id);
            }
          }
        }
        await model.setHidden(hidden);
        // An ostskiva's drawing goes with its sheet: isolated, filtered or hidden alike.
        if (entry.annotations?.setHidden(hidden)) {
          engine.requestRender();
        }
        marked = marked.filter((id) => !hidden.has(id));
        const before = entry.markedIds ?? [];
        if (marked.length !== before.length || marked.some((id, i) => id !== before[i])) {
          entry.markedIds = marked;
          await applyColours(entry);
        }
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
    /**
     * Earlier face cuts, where they were when "+" picked the next one: each
     * `{ plane, direction, offset, span, flipped, anchor, gizmo }`, its own arrow
     * on show. A press on one of those arrows makes that cut the active one again
     * (activate), and the one that was active is kept in its place.
     */
    const kept = [];
    /** Where the active cut's arrow stands: the clicked point of a face cut (THREE.Vector3), else null (the middle). */
    let anchor = null;
    /** The active cut's id; each kept one carries its own. */
    let activeId = null;
    let nextCutId = 1;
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
    /** How long the box's arrows are on screen (CSS px) and whether they show at all (boxArrows, setBoxArrows). */
    const arrowPixels = (value) => (Number.isFinite(value) && value > 0 ? value : 90);
    const boxHandles = createBoxHandles(engine.overlay, { pixels: arrowPixels(options.boxArrows?.pixels) });
    let boxArrowsShown = options.boxArrows?.visible ?? true;
    const axisButtons = [...tool.querySelectorAll("button[data-box-axis]")];
    /** The box as it is drawn and cut now, in its own frame: turned `boxRotation` radians about scene Y (section.js). */
    const boxExtent = new THREE.Box3();
    let boxRotation = 0;
    /** A direction along the box's own `axis` (0, 1, 2), in the scene. */
    const boxAxis = (axis) => toWorld(new THREE.Vector3().setComponent(axis, 1).toArray(), boxRotation);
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
    /** Referens: the rest of the model beside what the host shows (showOnlyGuids), that marked. */
    const referenceButton = $("section-reference");
    let isolated = null;
    const refreshBox = () => {
      boxButton.disabled = !boxOn && target().length === 0;
      boxButton.classList.toggle("on", boxOn);
      isolateButton.disabled = !isolated && target().length === 0;
      isolateButton.classList.toggle("on", Boolean(isolated));
      referenceButton.disabled = !onlyGuids;
      referenceButton.classList.toggle("on", reference && Boolean(onlyGuids));
      referenceButton.title = onlyGuids
        ? (reference
          ? t("Resten av modellen visas som referens, det tabellen listar i blått. Tryck för att dölja resten", "The rest of the model is shown as reference, what the table lists in blue. Press to hide the rest")
          : t("Visa resten av modellen som referens: det tabellen listar markeras i blått", "Show the rest of the model as reference: what the table lists is marked in blue"))
        : t("Referens: när bara en del av modellen visas (en tabell, en mall) visas resten också, och delen markeras", "Reference: when only part of the model is shown (a table, a template) the rest is shown too, and the part marked");
    };
    function setReference(on) {
      reference = Boolean(on);
      refreshBox();
      emit("reference", { on: reference });
      return inTurn(() => applyVisibility());
    }
    /**
     * `ghost` (0..1, from the host's isolate): the rest drawn see-through instead of hidden.
     * Every other path (the button, the menu, a new target, a reset) isolates plainly, so the
     * ghost goes with it; the colours are always drawn again, so no ghost paint is left over.
     */
    function isolate(guids, ghost = null) {
      isolated = guids && guids.length > 0 ? [...guids] : null;
      ghostOpacity = isolated && Number.isFinite(ghost) ? Math.min(1, Math.max(0, ghost)) : null;
      refreshBox();
      emit("isolate", { guids: isolated });
      // Isolated (the tool's Isolera, or the host's isolate()): the camera turns about what is left.
      if (isolated) {
        void orbitAbout(isolated).catch(report);
      }
      return inTurn(async () => {
        await applyVisibility();
        for (const entry of models.values()) {
          await applyColours(entry);
        }
      });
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
    referenceButton.querySelector("span").textContent = t("Referens", "Reference");
    referenceButton.addEventListener("click", () => {
      setReference(!reference).catch(report);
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
      gizmo.place(direction, offset, boxOfAll(), anchor);
      gizmo.fitToView(engine.camera, canvas.clientHeight);
      engine.update();
    }

    /**
     * Puts a cut along `along` at `offset` (the middle of the model when omitted),
     * its arrow where `at` (a THREE.Vector3, the clicked point) meets it, or in the
     * middle without one.
     */
    function place(name, along, offset, at = null) {
      // Every cut placed is a new one, with an id of its own (getCuts, removeCut).
      activeId = `cut-${nextCutId++}`;
      span = cutRange(along, boxOf());
      direction = along;
      anchor = at ? at.clone() : null;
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

    /** The active cut stays where it is, as one of the kept ones, with its arrow. */
    function keep() {
      const plane = cut.clone();
      const own = createGizmo(engine.overlay, accent());
      own.place(direction, offset, boxOfAll(), anchor);
      own.fitToView(engine.camera, canvas.clientHeight);
      kept.push({ plane, direction, offset, span, flipped, anchor, gizmo: own, id: activeId, mode });
      engine.setCut(plane, true);
    }

    /** A kept cut becomes the active one again: its plane, arrow and name ("plan" or "face") with it. */
    function restore(one) {
      engine.setCut(one.plane, false);
      one.gizmo.dispose();
      activeId = one.id;
      direction = one.direction;
      span = one.span;
      flipped = one.flipped;
      anchor = one.anchor;
      mode = one.mode ?? "face";
      mark(mode);
      moveTo(one.offset);
      refreshAdd();
    }

    /** The cuts on, by id: the active one first, the side cut away being where `normal` points from `point`. */
    function cuts() {
      const one = (id, d, s, f, at) => {
        const n = f ? d.map((v) => -v) : [...d];
        const p = at ? at.clone().addScaledVector(new THREE.Vector3(...d), s - at.dot(new THREE.Vector3(...d))) : new THREE.Vector3(...d).multiplyScalar(s);
        return { id, normal: n.map((v) => v + 0), point: p.toArray() };
      };
      const out = [];
      if (direction) {
        out.push(one(activeId, direction, offset, flipped, anchor));
      }
      for (const k of kept) {
        out.push(one(k.id, k.direction, k.offset, k.flipped, k.anchor));
      }
      return out;
    }

    /**
     * A cut exactly where the host says (a BCF viewpoint's planes): what lies on the side
     * `normal` points to from `point` is cut away. `add` keeps the cuts already on. Its id.
     */
    function addCut(normal, point, add = true) {
      const n = new THREE.Vector3(...normal);
      const at = new THREE.Vector3(...point);
      // Checked before anything changes: a refused plane leaves the cuts as they were.
      if ((nothingOpen())
          || !(n.length() > 1e-9) || ![...n.toArray(), ...at.toArray()].every(Number.isFinite)) {
        return null;
      }
      boxOff();
      arm(false);
      if (add && direction) {
        keep();
      } else {
        dropKept();
      }
      n.normalize();
      const s = n.dot(at);
      place("face", n.toArray(), s, at);
      // Exactly where given, also beyond the model (a BCF plane may lie outside it): the
      // slider's range grows to take it, where a plane of the tool is held inside the model.
      if (s < span.min || s > span.max) {
        span = { min: Math.min(span.min, s), max: Math.max(span.max, s) };
        moveTo(s);
      }
      return activeId;
    }

    /** Takes the cut `id` off; the active one gives way to the last kept, if any. */
    function removeCut(id) {
      if (id === activeId && direction) {
        const last = kept.pop();
        if (!last) {
          off();
          return true;
        }
        restore(last);
        return true;
      }
      const index = kept.findIndex((k) => k.id === id);
      if (index < 0) {
        return false;
      }
      const [one] = kept.splice(index, 1);
      engine.setCut(one.plane, false);
      one.gizmo.dispose();
      refreshAdd();
      engine.update();
      return true;
    }

    /** Takes the kept cuts off (the active one is off()'s). */
    function dropKept() {
      for (const one of kept.splice(0)) {
        engine.setCut(one.plane, false);
        one.gizmo.dispose();
      }
      refreshAdd();
      engine.requestRender();
    }

    /** The kept cut `index` becomes the active one (its arrow was pressed); the active one is kept instead. */
    function activate(index) {
      const [one] = kept.splice(index, 1);
      keep();
      restore(one);
    }

    /** The kept cut whose arrow is under the pointer, by index, or -1. */
    const keptArrowAt = (ndc) => kept.findIndex((one) => one.gizmo.onArrow(ndc, engine.camera));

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
      if (nothingOpen()) {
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
      cutThrough(hit, more);
      return true;
    }

    /**
     * A face cut through `hit` (`{ point, normal?, margin? }`), its arrow at the
     * point; `more` keeps the cuts already on (as "+"), else they go.
     */
    function cutThrough(hit, more = false) {
      boxOff();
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
      place("face", face.direction, face.offset + (hit.margin ?? 0), hit.point);
    }

    /**
     * The box around `guids`: the cut's six planes, the outline, and the view moved onto it. `orient` (default the
     * viewer's boxOrient, else 0): 0 the world-axis box; "auto" turned to the elements' own heading in plan (orientedOf); a number, that
     * rotation in radians about scene Y. `margin` overrides the viewer's boxMargin (and then boxTop and boxBottom
     * too), `top` and `bottom` those; `frame` false leaves the camera where it is.
     */
    function boxAround(guids, opts = {}) {
      return track(boxAroundOf(guids, opts));
    }
    async function boxAroundOf(guids, { orient = options.boxOrient ?? 0, margin, top, bottom, frame = true } = {}) {
      const own = margin !== undefined;
      const pad = (extent) => extentAround(extent, own ? margin : options.boxMargin ?? 1,
        top ?? (own ? undefined : options.boxTop), bottom ?? (own ? undefined : options.boxBottom));
      if (orient) {
        const oriented = await orientedOf(guids, orient);
        if (!oriented) {
          return false;
        }
        if (oriented.rotation) {
          return boxTo(pad(oriented), frame, oriented.rotation);
        }
      }
      // Unturned: the elements' boxes as fragments gives them, exactly as it always was.
      const around = await worldBoxOf(guids);
      if (around.isEmpty()) {
        return false;
      }
      return boxTo(pad({ min: around.min.toArray(), max: around.max.toArray() }), frame);
    }

    /** The elements' world-axis box, the union of their boxes in every model. */
    async function worldBoxOf(guids) {
      const around = new THREE.Box3();
      for (const { model } of models.values()) {
        const ids = await model.drawnIdsOf(guids);
        if (ids.length > 0) {
          around.union(await model.boxOf(ids));
        }
      }
      return around;
    }

    /** More elements than this and "auto" reads no geometry: the world-axis box (a whole table's group, say). */
    const ORIENT_MOST = 64;

    /**
     * The elements' box in their own heading (`orient` "auto") or a given rotation (a number): `{ min, max, rotation }`,
     * min and max in the box's frame, unpadded; null when no model holds any of them. "auto" takes the heading from
     * the elements' vertices (section.js planHeading: the smallest rectangle around them in plan), not from an item
     * placement, which fragments does not hand over for every element (a wall's geometry is mostly baked in place).
     */
    async function orientedOf(guids, orient = "auto") {
      const unturned = async () => {
        const around = await worldBoxOf(guids);
        return around.isEmpty() ? null : { min: around.min.toArray(), max: around.max.toArray(), rotation: 0 };
      };
      if (!orient || (orient === "auto" && guids.length > ORIENT_MOST)) {
        return unturned();
      }
      const points = [];
      const point = new THREE.Vector3();
      const matrix = new THREE.Matrix4();
      for (const { model } of models.values()) {
        const ids = (await model.localIdsOf(guids)).filter((id) => id !== null && id !== undefined);
        if (ids.length === 0) {
          continue;
        }
        const { parts, world } = await model.geometryOf(ids);
        for (const part of parts) {
          if (!part.positions) {
            continue;
          }
          matrix.fromArray(part.transform.elements).premultiply(world);
          for (let i = 0; i + 2 < part.positions.length; i += 3) {
            point.set(part.positions[i], part.positions[i + 1], part.positions[i + 2]).applyMatrix4(matrix);
            points.push([point.x, point.y, point.z]);
          }
        }
      }
      // Held, but without triangles fragments hands over: the world-axis box still goes around it.
      const oriented = points.length > 0 ? orientedExtent(points, orient) : null;
      return oriented && oriented.rotation ? oriented : unturned();
    }

    /**
     * The box at `extent` (`{ min, max }`, in the box's frame), as it is: its planes and outline; `frame` moves the
     * view onto it. `rotation` (radians about scene Y, section.js toWorld) turns it; 0 is the world-axis box.
     */
    function boxTo(extent, frame = false, rotation = 0) {
      boxExtent.min.fromArray(extent.min);
      boxExtent.max.fromArray(extent.max);
      boxRotation = Number.isFinite(rotation) ? rotation : 0;
      if (!boxOn) {
        boxOn = true;
        arm(false);
        off();
        // Every side has its arrow from the start (user, 2026-11-24); X, Y and Z take them off and back.
        for (const axis of [0, 1, 2]) {
          boxAxes.add(axis);
        }
        for (const button of axisButtons) {
          button.classList.add("on");
        }
        for (const plane of boxCut) {
          engine.setCut(plane, true);
        }
        tool.classList.add("boxing");
      }
      showExtent();
      if (frame) {
        // Turned, a box of the same size about its centre in the scene: the same sphere to fit.
        engine.frame(boxRotation ? boxExtent.clone().translate(centreOffset()) : boxExtent);
      }
      refreshBox();
      return true;
    }

    /** What moves the box's own-frame centre to its centre in the scene (zero unturned). */
    function centreOffset() {
      const local = boxExtent.getCenter(new THREE.Vector3());
      return new THREE.Vector3(...toWorld(local.toArray(), boxRotation)).sub(local);
    }

    /** The box as the host sees it: `{ min, max }` in its own frame, `rotation`, `centre` (scene), `halfSize`. */
    function boxState() {
      const box = { min: boxExtent.min.toArray(), max: boxExtent.max.toArray() };
      return { ...box, ...boxFrame(box, boxRotation) };
    }

    /** The cut, the outline and the arrows where `boxExtent` says. */
    function showExtent() {
      boxPlanes({ min: boxExtent.min.toArray(), max: boxExtent.max.toArray() }, 0, boxRotation).forEach(({ normal, constant }, i) => {
        boxCut[i].normal.set(...normal);
        boxCut[i].constant = constant;
      });
      boxOutline.place(boxExtent, boxRotation);
      // Hidden arrows (setBoxArrows): the box cuts and is outlined as ever, with nothing to grab.
      boxHandles.place(boxExtent, boxArrowsShown ? boxAxes : new Set(), boxRotation);
      boxHandles.fitToView(engine.camera, engine.canvas.clientHeight);
      engine.update();
      emit("section-box", { on: true, box: boxState() });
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
      boxHandles.place(boxExtent, boxAxes, boxRotation);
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
      anchor = null;
      activeId = null;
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
      for (const one of kept) {
        one.gizmo.fitToView(engine.camera, canvas.clientHeight);
      }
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

    /**
     * SHIFT + DRAG on a cut face moves that cut, as the arrow would, from anywhere on
     * its face (the hub's viewer had it). The face under the pointer is where the ray
     * goes INTO what the cuts keep: of the planes it enters (their kept side, the
     * normal's, ahead), the last one. A kept cut grabbed this way becomes the active
     * one, as a press on its arrow makes it. With the section box on, the side the
     * ray enters the box through. Null: nothing to grab there.
     */
    function shiftGrab(ray) {
      if (boxOn) {
        // In the box's own frame, where it is a Box3: the ray turned back by its rotation.
        const local = new THREE.Ray(new THREE.Vector3(...toLocal(ray.origin.toArray(), boxRotation)),
          new THREE.Vector3(...toLocal(ray.direction.toArray(), boxRotation)));
        const inside = local.intersectBox(boxExtent, new THREE.Vector3());
        if (!inside) {
          return null;
        }
        let best = null;
        for (let axis = 0; axis < 3; axis++) {
          for (const side of [0, 1]) {
            const at = (side === 0 ? boxExtent.min : boxExtent.max).getComponent(axis);
            const off = Math.abs(inside.getComponent(axis) - at);
            if (!best || off < best.off) {
              best = { axis, side, off };
            }
          }
        }
        return { kind: "box", axis: best.axis, side: best.side, point: new THREE.Vector3(...toWorld(inside.toArray(), boxRotation)), local: inside };
      }
      const planes = direction ? [{ index: -1, plane: cut }] : [];
      kept.forEach((one, index) => planes.push({ index, plane: one.plane }));
      let best = null;
      for (const candidate of planes) {
        const facing = candidate.plane.normal.dot(ray.direction);
        if (facing <= 1e-6) {
          continue;
        }
        const t = -candidate.plane.distanceToPoint(ray.origin) / facing;
        if (t > 0 && (!best || t > best.t)) {
          best = { ...candidate, t };
        }
      }
      if (!best) {
        return null;
      }
      const point = ray.at(best.t, new THREE.Vector3());
      const sceneBox = boxOfAll();
      if (sceneBox.isEmpty() || !sceneBox.clone().expandByScalar(0.5).containsPoint(point)) {
        return null;
      }
      return { kind: "cut", index: best.index, point };
    }

    onWindow("pointerdown", (event) => {
      if (event.button === 0 && event.shiftKey && stage.contains(event.target)) {
        const ray = rayOf(event);
        const grab = shiftGrab(ray);
        if (grab) {
          event.stopImmediatePropagation();
          event.preventDefault();
          engine.setCameraEnabled(false);
          stage.classList.add("dragging-cut");
          if (grab.kind === "box") {
            // Along the box's own axis: in the scene, d·p of a point is its coordinate in the box's frame.
            const along = offsetAlongAxis(grab.point.toArray(), boxAxis(grab.axis),
              ray.origin.toArray(), ray.direction.toArray());
            boxDrag = { axis: grab.axis, side: grab.side, y: event.clientY,
              from: (grab.side === 0 ? boxExtent.min : boxExtent.max).getComponent(grab.axis),
              origin: grab.point, start: along ?? grab.local.getComponent(grab.axis) };
            boxHandles.hot(grab.axis);
            engine.requestRender();
            return;
          }
          if (grab.index >= 0) {
            activate(grab.index);
          }
          const along = offsetAlongAxis(grab.point.toArray(), direction, ray.origin.toArray(), ray.direction.toArray());
          dragging = { y: event.clientY, from: offset, origin: grab.point, start: along ?? offset };
          hot(true);
          return;
        }
      }
      const arrow = event.button === 0 && stage.contains(event.target) ? boxHandles.hit(ndcOf(event), engine.camera) : null;
      if (arrow) {
        event.stopImmediatePropagation();
        event.preventDefault();
        boxDrag = { ...arrow, y: event.clientY, from: (arrow.side === 0 ? boxExtent.min : boxExtent.max).getComponent(arrow.axis) };
        engine.setCameraEnabled(false);
        boxHandles.hot(arrow.axis);
        engine.requestRender();
        stage.classList.add("dragging-cut");
        return;
      }
      if (event.button !== 0 || !direction || !stage.contains(event.target)) {
        return;
      }
      if (!gizmo.onArrow(ndcOf(event), engine.camera)) {
        // A kept cut's arrow: that cut becomes the active one, and the drag moves it.
        const index = keptArrowAt(ndcOf(event));
        if (index < 0) {
          return;
        }
        activate(index);
      }
      event.stopImmediatePropagation();
      event.preventDefault();
      dragging = { y: event.clientY, from: offset };
      engine.setCameraEnabled(false);
      hot(true);
      stage.classList.add("dragging-cut");
    }, { capture: true, signal });

    onWindow("pointermove", (event) => {
      if (boxDrag) {
        event.stopImmediatePropagation();
        const ray = rayOf(event);
        const axisLine = boxAxis(boxDrag.axis);
        // A shift-drag holds on to the point pressed on the side: the side moves by what it moves.
        const along = boxDrag.origin
          ? offsetAlongAxis(boxDrag.origin.toArray(), axisLine, ray.origin.toArray(), ray.direction.toArray())
          : offsetAlongAxis(boxHandles.centre(boxDrag.axis, boxDrag.side).toArray(), axisLine, ray.origin.toArray(), ray.direction.toArray());
        const at = along === null ? null : boxDrag.origin ? boxDrag.from + (along - boxDrag.start) : along;
        // Looking straight along the axis there is no closest point: up and down the screen moves the side.
        moveSide(boxDrag.axis, boxDrag.side, at ?? boxDrag.from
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
          (dragging.origin ?? gizmo.centre).toArray(), direction, ray.origin.toArray(), ray.direction.toArray());
        // A shift-drag holds on to the point pressed on the face: the cut moves by what it moves.
        const moved = along === null ? null : dragging.origin ? dragging.from + (along - dragging.start) : along;
        // Looking straight along the axis (down on a plan cut) there is no
        // closest point: then up and down the screen moves the cut.
        const at = moved ?? dragging.from
          + ((dragging.y - event.clientY) / canvas.clientHeight) * (span.max - span.min);
        moveTo(at);
        return;
      }
      if (event.shiftKey && event.buttons === 0 && stage.contains(event.target) && (direction || boxOn)) {
        stage.classList.toggle("over-cut", shiftGrab(rayOf(event)) !== null);
        return;
      }
      if (direction && stage.contains(event.target) && event.buttons === 0) {
        const over = gizmo.onArrow(ndcOf(event), engine.camera);
        const overKept = over ? -1 : keptArrowAt(ndcOf(event));
        kept.forEach((one, index) => one.gizmo.hot(index === overKept));
        hot(over);
        stage.classList.toggle("over-cut", over || overKept >= 0);
      }
    }, { capture: true, signal });

    const endDrag = (event) => {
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
    onWindow("pointerup", endDrag, { capture: true, signal });
    onWindow("pointercancel", endDrag, { capture: true, signal });

    debug.section = {
      choose,
      add,
      off,
      get mode() { return mode; },
      get armed() { return armed; },
      get adding() { return adding; },
      /** The kept face cuts, as `{ normal, constant }`. */
      get kept() { return kept.map(({ plane: p }) => ({ normal: p.normal.toArray(), constant: p.constant })); },
      /** The kept cuts' gizmos, for the bench. */
      get keptGizmos() { return kept.map((one) => one.gizmo); },
      get offset() { return offset; },
      get dragging() { return dragging !== null; },
      gizmo,
      boxHandles,
      boxExtent,
      get boxRotation() { return boxRotation; },
      boxAround,
      orientedOf,
      plane: cut,
      slider,
    };
    return {
      off,
      takeClick,
      cutThrough,
      cuts,
      addCut,
      removeCut,
      get count() { return (direction ? 1 : 0) + kept.length; },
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
      boxTo,
      orientedOf,
      /** The box's arrows shown or hidden, and their length on screen; a box that is on follows at once. */
      setBoxArrows({ visible, pixels } = {}) {
        if (typeof visible === "boolean") {
          boxArrowsShown = visible;
        }
        if (pixels !== undefined) {
          boxHandles.pixels = arrowPixels(pixels);
        }
        if (boxOn) {
          showExtent();
        } else {
          engine.requestRender();
        }
      },
      get boxArrows() {
        return { visible: boxArrowsShown, pixels: boxHandles.pixels };
      },
      /** The box on now (boxState), or null. */
      get box() { return boxOn ? boxState() : null; },
      setReference,
      /** The host's showOnlyGuids changed: Referens is there to press or not. */
      refresh: refreshBox,
      /** The theme changed: the cut in the new accent. */
      retint() {
        gizmo.setAccent(accent());
        for (const one of kept) {
          one.gizmo.setAccent(accent());
        }
        boxOutline.setAccent(accent());
        engine.requestRender();
      },
      reset() {
        arm(false);
        boxOff();
        off();
        isolated = null;
        ghostOpacity = null;
        refreshBox();
        tool.hidden = false;
        rail.hidden = false;
        info.unpark();
      },
      /** A model is in: the tool and the rail show (nothing else changes). */
      reveal() {
        tool.hidden = false;
        rail.hidden = false;
        info.unpark();
      },
      /** No model: no cut and no tool. */
      hide() {
        arm(false);
        boxOff();
        off();
        isolated = null;
        ghostOpacity = null;
        refreshBox();
        tool.hidden = true;
        rail.hidden = true;
        info.park();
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
    drawingSet.mark(null, selectionColour());
    if (models.size === 0) {
      if (target === null && drawingSet.drawings.size > 0) {
        emit("select", { item: null });
      }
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
    // Which open it is in, by the id the host gave it (the file name can repeat).
    item.model = models.get(target.model.modelId)?.id ?? null;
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
   * The nearest thing shown under the pointer, for the orbit's pivot and the
   * right-click menu: `{ point, normal, model, localId }` on a model, `{ point,
   * normal: null, cloud }` on a scan's point, or null. Every model is asked at once.
   */
  async function surfaceUnder(event) {
    const eye = engine.camera.position.clone();
    let best = null;
    const hits = await Promise.all([...models.values()].map((entry) => (entry.model.shown
      ? entry.model.raycast(event.clientX, event.clientY).then((hit) => hit && { ...hit, localId: entry.model.elementOf(hit.localId), model: entry.model }, (error) => {
        console.warn("raycast", error);
        return null;
      })
      : null)));
    for (const hit of hits) {
      if (hit && (!best || hit.point.distanceTo(eye) < best.point.distanceTo(eye))) {
        best = hit;
      }
    }
    if (pointClouds.clouds.size > 0) {
      const rect = engine.canvas.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1), engine.camera);
      const projection = rect.height / (2 * Math.tan(THREE.MathUtils.degToRad(engine.camera.fov) / 2));
      const point = pointClouds.pick(ray.ray, { projection, pixels: 5, planes: engine.clippingPlanes() });
      if (point && (!best || point.point.distanceTo(eye) < best.point.distanceTo(eye))) {
        // `scan` and `projection`: what a face cut needs to fit the scan's surface there (scanSurface).
        best = { point: point.point, normal: null, cloud: point.cloud, model: null, scan: point, projection };
      }
    }
    return best;
  }

  /**
   * What is under the pointer: every model is asked, and the hit nearest the
   * camera wins - a model in front hides the one behind it, as on screen.
   */
  async function hitAt(x, y) {
    const eye = engine.camera.position;
    let hit = null;
    let model = null;
    for (const entry of [...models.values()]) {
      if (!entry.model.shown) {
        continue;
      }
      const found = await entry.model.raycast(x, y);
      if (found && (!hit || found.point.distanceTo(eye) < hit.point.distanceTo(eye))) {
        // A panel of a curtain wall is the curtain wall (engine/assembly.js).
        hit = { ...found, localId: entry.model.elementOf(found.localId) };
        model = entry.model;
      }
    }
    return { hit, model };
  }

  async function pick(event) {
    if (nothingOpen()) {
      return;
    }
    const eye = engine.camera.position;
    let { hit, model } = await hitAt(event.clientX, event.clientY);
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
    const drawn = drawingSet.hit(ray, (at) => (engine.camera.isOrthographicCamera
      ? (engine.camera.top - engine.camera.bottom) / engine.camera.zoom / rect.height
      : (2 * Math.tan(THREE.MathUtils.degToRad(engine.camera.fov) / 2) * engine.camera.position.distanceTo(at)) / rect.height));
    if (drawn && (!label || drawn.distance < label.distance) && (!hit || drawn.distance <= hit.point.distanceTo(eye))) {
      await selectDrawing(drawn);
      return;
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
  let pressed = null;
  const onStage = (event) => stage.contains(event.target);
  // The canvas takes keyboard focus on a press, so Esc and F reach the viewer after a click.
  engine.canvas.tabIndex = -1;
  onWindow("pointerdown", (event) => {
    if (onStage(event)) {
      engine.canvas.focus({ preventScroll: true });
    }
    pressed = event.button === 0 && onStage(event) ? { x: event.clientX, y: event.clientY } : null;
  }, { capture: true, signal });

  /** The middle of what `guids` are, in the scene, or null where no model holds them. */
  async function centreOf(guids) {
    const around = new THREE.Box3();
    for (const { model } of models.values()) {
      const ids = await model.drawnIdsOf(guids);
      if (ids.length > 0) {
        around.union(await model.boxOf(ids));
      }
    }
    return around.isEmpty() ? null : around.getCenter(new THREE.Vector3());
  }
  /** Orbit about the middle of `guids`: what is isolated. */
  async function orbitAbout(guids) {
    const centre = guids && guids.length > 0 ? await centreOf(guids) : null;
    if (centre) {
      engine.setOrbitPoint(centre);
    }
  }
  onWindow("pointerup", (event) => {
    if (pressed && event.button === 0 && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 5) {
      // Measuring takes the click (a point of the length), not a pick.
      (measure.on ? measure.click(event) : pick(event)).catch(report);
    }
    pressed = null;
  }, { capture: true, signal });

  // ------------------------------------------------------------- looking around

  /**
   * Orbit or Titta runt (look around, src/look.js): the rail's globe button and
   * G switch. The globe stands for Orbit: lit by default, off in Titta runt.
   * Looking around, a drag turns the camera where it stands, the way
   * one looks around a room; the wheel moves it toward the cursor and back; the
   * right and middle buttons pan, as in Orbit; the keys move it as in Orbit. Switching moves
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
    const eye = camera.position.clone();
    const toward = new THREE.Vector3(x, y, 0.5).unproject(camera).sub(eye).normalize();
    const { deltaY } = event;
    // A fifth of the way to what is under the cursor, as StreamBIM (look.wheelStepToward).
    castAlong(eye, toward)
      .then((hit) => engine.step(wheelStepToward(deltaY, hit?.distance ?? null, radiusOfAll()), toward))
      .catch(report);
  }, { passive: false, signal });

  /**
   * Panning with the right or middle button: what is under the pointer
   * follows it. Its depth is the model's surface under the press, a room's
   * depth until that raycast answers or when it hits nothing.
   */
  let panning = null;
  stage.addEventListener("pointerdown", (event) => {
    if (engine.navigation !== "look" || (event.button !== 1 && event.button !== 2)) {
      return;
    }
    const drag = { x: event.clientX, y: event.clientY, depth: orbitDistance(null, radiusOfAll()) };
    panning = drag;
    const eye = engine.camera.position.clone();
    (async () => {
      let nearest = Infinity;
      for (const entry of models.values()) {
        const hit = entry.model.shown ? await entry.model.raycast(event.clientX, event.clientY) : null;
        if (hit) {
          nearest = Math.min(nearest, hit.point.distanceTo(eye));
        }
      }
      if (Number.isFinite(nearest) && nearest > 0.05) {
        drag.depth = nearest;
      }
    })().catch((error) => console.warn("pan depth", error));
  }, { signal });
  onWindow("pointermove", (event) => {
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
  onWindow("pointerup", endPan, { signal });
  onWindow("pointercancel", endPan, { signal });
  onWindow("blur", endPan, { signal });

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

  // ------------------------------------------------- orbit about the pressed point

  /**
   * In Orbit the left drag turns about the point under the press, as StreamBIM
   * does: a ring marks it while the drag lasts. camera-controls' own left drag
   * is off (engine): its orbit point cannot change during a drag. The raycast
   * answers a few milliseconds after the press; the drag until then is held
   * back and turned once the point is known. Pressing on nothing turns about
   * the orbit point as it was. Touch keeps camera-controls' own one-finger orbit.
   */
  /**
   * MEASURING (MV-13; the host's "Mät"): while on, a click puts a point on the surface
   * under it, the next click ends the length there - a line between them and its length
   * in metres beside it, drawn over the model; a "measure" event says it. Esc drops a
   * half-made one. The lengths stay until clearMeasurements() (or a close).
   */
  const measure = (() => {
    let on = false;
    let first = null;
    const done = [];
    const colour = () => `#${token("--_mv-accent", "#e8735a").getHexString()}`;
    const lineMaterial = new THREE.LineBasicMaterial({ color: colour(), depthTest: false, transparent: true });
    const dotMaterial = new THREE.PointsMaterial({ color: colour(), size: 8, sizeAttenuation: false, depthTest: false, transparent: true });
    const dot = (p) => {
      const points = new THREE.Points(new THREE.BufferGeometry().setFromPoints([p]), dotMaterial);
      points.renderOrder = 14;
      engine.overlay.add(points);
      return points;
    };
    const place = (m) => {
      const rect = engine.canvas.getBoundingClientRect();
      const mid = m.a.clone().add(m.b).multiplyScalar(0.5).project(engine.camera);
      const shown = mid.z < 1 && rect.width > 0;
      m.label.style.display = shown ? "" : "none";
      if (shown) {
        m.label.style.left = `${((mid.x + 1) / 2) * rect.width}px`;
        m.label.style.top = `${((1 - mid.y) / 2) * rect.height}px`;
      }
    };
    engine.onBeforeFrame(() => done.forEach(place));
    function cancel() {
      if (first) {
        engine.overlay.remove(first.marker);
        first.marker.geometry.dispose();
        first = null;
        engine.requestRender();
      }
    }
    return {
      get on() {
        return on;
      },
      set(next) {
        on = Boolean(next);
        stage.classList.toggle("measuring", on);
        if (!on) {
          cancel();
        }
      },
      cancel,
      get pending() {
        return first !== null;
      },
      async click(event) {
        const before = first;
        const hit = await surfaceUnder(event);
        // Measuring turned off, or another click answered first, while this one was asked: dropped.
        if (!hit || !on || first !== before) {
          return;
        }
        const p = hit.point.clone();
        if (!first) {
          first = { point: p, marker: dot(p) };
          engine.requestRender();
          return;
        }
        const a = first.point;
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, p]), lineMaterial);
        line.renderOrder = 14;
        engine.overlay.add(line);
        const label = document.createElement("div");
        label.className = "mv-measure-label";
        const length = a.distanceTo(p);
        label.textContent = `${length.toLocaleString(english ? "en-GB" : "sv-SE", { minimumFractionDigits: 3, maximumFractionDigits: 3 })} m`;
        root.appendChild(label);
        const m = { a, b: p, line, label, markers: [first.marker, dot(p)] };
        first = null;
        done.push(m);
        place(m);
        engine.requestRender();
        emit("measure", { length, from: a.toArray(), to: p.toArray() });
      },
      clear() {
        cancel();
        for (const m of done.splice(0)) {
          for (const object of [m.line, ...m.markers]) {
            engine.overlay.remove(object);
            object.geometry.dispose();
          }
          m.label.remove();
        }
        engine.requestRender();
      },
      get count() {
        return done.length;
      },
    };
  })();
  debug.measure = measure;

  const pivot = createPivot(engine.overlay, `#${token("--_mv-accent", "#e8735a").getHexString()}`);
  let orbiting = null;
  stage.addEventListener("pointerdown", (event) => {
    if (engine.navigation !== "orbit" || event.button !== 0 || event.pointerType === "touch") {
      return;
    }
    const drag = { x: event.clientX, y: event.clientY, dx: 0, dy: 0, ready: false };
    orbiting = drag;
    engine.orbitDragging = true;
    surfaceUnder(event).then((hit) => {
      if (orbiting !== drag) {
        return;
      }
      if (hit) {
        engine.orbitAbout(hit.point);
        pivot.show(hit.point);
        pivot.fitToView(engine.camera, engine.canvas.clientHeight);
        engine.requestRender();
      }
      drag.ready = true;
      if (drag.dx || drag.dy) {
        engine.orbitBy(drag.dx, drag.dy);
        drag.dx = 0;
        drag.dy = 0;
      }
    }).catch((error) => {
      console.warn("orbit point", error);
      drag.ready = true;
    });
  }, { signal });
  onWindow("pointermove", (event) => {
    if (!orbiting) {
      return;
    }
    const dx = event.clientX - orbiting.x;
    const dy = event.clientY - orbiting.y;
    orbiting.x = event.clientX;
    orbiting.y = event.clientY;
    if (orbiting.ready) {
      engine.orbitBy(dx, dy);
    } else {
      orbiting.dx += dx;
      orbiting.dy += dy;
    }
  }, { signal });
  const endOrbit = () => {
    if (!orbiting) {
      return;
    }
    if (orbiting.dx || orbiting.dy) {
      engine.orbitBy(orbiting.dx, orbiting.dy);
    }
    orbiting = null;
    engine.orbitDragging = false;
    pivot.hide();
    engine.requestRender();
    // Once still, the orbit point goes back straight ahead (engine settleOrbit), the view unchanged.
    engine.onceStill(() => {
      if (!orbiting) {
        engine.settleOrbit();
      }
    });
  };
  onWindow("pointerup", endOrbit, { signal });
  onWindow("pointercancel", endOrbit, { signal });
  onWindow("blur", endOrbit, { signal });
  engine.onCameraMove(() => pivot.fitToView(engine.camera, engine.canvas.clientHeight));
  debug.pivot = pivot;

  // ------------------------------------------------------- the right-click menu

  /**
   * A right click (press and release in one place: a right DRAG pans) opens a
   * menu for what is under the pointer, as StreamBIM's: the element is
   * selected, and the menu cuts through its face, boxes it, isolates or hides
   * it or frames it; "Visa allt" brings back
   * what was hidden or isolated. `contextMenu: false` turns it off.
   */
  const menu = createContextMenu(root, $("menu"));
  let rightPress = null;
  stage.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
  onWindow("pointerdown", (event) => {
    rightPress = event.button === 2 && onStage(event) ? { x: event.clientX, y: event.clientY } : null;
  }, { capture: true, signal });
  onWindow("pointerup", (event) => {
    const press = rightPress;
    rightPress = null;
    if (options.contextMenu === false || event.button !== 2 || !press
        || Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 5) {
      return;
    }
    openMenu({ clientX: event.clientX, clientY: event.clientY }).catch(report);
  }, { capture: true, signal });

  async function openMenu(at) {
    if (nothingOpen()) {
      return;
    }
    const hit = await surfaceUnder(at);
    let item = null;
    if (hit?.model && models.has(hit.model.modelId)) {
      await select({ model: hit.model, localId: hit.localId });
      [item] = await hit.model.items([hit.localId]);
    }
    const guid = item?.guid || null;
    const anyHidden = hiddenGuids.size > 0 || Boolean(section.isolated);
    const items = [];
    if (hit) {
      // On a scan's point, the surface its points lie on and the margin in front of them, as a
      // left click with "Klicka yta" gets them (scanSurface); else the cut takes away half the scan.
      const cutHit = hit.scan ? { ...hit, ...scanSurface(hit.scan, hit.projection) } : hit;
      items.push({ label: t("Snitt här", "Section here"), run: () => section.cutThrough(cutHit) });
    }
    if (guid) {
      items.push(
        { label: t("Snittbox runt", "Section box around"), run: () => section.boxAround([guid]).catch(report) },
        { label: t("Isolera", "Isolate"), run: () => section.isolate([guid]).catch(report) },
        { label: t("Dölj", "Hide"), run: () => hide([guid]).catch(report) },
        { label: t("Zooma till", "Zoom to"), run: () => frameGuids([guid]).catch(report) },
      );
    }
    if (items.length > 0) {
      items.push("-");
    }
    items.push(
      { label: t("Visa allt", "Show all"), disabled: !anyHidden, run: () => showAll().catch(report) },
      { label: t("Zooma till allt", "Fit all"), run: () => fit() },
    );
    menu.show(at.clientX, at.clientY, items);
  }

  /** Turns the camera onto the elements `guids`, wherever they are. False when no model shown holds any. */
  function frameGuids(guids) {
    return track(frameGuidsOf(guids));
  }
  async function frameGuidsOf(guids) {
    const box = new THREE.Box3();
    for (const entry of models.values()) {
      if (!entry.model.shown) {
        continue;
      }
      // A curtain wall's panels with it (engine/assembly.js).
      const ids = await entry.model.drawnIdsOf(guids);
      if (ids.length > 0) {
        box.union(await entry.model.boxOf(ids));
      }
    }
    if (box.isEmpty()) {
      return false;
    }
    engine.frame(box);
    return true;
  }

  /** Hides the elements `guids` (Dölj) on top of everything else drawn, until "Visa allt". */
  function hide(guids) {
    for (const guid of guids) {
      hiddenGuids.add(guid);
    }
    emit("hidden", { guids: [...hiddenGuids] });
    return inTurn(() => applyVisibility());
  }

  /** "Visa allt": what Dölj hid and what Isolera left out are drawn again. */
  async function showAll() {
    const had = hiddenGuids.size > 0;
    hiddenGuids.clear();
    if (had) {
      emit("hidden", { guids: [] });
    }
    if (section.isolated) {
      await section.isolate(null);
    } else {
      await inTurn(() => applyVisibility());
    }
  }

  debug.menu = menu;

  /**
   * The keys, while the focus is in the viewer (a click on the model puts it
   * there): Esc first cancels a "pick face" that is waiting for its click, then
   * closes the filter panel, then clears the SELECTION - a cut that is on
   * stays, as does the filter; F frames every model; G switches Orbit and
   * Titta runt, 1 and 2 choose Titta runt and Orbit; W A S D, the arrows, E, Q,
   * Page Up and Page Down move the camera (keys, above). Keys pressed elsewhere on the
   * host's page are the host's: it calls clearSelection(), fit() or
   * setNavigationMode().
   */
  /**
   * Moving with the keys, in either mode (StreamBIM's): W A S D or the arrows
   * forward, left, back and right, E or Page Up up, Q or Page Down down, in the
   * camera's own frame; Shift 2.2 times as fast. The speed is the distance to
   * what is straight ahead, a second (look.keySpeed), asked of the models every
   * tenth of a second while a key is held, so the camera slows toward a wall. The
   * view turns nowhere. Keys pressed elsewhere on the host's page are not taken.
   */
  const keys = (() => {
    const held = new Set();
    let frame = 0;
    let last = 0;
    let lastCast = -Infinity;
    let depth = null;
    const state = {
      fast: false,
      held,
      press(code) {
        held.add(code);
        if (!frame) {
          last = performance.now();
          lastCast = -Infinity;
          frame = requestAnimationFrame(tick);
        }
      },
      release(code) {
        held.delete(code);
      },
      clear() {
        held.clear();
        state.fast = false;
      },
    };
    function tick(now) {
      if (held.size === 0) {
        frame = 0;
        return;
      }
      const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
      last = now;
      if (now - lastCast > 100) {
        lastCast = now;
        const { position, direction } = engine.view();
        castAlong(position, direction).then((hit) => {
          depth = hit?.distance ?? null;
        }).catch(() => {});
      }
      const [right, up, forward] = moveDirection(held);
      const step = keySpeed(depth, radiusOfAll(), state.fast) * dt;
      engine.translate(right * step, up * step, forward * step);
      frame = requestAnimationFrame(tick);
    }
    onWindow("keyup", (event) => {
      if (event.key === "Shift") {
        state.fast = false;
      }
      held.delete(event.code);
    }, { signal });
    onWindow("blur", () => state.clear(), { signal });
    root.addEventListener("focusout", (event) => {
      if (!root.contains(event.relatedTarget)) {
        state.clear();
      }
    }, { signal });
    return state;
  })();
  debug.keys = keys;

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
    // 1 Titta runt, 2 Orbit, as StreamBIM's 1 and 2.
    if (plain && !event.repeat && (event.code === "Digit1" || event.code === "Numpad1")) {
      setNavigationMode("look").catch(report);
      return;
    }
    if (plain && !event.repeat && (event.code === "Digit2" || event.code === "Numpad2")) {
      setNavigationMode("orbit").catch(report);
      return;
    }
    if (event.key === "Shift") {
      keys.fast = true;
    }
    if (plain && MOVE_KEYS[event.code] && !nothingOpen()) {
      // The arrows and Page Up/Down would scroll the host's page.
      event.preventDefault();
      keys.fast = event.shiftKey;
      keys.press(event.code);
      return;
    }
    if (event.key === "Escape") {
      if (measure.pending) {
        measure.cancel();
        return;
      }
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
    } else if (plain && (event.key === "h" || event.key === "H")) {
      goHome();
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

    /**
     * ADDS a DWG or DXF drawing to the view, as the app's reader gives it
     * (app/Services/Drawings/DrawingReader.cs): `{ id?, name?, url }` of its
     * JSON, or `{ data }`. Placed by its own coordinates, with the scans.
     * Resolves to `{ id, name, from: "drawing" }`.
     */
    openDrawing(source) {
      if (destroyed) {
        return Promise.reject(new Error("the viewer was destroyed"));
      }
      const mine = generation;
      const id = source.id ?? `open-${++serial}`;
      const task = cloudQueue.then(() => openDrawingNow(source, id, mine));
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

    /** Empties the view: every model goes, also one that is still opening. */
    async close() {
      hideProgress();
      generation++;
      stopConversion?.();
      stopTextures?.();
      section.hide();
      await clearModels();
      await engine.update();
      debug.stage = "closed";
    },

    /** Frames every model (and goes back to Orbit from Titta runt). */
    fit,

    /**
     * The camera's view: `{ position, target, frame }`, `[x, y, z]` metres, Y up.
     * `frame` "scene" (the default) is the viewer's own scene; "model" is the IFC
     * placement turned Y up, the same whatever opens first (the project hub's
     * `viewer_home`), and is null with nothing open.
     */
    getView({ frame = "scene" } = {}) {
      return currentView(frame);
    },
    /**
     * Moves the camera to `view` (`{ position, target, frame? }`, points as arrays or
     * `{ x, y, z }`), smoothly unless `animate` is false, in Orbit. False when it is
     * not a view, or a "model" view with nothing open.
     */
    setView(view, { animate = true } = {}) {
      const parsed = parseView(view);
      const at = parsed && toScene(parsed, engine.origin());
      if (!at) {
        return false;
      }
      engine.goTo(at.position, at.target, animate);
      return true;
    },
    /**
     * The home view (as setView takes it), or null for none: the house on the
     * rail and H go there, and so does every fresh open from now on. Returns
     * false, and keeps the home it had, for something that is not a view.
     */
    setHome(view) {
      if (view === null || view === undefined) {
        home = null;
      } else {
        const parsed = parseView(view);
        if (!parsed) {
          return false;
        }
        home = parsed;
      }
      homeButton.hidden = !home;
      return true;
    },
    /** The home view, or null. */
    get home() {
      return home ? { ...home, position: [...home.position], target: [...home.target] } : null;
    },
    /** Goes to the home view: false when there is none, or it cannot be placed yet (a model view, nothing open). */
    goHome(options) {
      return goHome(options?.animate !== false);
    },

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
        ...[...drawingSet.drawings.values()].map(({ id, name, visible }) => ({ id, name, shown: visible, kind: "drawing" })),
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
    frameGuids(guids) {
      return frameGuids(guids);
    },

    /**
     * The drawings' ink: every label and the black, white and grey lines in `colour` (a CSS
     * colour: "#000000" for black), as a PDF viewer replaces a document's colours; null (or
     * "auto") for the file's own colours, black and white following the theme.
     */
    setAnnotationInk(colour) {
      annotationInk = typeof colour === "string" && colour !== "auto" ? colour : null;
      for (const entry of models.values()) {
        entry.annotations?.setInk(annotationInk);
      }
      drawingSet.setInk(annotationInk);
      engine.requestRender();
    },
    /** Draws again what the right-click menu's Dölj hid (a "hidden" event says so). */
    clearHidden() {
      if (hiddenGuids.size === 0) {
        return Promise.resolve();
      }
      hiddenGuids.clear();
      emit("hidden", { guids: [] });
      return inTurn(() => applyVisibility());
    },
    /** What the right-click menu's Dölj hid, by GlobalId. */
    get hiddenGuids() {
      return [...hiddenGuids];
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
        section.refresh();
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
    /**
     * Referens (the section tool's button): what showOnlyGuids leaves out is
     * drawn as it is, as reference, instead of hidden, and what it names is
     * marked in blue. Emits "reference".
     */
    setReference(on) {
      return section.setReference(on);
    },
    /** Referens is on. */
    get reference() {
      return reference;
    },
    /**
     * Puts the section box around the elements `guids`. False when no model holds any. `orient`: "auto" turns the box
     * to the elements' own heading in plan, a number turns it that many radians about scene Y, 0 keeps it on the
     * world's axes; the default is the viewer's `boxOrient` option, else 0. `margin`, `top`, `bottom` override
     * boxMargin, boxTop, boxBottom for this box; `frame` false leaves the camera alone.
     */
    sectionBox(guids, options) {
      return section.boxAround(guids, options);
    },
    /**
     * The elements' box in their own heading ("auto") or a given rotation, unpadded: `{ min, max, rotation }`, min and
     * max in the box's frame (section.js toWorld). Null when no model holds any.
     */
    orientedBoxOfGuids(guids, { orient = "auto" } = {}) {
      return section.orientedOf(guids, orient);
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
        for (const [i, { guid, id }] of held.entries()) {
          // A curtain wall has no box of its own: its parts'.
          const box = model.withParts([id]).length > 1 ? await model.boxOf(model.withParts([id])) : boxes[i];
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
          const { parts, world } = await model.geometryOf(model.withParts([id]));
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
    /**
     * Mät yta: `hook({ guid, point, normal, shift })` gets every click on the
     * model instead of the selection (null: clicks select again). `point` and
     * `normal` are the hit's in the scene, null where the click hit nothing.
     */
    setMeasureHook(hook) {
      measureHook = typeof hook === "function" ? hook : null;
      stage.classList.toggle("measuring", Boolean(measureHook));
    },
    /** The camera turns about the middle of `guids` from now on, not moved itself (the host's own isolation). */
    orbitAbout(guids) {
      return orbitAbout(guids);
    },
    /** Lights `triangles` (as trianglesOfGuids gives them) in `colour` on the model's surface; null takes them away. */
    showMeasured(triangles, colour) {
      showMeasured(triangles, colour);
    },
    /** Takes the section box away. */
    clearSectionBox() {
      section.boxOff();
    },
    get sectionBoxOn() {
      return section.boxOn;
    },
    /** The section box on now: `{ min, max, rotation, centre, halfSize }` (min and max in its own frame), or null. */
    get sectionBoxExtent() {
      return section.box;
    },
    /**
     * The section box's drag arrows: `visible` false hides them (the box still cuts and is outlined), `pixels` is
     * their length on screen in CSS pixels. Either may be left out; a box that is on follows at once.
     */
    setBoxArrows(arrows) {
      section.setBoxArrows(arrows);
    },
    /** The section box's arrows now: `{ visible, pixels }`. */
    get boxArrows() {
      return section.boxArrows;
    },
    /**
     * Draws only the elements `guids` (the tool's Isolera, from code), on top of showOnlyGuids, the
     * filter and the IfcSpace setting; null draws the rest again. A close() forgets it.
     */
    isolate(guids, { ghost = null } = {}) {
      return section.isolate(guids, ghost);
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
            const ids = await model.drawnIdsOf(guids);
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
        entry.grids?.setTheme(root.dataset.theme);
      }
      drawingSet.setTheme(root.dataset.theme);
      section.retint();
    },
    /**
     * Draws the models' grid lines (IfcGrid), or not, whether or not the rail has
     * its # (`grids` option). The host's call: not remembered as a person's choice.
     */
    setShowGrids(on) {
      setGrids(on);
    },
    /** Whether an open model has a grid to draw. */
    hasGrids() {
      return [...models.values()].some((entry) => entry.grids);
    },
    /**
     * Per open model with grids: `{ id, grids, axes, refused, fallback, complete, note }`, the axes not drawn
     * and why (also said in the console and by the "grids" event).
     */
    gridReport() {
      return [...models.values()].filter((entry) => entry.gridData).map((entry) => gridSummary(entry.id, entry.gridData));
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
    /**
     * Calls `listener` just before each frame is drawn (frames are drawn on demand: a
     * camera move, a change). For a host's own overlays (markers, labels) that follow
     * the camera. The function returned stops it.
     */
    onRender(listener) {
      return engine.onBeforeFrame(() => {
        try {
          listener();
        } catch (error) {
          console.error("onRender", error);
        }
      });
    },
    /** Asks for a frame: after a host changed something it draws in the scene. */
    requestRender() {
      engine.requestRender();
    },
    /** Calls `listener` on every camera move, as it happens (a drag, the wheel, a glide). Returns a function that stops it. */
    onCameraMove(listener) {
      return engine.onCameraMove(listener);
    },
    /** Calls `listener` when the camera comes to rest after a move. Returns a function that stops it. */
    onCameraRest(listener) {
      return engine.onCameraRest(listener);
    },
    /**
     * @thatopen/fragments' own FragmentsModel of the open `id`, for queries this API does
     * not make (getItemsData and the like), or null. Advanced: it is the library's
     * fragments version (3.6.x), and changing what it draws bypasses the viewer.
     */
    getFragmentsModel(id) {
      for (const entry of models.values()) {
        if (entry.id === id) {
          return entry.model.raw ?? null;
        }
      }
      return null;
    },
    /**
     * The elements `guids` as the properties pane shows them (attributes, property sets,
     * the file), by GlobalId, from the first shown model holding each. Selects nothing.
     */
    async itemsOfGuids(guids) {
      const out = new Map();
      const left = new Set(guids);
      for (const entry of models.values()) {
        if (!entry.model.shown || left.size === 0) {
          continue;
        }
        const wanted = [...left];
        const ids = await entry.model.localIdsOf(wanted);
        const found = ids.map((id, i) => [id, wanted[i]]).filter(([id]) => id !== null && id !== undefined);
        if (found.length === 0) {
          continue;
        }
        const items = await entry.model.items(found.map(([id]) => id));
        items.forEach((item, i) => {
          if (item) {
            item.file = entry.name;
            out.set(found[i][1], item);
            left.delete(found[i][1]);
          }
        });
      }
      return out;
    },
    /**
     * What is under the CLIENT pixel (x, y): `{ point, normal, guid, model }` (scene
     * coordinates; `model` the open's id; `guid` "" on a scan's point), or null. Selects nothing.
     */
    async pickAt(clientX, clientY) {
      const hit = await surfaceUnder({ clientX, clientY });
      if (!hit) {
        return null;
      }
      let guid = "";
      let model = null;
      if (hit.model && models.has(hit.model.modelId)) {
        model = models.get(hit.model.modelId).id;
        const [item] = await hit.model.items([hit.localId]);
        guid = item?.guid ?? "";
      }
      return { point: hit.point.toArray(), normal: hit.normal ? hit.normal.toArray() : null, guid, model, localId: hit.localId ?? null };
    },
    /** A face cut through `point` (`[x, y, z]`, scene) square to `normal`, its arrow there; `add` keeps the cuts already on. */
    cutThrough({ point, normal }, { add = false } = {}) {
      section.cutThrough({ point: new THREE.Vector3(...point), normal: normal ? new THREE.Vector3(...normal) : null }, add);
    },
    /**
     * The section box at an extent (`{ min, max }`), as given: a storey's band, say. `frame` also moves the view onto
     * it. `rotation` (radians about scene Y, default 0) turns the box, min and max being then in its own frame: a scene
     * point p is at (p.x cos r - p.z sin r, p.y, p.x sin r + p.z cos r) in it.
     */
    sectionBoxAround(extent, { frame = false, rotation = 0 } = {}) {
      return section.boxTo({ min: [...extent.min], max: [...extent.max] }, frame, rotation);
    },
    /** Measuring on or off: while on, two clicks on the model give a length (a "measure" event). */
    setMeasureMode(on) {
      measure.set(on);
    },
    /** Whether measuring is on. */
    get measureMode() {
      return measure.on;
    },
    /** Takes away every length measured, and a half-made one. */
    clearMeasurements() {
      measure.clear();
    },
    /**
     * A cut exactly where given (a BCF viewpoint's clipping planes): what lies on the side
     * `normal` points to from `point` (scene) is cut away. `add` (default true) keeps the cuts
     * already on. Returns its id, or null with nothing open.
     */
    addCut({ normal, point }, { add = true } = {}) {
      return section.addCut(normal, point, add);
    },
    /** Hides the elements `guids` (as the menu's Dölj), on top of everything else drawn, until clearHidden(). */
    hideGuids(guids) {
      return hide([...guids]);
    },
    /** Takes one cut off, by id (getCuts, addCut). */
    removeCut(id) {
      return section.removeCut(id);
    },
    /** The cuts on, as addCut takes them: `[{ id, normal, point }]`, the active one first (not the section box). */
    getCuts() {
      return section.cuts();
    },
    /** The view as a PNG data URL, drawn now (a BCF snapshot); `tools` (default false) keeps the cut's arrows and measurements in it. */
    capture({ tools = false } = {}) {
      return engine.capture({ tools });
    },
    /** Takes every cut off (Plan, face cuts and the ones kept); the section box is clearSectionBox's. */
    clearSections() {
      section.off();
    },
    /** How many cuts are on: the active one and the ones kept by "+" (not the box). */
    get sectionCount() {
      return section.count;
    },
    get camera() {
      return engine.camera;
    },
    /** three's WebGLRenderer. Advanced: the viewer sets its clipping planes and draws on demand (requestRender). */
    get renderer() {
      return engine.renderer;
    },
    /** camera-controls. Advanced: the viewer changes its buttons and limits by navigation mode. */
    get controls() {
      return engine.controls;
    },
    get canvas() {
      return engine.canvas;
    },

    /**
     * Call after moving the container into another window of the same origin, or back (a pop-out): the viewer's
     * drags, keys and menu are heard on that window from then on. The models, the camera and the WebGL context stay.
     */
    moved() {
      rehome();
      engine.requestRender();
    },

    /** Stops everything, frees the WebGL context and the workers, and takes the viewer out of the container. */
    async destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      generation++;
      stopConversion?.();
      stopTextures?.();
      lifetime.abort();
      menu.destroy();
      await clearModels().catch(() => {});
      engine.destroy();
      listeners.clear();
      root.remove();
    },

    /** Unstable internals for tests; not part of the API. */
    debug,
  };
}
