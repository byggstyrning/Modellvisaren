/**
 * The DWG tab's page (app: Views/DwgPage): a DWG or DXF seen flat, from above,
 * as in a CAD program. Pan with any button, zoom with the wheel at the cursor,
 * F or a double-click for the whole drawing; the layers are switched in a list
 * at the right; a click on a line or a text shows what it is in the app's pane.
 *
 * The drawing is what the app's reader makes of it (app/Services/Drawings/
 * DrawingReader.cs), drawn by the annotations' renderer (annotation-view.js) in
 * an orthographic view of its own: no models, no fragments, no web-ifc. Several
 * drawings are drawn together in their own coordinates, so the plans of one
 * project lie on each other.
 *
 * host -> page   {type:"open", kind:"drawing", id, url, name}   {type:"close"}   {type:"clear"}   {type:"fit"}
 *                {type:"settings", theme}
 * page -> host   {type:"ready", format, protocol}   {type:"progress", id, share}   {type:"opened", id, name, from}
 *                {type:"failed", id?, message}   {type:"select", item}   (item null = nothing)
 */

import * as THREE from "three";
import { drawAnnotations } from "./annotation-view.js";
import { PROTOCOL } from "./protocol.js";
import { listen, post, reportErrors, sent, webview } from "./host.js";

const query = new URLSearchParams(location.search);
const english = query.get("lang") === "en";
const t = (sv, en) => (english ? en : sv);
const THEME_KEY = "mv.drawing.theme";
let theme = query.get("theme") === "light" ? "light" : "dark";
try {
  // The choice made with the moon is kept; the app's own setting still arrives as a message.
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "light" || saved === "dark") {
    theme = saved;
  }
} catch {
  // storage blocked: the URL's theme stands
}
document.documentElement.lang = english ? "en" : "sv";

const host = document.getElementById("app");
host.innerHTML = `
  <div class="dw-stage"></div>
  <button class="dw-theme" type="button" aria-pressed="false">
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
  </button>
  <div class="dw-layers" hidden>
    <div class="dw-layers-head">
      <span class="dw-layers-title"></span>
      <button class="dw-all" type="button"></button>
      <button class="dw-none" type="button"></button>
    </div>
    <input class="dw-search" type="search" />
    <div class="dw-layer-list"></div>
  </div>`;
const stage = host.querySelector(".dw-stage");
const layersPanel = host.querySelector(".dw-layers");
const layerList = host.querySelector(".dw-layer-list");
const search = host.querySelector(".dw-search");
host.querySelector(".dw-layers-title").textContent = t("Lager", "Layers");
host.querySelector(".dw-all").textContent = t("Alla", "All");
host.querySelector(".dw-none").textContent = t("Inga", "None");
search.placeholder = t("Sök lager", "Search layers");
const themeButton = host.querySelector(".dw-theme");
themeButton.title = t("Vit eller mörk bakgrund", "White or dark background");
themeButton.setAttribute("aria-label", themeButton.title);
themeButton.addEventListener("click", () => {
  theme = theme === "light" ? "dark" : "light";
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // not kept
  }
  applyTheme();
});

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
stage.append(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e6, 1e6);
camera.position.set(0, 0, 1000);
camera.up.set(0, 1, 0);
camera.lookAt(0, 0, 0);

function applyTheme() {
  document.documentElement.dataset.theme = theme;
  themeButton.setAttribute("aria-pressed", String(theme === "light"));
  renderer.setClearColor(theme === "light" ? 0xffffff : 0x1b1b1b);
  for (const drawing of drawings.values()) {
    drawing.view.setTheme(theme);
  }
  requestRender();
}

/** The open drawings, by id: `{ id, name, data, view }`. */
const drawings = new Map();
/** Where the first drawing's origin is; every drawing is laid relative to it (metres). */
let base = null;
/** The layers switched off. */
const hiddenLayers = new Set();
let selected = null;

// ---------------------------------------------------------------- drawing

let pending = false;
function requestRender() {
  if (pending) {
    return;
  }
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    const height = stage.clientHeight || 1;
    for (const drawing of drawings.values()) {
      drawing.view.update(camera, height);
    }
    renderer.render(scene, camera);
  });
}

/** Half the view's height in metres; the width follows the window. */
let halfHeight = 50;
function resize() {
  const width = stage.clientWidth || 1;
  const height = stage.clientHeight || 1;
  renderer.setSize(width, height, false);
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  const aspect = width / height;
  const cx = (camera.left + camera.right) / 2;
  const cy = (camera.top + camera.bottom) / 2;
  setView(cx, cy, halfHeight, aspect);
}
function setView(cx, cy, half, aspect = (stage.clientWidth || 1) / (stage.clientHeight || 1)) {
  halfHeight = half;
  camera.left = cx - half * aspect;
  camera.right = cx + half * aspect;
  camera.top = cy + half;
  camera.bottom = cy - half;
  camera.updateProjectionMatrix();
  requestRender();
}
new ResizeObserver(resize).observe(stage);

