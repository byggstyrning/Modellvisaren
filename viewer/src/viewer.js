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
 *   failed     {id?, message}           an open that failed; no id = the viewer's own error
 *   select     {item}                   the picked item's properties, or item null
 *   cached     {key, bytes}             a conversion handed to the cache
 *   cache-bad  {key}                    a cached model that would not load (the IFC was read instead)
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
import { AXES, boxPlanes, extentAround, fromFace, offsetAlongAxis, plane as cutAt, range as cutRange } from "./section.js";
import { createBoxHandles, createBoxOutline, createGizmo } from "./gizmo.js";
import { createUncut, mergeParts } from "./uncut.js";
import { readSlices } from "./slices.js";
import { toReader } from "./sources.js";
import { classKey } from "./filter.js";
import { cssColour } from "./engine/colour.js";
import { SCHEMA_NAMES, createFilterPanel } from "./filter-panel.js";
import { packCache, unpackCache } from "./annotations.js";
import { drawAnnotations } from "./annotation-view.js";
import { MARKUP } from "./markup.js";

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

  const engine = createEngine(stage, { assets });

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
  /** For unique fragments modelIds, and ids for opens the host gave none. */
  let serial = 0;
  /** Throws away the conversion worker that is running, if one is. */
  let stopConversion = null;
  let destroyed = false;

  /** The box around every model shown (around them all when none is; empty with none open). */
  function boxOfAll() {
    const all = [...models.values()];
    const shown = all.filter(({ model }) => model.shown);
    const box = new THREE.Box3();
    for (const { model } of shown.length > 0 ? shown : all) {
      box.union(model.box);
    }
    return box;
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
    const cached = key && cache ? await cache.get(key).catch((error) => {
      console.warn("cache", error);
      return null;
    }) : null;
    if (cached) {
      try {
        ({ loaded, annotations } = await loadCached(cached, slice, modelId, progress));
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
        ({ loaded, annotations, bytes: downloaded } = await loadCached(source.fragments, slice, modelId, progress));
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
    await inTurn(async () => {
      await applyVisibility(model);
      await applyColours(entry);
    });
    debug.stage = "updating";
    await engine.update();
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
    const task = hostWork.then(work);
    hostWork = task.catch(() => {});
    return task;
  };

  /** The host's colours on a model, by GlobalId; a selected item stays drawn as selected. */
  async function applyColours(entry) {
    const { model } = entry;
    const groups = [];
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
        const hidden = filter.hiddenIn(entry, (k) => k === SPACES && (!showSpaces || entry.noSpaces));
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
        // Isolera, on top of it all: of what would be drawn, only these.
        const alone = section?.isolated;
        if (alone) {
          const kept = new Set(await model.drawnIdsOf(alone));
          for (const id of await model.drawnIds()) {
            if (!kept.has(id)) {
              hidden.add(id);
            }
          }
        }
        await model.setHidden(hidden);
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
   * The plane is a renderer clipping plane, so it cuts everything drawn, and
   * the engine hands it to each model's worker so picking agrees with what is
   * on screen.
   *
   * The cut is also DRAWN (src/gizmo.js): a translucent plane where it is, and a
   * double arrow through it that is grabbed and dragged along the cut's
   * direction. A press on the arrow is the drag's alone - not an orbit, not a
   * pick - and the slider follows it.
   */
  const section = (() => {
    const tool = $("section");
    const slider = $("section-slider");
    const flip = $("section-flip");
    const buttons = [...tool.querySelectorAll("button[data-axis]")];
    const cut = new THREE.Plane();
    /** The active cut's name ("plan", "face") or null. */
    let mode = null;
    let direction = null;
    let flipped = false;
    /** True between pressing "face" and clicking a face in the model. */
    let armed = false;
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
     * pressed again. What is isolated is what was there when it was pressed: a click on something else
     * inside it does not change it.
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
    function isolate(guids) {
      isolated = guids && guids.length > 0 ? [...guids] : null;
      refreshBox();
      emit("isolate", { guids: isolated });
      // Isolated (the tool's Isolera, or the host's isolate()): the camera turns about what is left.
      if (isolated) {
        void orbitAbout(isolated).catch(report);
      }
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
        "Klicka sedan på en yta i modellen: snittet läggs i ytan och skär bort det som är framför den",
        "Then click a face in the model: the cut is laid on that face and removes what is in front of it")],
    };
    for (const button of buttons) {
      const [label, hint] = LABELS[button.dataset.axis];
      button.querySelector("span").textContent = label;
      button.title = hint;
    }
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
      stage.classList.toggle("picking-face", on);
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

    /** The box around `guids`: the cut's six planes, the outline, and the view moved onto it. */
    async function boxAround(guids) {
      const around = new THREE.Box3();
      for (const { model } of models.values()) {
        const ids = await model.drawnIdsOf(guids);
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

    window.addEventListener("pointerdown", (event) => {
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
      if (event.button !== 0 || !direction || !stage.contains(event.target)
          || !gizmo.onArrow(ndcOf(event), engine.camera)) {
        return;
      }
      event.stopImmediatePropagation();
      event.preventDefault();
      dragging = { y: event.clientY, from: offset };
      engine.setCameraEnabled(false);
      hot(true);
      stage.classList.add("dragging-cut");
    }, { capture: true, signal });

    window.addEventListener("pointermove", (event) => {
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
      off,
      get mode() { return mode; },
      get armed() { return armed; },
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
      /** What the box goes around from now on; a box that is on moves there. */
      setBoxTarget(guids) {
        boxTarget = guids ? [...guids] : null;
        refreshBox();
        return boxOn && target().length > 0 ? boxAround(target()) : Promise.resolve(false);
      },
      /** The element selected now, by GlobalId, or null. */
      selected(guid) {
        selectedGuid = guid;
        refreshBox();
      },
      boxAround,
      setReference,
      /** The host's showOnlyGuids changed: Referens is there to press or not. */
      refresh: refreshBox,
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
    if (models.size === 0) {
      return;
    }
    const eye = engine.camera.position;
    const { hit, model } = await hitAt(event.clientX, event.clientY);
    debug.lastHit = hit && { point: hit.point?.toArray(), normal: hit.normal?.toArray() };
    if (section.takeClick(hit)) {
      return;
    }
    // Mät yta: the click is the measurer's, not a selection.
    if (measureHook) {
      let guid = null;
      if (hit && model) {
        guid = (await model.attributesOf([hit.localId], []))[0]?.guid || null;
      }
      measureHook({ guid, point: hit?.point?.toArray() ?? null, normal: hit?.normal?.toArray() ?? null, shift: Boolean(event.shiftKey) });
      return;
    }
    // The annotations are the viewer's own drawing: asked with three's
    // raycaster, and nearer than the model's hit they win.
    const ray = new THREE.Raycaster();
    const rect = engine.canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1), engine.camera);
    ray.clippingPlanes = engine.clippingPlanes();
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
  let pressed = null;
  const onStage = (event) => stage.contains(event.target);
  // The canvas takes keyboard focus on a press, so Esc and F reach the viewer after a click.
  engine.canvas.tabIndex = -1;
  window.addEventListener("pointerdown", (event) => {
    if (onStage(event)) {
      engine.canvas.focus({ preventScroll: true });
    }
    pressed = event.button === 0 && onStage(event) ? { x: event.clientX, y: event.clientY } : null;
    // Orbit about what is pressed on (user, 2026-11-17), not the middle of every model: a press on the model
    // makes its point the one the camera turns about; a press on nothing leaves the point where it was.
    if (event.button === 0 && event.target === engine.canvas && models.size > 0) {
      hitAt(event.clientX, event.clientY)
        .then(({ hit }) => {
          if (hit?.point) {
            engine.setOrbitPoint(hit.point);
            placeOrbitMark();
          }
        })
        .catch(report);
    }
  }, { capture: true, signal });

  /**
   * Where the camera turns about, shown while it is turned: a small dot, the
   * same size on screen however far away it is, over everything.
   */
  const orbitMark = new THREE.Mesh(
    new THREE.SphereGeometry(1, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xe8735a, depthTest: false, transparent: true, opacity: 0.9 }),
  );
  orbitMark.renderOrder = 20;
  orbitMark.visible = false;
  engine.scene.add(orbitMark);
  function placeOrbitMark() {
    const point = engine.orbitPoint();
    orbitMark.position.copy(point);
    orbitMark.scale.setScalar(Math.max(0.01, engine.camera.position.distanceTo(point) * 0.006));
    engine.requestRender();
  }
  engine.onControl(() => {
    orbitMark.visible = true;
    placeOrbitMark();
  }, () => {
    orbitMark.visible = false;
    engine.requestRender();
  });
  engine.onCameraMove(() => {
    if (orbitMark.visible) {
      placeOrbitMark();
    }
  });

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
  window.addEventListener("pointerup", (event) => {
    if (pressed && event.button === 0 && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 5) {
      pick(event).catch(report);
    }
    pressed = null;
  }, { capture: true, signal });

  /**
   * The keys, while the focus is in the viewer (a click on the model puts it
   * there): Esc first cancels a "pick face" that is waiting for its click, then
   * closes the filter panel, then clears the SELECTION - a cut that is on
   * stays, as does the filter; F frames every model. Keys pressed elsewhere on
   * the host's page are the host's: it calls clearSelection() or fit().
   */
  root.addEventListener("keydown", (event) => {
    // Typing in the filter panel's lists is not a shortcut.
    if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) {
      if (event.key === "Escape") {
        event.target.blur();
      }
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

    /** Frames every model. */
    fit,

    /** The models in the view: `[{ id, name, shown }]`, in the order they were opened. */
    getModels() {
      return [...models.values()].map(({ id, name, model }) => ({ id, name, shown: model.shown }));
    },

    /** Shows the model of open `id`, or hides it. A hidden model is not picked. */
    setModelVisible(id, on) {
      const entry = byId(id);
      entry.model.setShown(Boolean(on));
      if (entry.annotations) {
        entry.annotations.group.visible = Boolean(on) && filter.shows(ANNOTATIONS);
      }
      if (!on && picked?.model === entry.model) {
        select(null).catch(report);
      }
      engine.requestRender();
    },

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
     * is off.
     */
    setBoxTarget(guids) {
      return section.setBoxTarget(guids);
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
