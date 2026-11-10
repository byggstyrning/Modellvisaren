/**
 * A sheet PDF on screen, with the elements it draws laid over it.
 *
 * The sheet is drawn by pdf.js, as TWO rasters, the way Taggverktyget's sheet
 * viewer does it (its viewer/src/pdfview.ts has the measurements): a Revit
 * sheet's content is large and pdf.js replays all of it on every render, so a
 * render per wheel notch is a slideshow. Instead
 *
 *   base    the whole page, rendered once at a capped resolution, and after
 *           that only moved and scaled by a CSS transform;
 *   detail  when the view has been still for a moment and the base is too
 *           coarse for the zoom, the visible part at screen resolution, put in
 *           when (and only when) it is complete.
 *
 * Over the rasters lies one SVG whose single group carries the view matrix, so
 * a pan or zoom step changes one attribute. It holds the outline of each item
 * the host names: what the PDF itself draws under the item's Revit ElementId
 * (pdf-elements.js), so it lies exactly on the linework, with nothing fitted.
 *
 * The host's WebView2 must run with 2D-canvas acceleration off
 * (--disable-accelerated-2d-canvas): on the GPU a detail render reached the GPU
 * process in batches that froze the page (claude-kit,
 * patterns/webview2-canvas-gpu-stalls.md).
 */

import * as pdfjs from "pdfjs-dist";
import { pathOf, readElements } from "./pdf-elements.js";

const SVG = "http://www.w3.org/2000/svg";

/** The base raster is capped at this many pixels, and this long a side. */
const BASE_PIXELS = 16e6;
const BASE_MAX_SIDE = 8192;
/** How long the view must be still before a detail render starts, ms. */
const SETTLE_MS = 160;
/** A press that moves less than this is a click, CSS px. */
const CLICK_SLOP = 4;
const MAX_ZOOM = 64;
/** How much of the view what is framed may take, each way. */
const FRAME_SHARE = 0.3;

let workerSet = "";

/**
 * Puts a sheet view in `container`, which it fills.
 *
 * options:
 *   assets   URL of the folder holding pdf.js's own files (pdf.worker.min.mjs,
 *            cmaps/, standard_fonts/, wasm/, iccs/), on the page's origin.
 *   onPick   called with an item's key when it is clicked, null for a click beside them.
 *   onError  called with what went wrong while drawing.
 */