/** The whole of what is shown. */
function fit() {
  const box = new THREE.Box3();
  for (const drawing of drawings.values()) {
    const { min, max } = drawing.data;
    box.expandByPoint(new THREE.Vector3(min[0] - base[0], min[1] - base[1], 0));
    box.expandByPoint(new THREE.Vector3(max[0] - base[0], max[1] - base[1], 0));
  }
  if (box.isEmpty()) {
    return;
  }
  // Fitted beside the layer list, which stands over the right of the view.
  const width = stage.clientWidth || 1;
  const height = stage.clientHeight || 1;
  const covered = layersPanel.hidden ? 0 : Math.min(layersPanel.offsetWidth + 20, width / 2);
  const free = Math.max(1, width - covered);
  const size = box.getSize(new THREE.Vector3());
  const half = Math.max(size.y / 2, ((size.x / 2) * width) / free / (width / height), 0.5) * 1.05;
  const centre = box.getCenter(new THREE.Vector3());
  // Shifted right by half the covered part, so the drawing's middle is the free part's middle.
  const perPixel = (2 * half) / height;
  setView(centre.x + (covered / 2) * perPixel, centre.y, half, width / height);
}

// ---------------------------------------------------------------- pan, zoom

/** The point under the pointer, in the view's frame. */
function at(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  return [camera.left + (camera.right - camera.left) * x, camera.top - (camera.top - camera.bottom) * y];
}

renderer.domElement.addEventListener("wheel", (event) => {
  event.preventDefault();
  const [px, py] = at(event);
  const factor = Math.exp(event.deltaY * 0.0015);
  const half = Math.min(Math.max(halfHeight * factor, 0.01), 1e6);
  const k = half / halfHeight;
  const cx = px + ((camera.left + camera.right) / 2 - px) * k;
  const cy = py + ((camera.top + camera.bottom) / 2 - py) * k;
  setView(cx, cy, half);
}, { passive: false });

let drag = null;
renderer.domElement.addEventListener("pointerdown", (event) => {
  renderer.domElement.setPointerCapture(event.pointerId);
  drag = { x: event.clientX, y: event.clientY, start: [camera.left, camera.right, camera.top, camera.bottom], moved: false, button: event.button };
});
renderer.domElement.addEventListener("pointermove", (event) => {
  if (!drag) {
    return;
  }
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (Math.hypot(dx, dy) > 4) {
    drag.moved = true;
  }
  if (!drag.moved) {
    return;
  }
  const perPixel = (2 * halfHeight) / (stage.clientHeight || 1);
  const [l, r, tp, b] = drag.start;
  camera.left = l - dx * perPixel;
  camera.right = r - dx * perPixel;
  camera.top = tp + dy * perPixel;
  camera.bottom = b + dy * perPixel;
  camera.updateProjectionMatrix();
  requestRender();
});
renderer.domElement.addEventListener("pointerup", (event) => {
  const was = drag;
  drag = null;
  if (was && !was.moved && was.button === 0) {
    pick(event);
  }
});
renderer.domElement.addEventListener("dblclick", fit);
renderer.domElement.tabIndex = -1;
window.addEventListener("keydown", (event) => {
  if (event.target === search) {
    return;
  }
  if (event.key === "f" || event.key === "F") {
    fit();
  } else if (event.key === "Escape") {
    choose(null);
  }
});

// ---------------------------------------------------------------- picking

function pick(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1), camera);
  const perPixel = (2 * halfHeight) / (stage.clientHeight || 1);
  let best = null;
  for (const drawing of drawings.values()) {
    const found = drawing.view.hit(ray, { lineThreshold: 4 * perPixel });
    if (found && (!best || found.distance < best.distance)) {
      best = { ...found, drawing };
    }
  }
  choose(best);
}

function choose(found) {
  selected = found;
  const colour = getComputedStyle(document.documentElement).getPropertyValue("--dw-selection").trim() || "#2f80ff";
  for (const drawing of drawings.values()) {
    drawing.view.mark(found?.drawing === drawing ? found.annotation : null, colour);
  }
  requestRender();
  if (!found) {
    post({ type: "select", item: null });
    return;
  }
  const { annotation, drawing } = found;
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
  post({
    type: "select",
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
          { name: t("Fil", "File"), value: drawing.name },
          { name: t("Enhet", "Units"), value: `${drawing.data.units}${drawing.data.unitless ? t(" (antagen: filen anger ingen)", " (assumed: the file gives none)") : ""}` },
          { name: t("Objekt", "Entities"), value: String(drawing.data.annotations.length) },
        ],
      }],
    },
  });
}

// ---------------------------------------------------------------- layers

function layerCounts() {
  const counts = new Map();
  for (const drawing of drawings.values()) {
    for (const [layer, count] of Object.entries(drawing.data.layers ?? {})) {
      counts.set(layer, (counts.get(layer) ?? 0) + count);
    }
  }
  return [...counts].sort((a, b) => a[0].localeCompare(b[0], "sv"));
}

function applyLayers() {
  for (const drawing of drawings.values()) {
    drawing.view.setHidden(hiddenLayers);
  }
  if (selected && hiddenLayers.has(selected.annotation.layer)) {
    choose(null);
  }
  requestRender();
}

function refreshLayers() {
  const layers = layerCounts();
  layersPanel.hidden = layers.length === 0;
  const filter = search.value.trim().toLowerCase();
  layerList.replaceChildren(...layers.filter(([name]) => !filter || name.toLowerCase().includes(filter)).map(([name, count]) => {
    const label = document.createElement("label");
    label.className = "dw-layer";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = !hiddenLayers.has(name);
    box.addEventListener("change", () => {
      if (box.checked) {
        hiddenLayers.delete(name);
      } else {
        hiddenLayers.add(name);
      }
      applyLayers();
    });
    const text = document.createElement("span");
    text.className = "dw-layer-name";
    text.textContent = name;
    text.title = `${name} · ${count}`;
    const number = document.createElement("span");
    number.className = "dw-layer-count";
    number.textContent = String(count);
    label.append(box, text, number);
    return label;
  }));
}
search.addEventListener("input", refreshLayers);
host.querySelector(".dw-all").addEventListener("click", () => {
  hiddenLayers.clear();
  applyLayers();
  refreshLayers();
});
host.querySelector(".dw-none").addEventListener("click", () => {
  for (const [name] of layerCounts()) {
    hiddenLayers.add(name);
  }
  applyLayers();
  refreshLayers();
});

// ---------------------------------------------------------------- opening

async function open({ id, name, url, data }) {
  post({ type: "progress", id, share: 0 });
  try {
    if (!data) {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`);
      }
      data = await response.json();
    }
    if ((data.annotations?.length ?? 0) === 0) {
      throw new Error(t("ritningen har inget i modellrymden som kan visas", "the drawing has nothing in model space that can be shown"));
    }
    // An entity's layer is its "host": the renderer hides by host (setHidden).
    for (const annotation of data.annotations) {
      annotation.host = annotation.layer;
    }
    base ??= data.origin;
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false;
    holder.matrix.makeTranslation(data.origin[0] - base[0], data.origin[1] - base[1], data.origin[2] - base[2]);
    holder.updateMatrixWorld(true);
    const view = drawAnnotations(data, { object: holder }, { theme, markLines: true, linesFrom: 0, hairlines: true, cadText: true });
    scene.add(view.group);
    drawings.set(id, { id, name: name ?? data.name, data, view });
    view.setHidden(hiddenLayers);
    refreshLayers();
    fit();
    post({ type: "opened", id, name: name ?? data.name, from: "drawing" });
  } catch (error) {
    post({ type: "failed", id, message: String(error?.message ?? error) });
  }
}

function close() {
  for (const drawing of drawings.values()) {
    drawing.view.dispose();
  }
  drawings.clear();
  base = null;
  hiddenLayers.clear();
  selected = null;
  refreshLayers();
  requestRender();
}

let queue = Promise.resolve();
function receive(message) {
  switch (message.type) {
    case "open":
      if (message.kind === "drawing") {
        queue = queue.then(() => open(message));
      } else {
        post({ type: "failed", id: message.id, message: t("bara DWG och DXF öppnas här", "only DWG and DXF open here") });
      }
      break;
    case "close":
      queue = queue.then(close);
      break;
    case "clear":
      choose(null);
      break;
    case "fit":
      fit();
      break;
    case "settings":
      if (message.theme === "light" || message.theme === "dark") {
        theme = message.theme;
        applyTheme();
      }
      break;
    default:
      break;
  }
}

listen(receive);
reportErrors();
applyTheme();
resize();
window.bench = { receive, drawings, camera, fit, sent };
if (!webview) {
  window.viewer = { receive, protocol: PROTOCOL };
}
post({ type: "ready", format: "drawing-1", protocol: PROTOCOL });