export function createSheetView(container, { assets = "./pdfjs/", onPick = () => {}, onError = (e) => console.error(e) } = {}) {
  const root = document.createElement("div");
  root.className = "sv-root";
  const stage = document.createElement("div");
  stage.className = "sv-stage";
  const overlay = document.createElementNS(SVG, "svg");
  overlay.setAttribute("class", "sv-overlay");
  const group = document.createElementNS(SVG, "g");
  overlay.append(group);
  root.append(stage, overlay);
  container.append(root);

  /** Raised on every open and close: what an older open still has under way is dropped. */
  let generation = 0;
  let doc = null;
  let page = null;
  /** user space -> page px at scale 1 (pdf.js's viewport transform), and the page's size in those px. */
  let base = [1, 0, 0, 1, 0, 0];
  let size = { width: 1, height: 1 };
  /** page px -> CSS px of the container. */
  let view = { zoom: 1, tx: 0, ty: 0 };
  let fitted = false;
  /** What to bring into view once the view has a size: asked for while its pane was closed. */
  let wanted = null;
  let baseCanvas = null;
  let baseScale = 1;
  let detailCanvas = null;
  let detailTask = null;
  let settle = 0;
  let held = false;

  /** What the page draws, by ElementId (pdf-elements.js), once its operator list is read. */
  let drawn = { elements: new Map(), views: new Map(), marked: 0 };
  /** The host's items and their paths: key -> { path, box }. */
  let items = [];
  const paths = new Map();
  let lit = new Set();
  let checked = new Set();

  const screen = () => ({ width: root.clientWidth, height: root.clientHeight });

  // -------------------------------------------------------------------- view

  function place() {
    stage.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.zoom})`;
    const z = view.zoom;
    group.setAttribute("transform",
      `matrix(${z * base[0]} ${z * base[1]} ${z * base[2]} ${z * base[3]} ${z * base[4] + view.tx} ${z * base[5] + view.ty})`);
    clearTimeout(settle);
    detailTask?.cancel();
    detailTask = null;
    settle = setTimeout(renderDetail, SETTLE_MS);
  }

  function fitZoom() {
    const { width, height } = screen();
    return Math.min(width / size.width, height / size.height) * 0.96;
  }

  /** The whole sheet in view. */
  function fit() {
    // Also asked for while the view has no size (its pane is closed): it is fitted when it gets one.
    fitted = true;
    wanted = null;
    const { width, height } = screen();
    if (width === 0 || height === 0) {
      return;
    }
    const zoom = fitZoom();
    view = { zoom, tx: (width - size.width * zoom) / 2, ty: (height - size.height * zoom) / 2 };
    place();
  }

  function zoomAt(x, y, factor) {
    const zoom = Math.min(MAX_ZOOM, Math.max(fitZoom() * 0.5, view.zoom * factor));
    const k = zoom / view.zoom;
    view = { zoom, tx: x - (x - view.tx) * k, ty: y - (y - view.ty) * k };
    place();
  }

  /** A box in user space as a box in page px. */
  function toPage([x0, y0, x1, y1]) {
    const corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]
      .map(([x, y]) => [base[0] * x + base[2] * y + base[4], base[1] * x + base[3] * y + base[5]]);
    return [
      Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1])),
      Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1])),
    ];
  }

  /**
   * Brings the items `keys` this sheet draws into view together, with the
   * drawing around them: they take at most `FRAME_SHARE` of the view, so a
   * door is seen in its wall and its room, not alone (in the app's first test
   * build a framed door filled the pane). False when the sheet draws none.
   */
  function frame(keys) {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const key of keys) {
      const found = paths.get(key);
      if (!found) {
        continue;
      }
      const [x0, y0, x1, y1] = toPage(found.box);
      box[0] = Math.min(box[0], x0);
      box[1] = Math.min(box[1], y0);
      box[2] = Math.max(box[2], x1);
      box[3] = Math.max(box[3], y1);
    }
    if (!(box[0] <= box[2])) {
      return false;
    }
    const { width, height } = screen();
    if (width === 0 || height === 0) {
      // No size (the sheet's pane is closed): a zoom worked out from nothing is nothing. When it opens.
      wanted = [...keys];
      return true;
    }
    wanted = null;
    const w = Math.max(box[2] - box[0], 40);
    const h = Math.max(box[3] - box[1], 40);
    const zoom = Math.min(MAX_ZOOM, Math.max(fitZoom(), Math.min((width * FRAME_SHARE) / w, (height * FRAME_SHARE) / h)));
    view = {
      zoom,
      tx: width / 2 - ((box[0] + box[2]) / 2) * zoom,
      ty: height / 2 - ((box[1] + box[3]) / 2) * zoom,
    };
    fitted = false;
    place();
    return true;
  }

  // ------------------------------------------------------------------ rasters

  function pdfOptions() {
    const folder = new URL(assets, document.baseURI).href;
    if (workerSet !== folder) {
      pdfjs.GlobalWorkerOptions.workerSrc = `${folder}pdf.worker.min.mjs`;
      workerSet = folder;
    }
    return {
      // Everything pdf.js might fetch is in the package: the app has no network.
      cMapUrl: `${folder}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${folder}standard_fonts/`,
      wasmUrl: `${folder}wasm/`,
      iccUrl: `${folder}iccs/`,
      // The host serves whole files and need not answer Range requests.
      disableRange: true,
      disableStream: true,
      // The page's CSP has no 'unsafe-eval'.
      isEvalSupported: false,
    };
  }

  async function renderBase(mine) {
    const scale = Math.min(
      Math.sqrt(BASE_PIXELS / (size.width * size.height)),
      BASE_MAX_SIDE / Math.max(size.width, size.height),
      4,
    );
    const canvas = document.createElement("canvas");
    canvas.className = "sv-base";
    canvas.width = Math.floor(size.width * scale);
    canvas.height = Math.floor(size.height * scale);
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
    await page.render({ canvas, viewport: page.getViewport({ scale }) }).promise;
    if (mine !== generation) {
      return;
    }
    baseCanvas = canvas;
    baseScale = scale;
    stage.prepend(canvas);
    root.classList.remove("sv-loading");
  }

  /** The visible part of the page at screen resolution, when the base is too coarse for the zoom. */
  async function renderDetail() {
    if (!page || !baseCanvas || held) {
      return;
    }
    const ratio = window.devicePixelRatio || 1;
    if (view.zoom * ratio <= baseScale * 1.05) {
      detailCanvas?.remove();
      detailCanvas = null;
      return;
    }
    const mine = generation;
    const at = { ...view };
    const { width, height } = screen();
    if (width === 0 || height === 0) {
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.className = "sv-detail";
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.left = `${-at.tx / at.zoom}px`;
    canvas.style.top = `${-at.ty / at.zoom}px`;
    canvas.style.width = `${width / at.zoom}px`;
    canvas.style.height = `${height / at.zoom}px`;
    const task = page.render({
      canvas,
      viewport: page.getViewport({ scale: at.zoom * ratio }),
      transform: [1, 0, 0, 1, at.tx * ratio, at.ty * ratio],
    });
    detailTask = task;
    try {
      await task.promise;
    } catch (error) {
      if (!(error instanceof pdfjs.RenderingCancelledException) && mine === generation) {
        onError(error);
      }
      return;
    } finally {
      if (detailTask === task) {
        detailTask = null;
      }
    }
    if (mine !== generation || at.zoom !== view.zoom || at.tx !== view.tx || at.ty !== view.ty) {
      return;
    }
    detailCanvas?.remove();
    detailCanvas = canvas;
    stage.append(canvas);
  }

  // -------------------------------------------------------------------- items

  function draw() {
    group.replaceChildren();
    paths.clear();
    const found = [];
    for (const item of items) {
      // What the sheet draws under the element's id; else the outline the host laid on the sheet for it.
      const entry = item.elementId ? drawn.elements.get(item.elementId) : null;
      const box = entry?.box ?? item.outline?.box;
      if (box) {
        found.push({ item, entry, box, area: (box[2] - box[0]) * (box[3] - box[1]) });
      }
    }
    // The largest first, so a small element inside a large one is on top and takes the click.
    found.sort((a, b) => b.area - a.area);
    const add = (d, cls, key) => {
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", d);
      path.setAttribute("class", cls);
      path.dataset.key = key;
      group.append(path);
      return path;
    };
    for (const { item, entry, box } of found) {
      if (entry) {
        const { d, filled } = pathOf(entry);
        paths.set(item.key, { parts: [add(d, filled ? "sv-item" : "sv-item sv-lines", item.key)], box });
      } else {
        // Laid from the model: its footprint filled, its outline dashed, to tell it from what the sheet draws.
        paths.set(item.key, {
          parts: [add(item.outline.fill, "sv-item sv-placed", item.key), add(item.outline.edge, "sv-item sv-placed-edge", item.key)],
          box,
        });
      }
    }
    paint();
  }

  function paint() {
    for (const [key, { parts }] of paths) {
      for (const path of parts) {
        path.classList.toggle("sv-lit", lit.has(key));
        path.classList.toggle("sv-checked", checked.has(key));
      }
    }
    // The lit ones last: drawn over their neighbours.
    for (const key of lit) {
      const found = paths.get(key);
      if (found) {
        group.append(...found.parts);
      }
    }
  }

  // ------------------------------------------------------------------- input

  let press = null;
  root.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 && event.button !== 1) {
      return;
    }
    event.preventDefault();
    press = { x: event.clientX, y: event.clientY, tx: view.tx, ty: view.ty, moved: false, target: event.target };
    root.setPointerCapture(event.pointerId);
    held = true;
  });
  root.addEventListener("pointermove", (event) => {
    if (!press) {
      return;
    }
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (!press.moved && Math.hypot(dx, dy) < CLICK_SLOP) {
      return;
    }
    press.moved = true;
    root.classList.add("sv-panning");
    fitted = false;
    view = { zoom: view.zoom, tx: press.tx + dx, ty: press.ty + dy };
    place();
  });
  const release = (event) => {
    if (!press) {
      return;
    }
    const was = press;
    press = null;
    held = false;
    root.classList.remove("sv-panning");
    try {
      root.releasePointerCapture(event.pointerId);
    } catch {
      // Already released.
    }
    if (was.moved) {
      place();
    } else if (event.type === "pointerup" && event.button === 0) {
      const hit = was.target instanceof Element ? was.target.closest("[data-key]") : null;
      onPick(hit ? hit.dataset.key : null);
    }
  };
  root.addEventListener("pointerup", release);
  root.addEventListener("pointercancel", release);
  root.addEventListener("wheel", (event) => {
    event.preventDefault();
    const bounds = root.getBoundingClientRect();
    fitted = false;
    zoomAt(event.clientX - bounds.left, event.clientY - bounds.top, Math.exp(-event.deltaY * 0.0015));
  }, { passive: false });
  root.addEventListener("dblclick", (event) => {
    if (!(event.target instanceof Element && event.target.closest("[data-key]"))) {
      fit();
    }
  });

  let lastSize = { width: 0, height: 0 };
  const resized = new ResizeObserver(() => {
    const now = screen();
    if (now.width === 0 || now.height === 0) {
      return;
    }
    if (wanted) {
      if (!frame(wanted)) {
        fit();
      }
    } else if (fitted || lastSize.width === 0) {
      fit();
    } else {
      // Keep what is in the middle in the middle.
      view = { zoom: view.zoom, tx: view.tx + (now.width - lastSize.width) / 2, ty: view.ty + (now.height - lastSize.height) / 2 };
      place();
    }
    lastSize = now;
  });
  resized.observe(root);

  function close() {
    generation++;
    wanted = null;
    clearTimeout(settle);
    detailTask?.cancel();
    detailTask = null;
    baseCanvas?.remove();
    detailCanvas?.remove();
    baseCanvas = null;
    detailCanvas = null;
    drawn = { elements: new Map(), views: new Map(), marked: 0 };
    draw();
    const old = doc;
    doc = null;
    page = null;
    if (old) {
      old.loadingTask.destroy().catch(() => {});
    }
  }

  return {
    /**
     * Opens a sheet: `{ url }` or `{ data }` (bytes), its first page. Resolves,
     * once the sheet is on screen and read, to
     * `{ elements, marked, views }`: how many ElementIds the page draws
     * something under, how many it marks at all, and its viewports. Null when
     * another open or a close came first.
     */
    async open(source) {
      close();
      const mine = generation;
      root.classList.add("sv-loading");
      const params = source.url
        ? { ...pdfOptions(), url: new URL(source.url, document.baseURI).href }
        : { ...pdfOptions(), data: source.data instanceof Uint8Array ? source.data : new Uint8Array(source.data) };
      const opened = await pdfjs.getDocument(params).promise;
      if (mine !== generation) {
        opened.loadingTask.destroy().catch(() => {});
        return null;
      }
      doc = opened;
      page = await doc.getPage(1);
      if (mine !== generation) {
        return null;
      }
      const viewport = page.getViewport({ scale: 1 });
      base = [...viewport.transform];
      size = { width: viewport.width, height: viewport.height };
      overlay.setAttribute("width", "100%");
      overlay.setAttribute("height", "100%");
      fit();
      await renderBase(mine);
      if (mine !== generation) {
        return null;
      }
      const list = await page.getOperatorList();
      if (mine !== generation) {
        return null;
      }
      drawn = readElements(list, pdfjs.OPS, [...page.view]);
      draw();
      return { elements: drawn.elements.size, marked: drawn.marked, views: [...drawn.views.values()] };
    },
    close,
    /** Whether the open sheet draws something under this ElementId. */
    draws: (elementId) => drawn.elements.has(elementId),
    /** What the open sheet draws, by ElementId, and its views (pdf-elements.js `readElements`). */
    get drawn() {
      return drawn;
    },
    /**
     * The host's items: `[{ key, elementId, outline? }]`. Those the sheet draws
     * are outlined by what it draws. One it does not draw is drawn from
     * `outline` (`{ fill, edge, box }`, path data in the sheet's space: the
     * model's footprint laid on the sheet, fit.js), dashed; without one it is
     * not on the sheet.
     */
    setItems(next) {
      items = next;
      draw();
    },
    /** Which items are lit (the selection) and which are checked, by key. */
    setStates(state) {
      lit = new Set(state.lit ?? []);
      checked = new Set(state.checked ?? []);
      paint();
    },
    frame,
    fit,
    /** For the bench and the canary checks. */
    get debug() {
      return { view: { ...view }, size: { ...size }, drawn, paths: paths.size, base: baseCanvas ? [baseCanvas.width, baseCanvas.height] : null, detail: Boolean(detailCanvas) };
    },
    destroy() {
      close();
      resized.disconnect();
      root.remove();
    },
  };
}
