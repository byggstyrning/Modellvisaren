/**
 * The web version's page: the viewer, the models on the server, and the properties of
 * what is tapped. (A first, bare version: upload, projects and the phone layout follow.)
 */

import { createViewer } from "../lib/index.js";
import { listModels, modelReader } from "./api.js";
import { lang, t, formatBytes } from "./i18n.js";
import { h, fill, icon, ICONS, toast } from "./ui.js";
import { renderProperties } from "./properties.js";

const ASSETS = new URL("../lib/assets/", import.meta.url).href;
const dark = matchMedia("(prefers-color-scheme: dark)");

const viewer = createViewer(document.getElementById("view"), {
  assets: ASSETS,
  lang,
  theme: dark.matches ? "dark" : "light",
  progress: false,
});
dark.addEventListener("change", () => viewer.setTheme(dark.matches ? "dark" : "light"));

const bar = document.getElementById("bar");
const library = document.getElementById("library");
const pane = document.getElementById("properties");
const empty = document.getElementById("empty");
const title = h("span", { class: "bar-title-text" }, "Modellvisaren");
const progress = h("span", { class: "bar-progress", hidden: true }, h("span"));
fill(bar,
  h("button", { type: "button", class: "bar-button", onclick: () => showLibrary(true) }, icon(ICONS.models), h("span", {}, t("Modeller", "Models"))),
  h("div", { class: "bar-title" }, title, progress),
  h("a", { class: "bar-button icon-only", href: "diag.html", "aria-label": t("Självtest", "Self-test") }, icon(ICONS.settings)));

const open = new Map();

function showLibrary(on) {
  library.hidden = !on;
  if (on) {
    refresh();
  }
}

async function refresh() {
  fill(library,
    h("header", { class: "panel-head" },
      h("h2", {}, t("Modeller", "Models")),
      h("button", { type: "button", class: "icon-button", "aria-label": t("Stäng", "Close"), onclick: () => showLibrary(false) }, icon(ICONS.close))),
    h("p", { class: "muted" }, t("Hämtar listan…", "Fetching the list…")));
  try {
    const { models } = await listModels();
    const byProject = Map.groupBy ? Map.groupBy(models, (m) => m.project) : group(models);
    const body = h("div", { class: "panel-body" });
    if (models.length === 0) {
      body.append(h("p", { class: "muted" }, t("Inga modeller på servern ännu.", "No models on the server yet.")));
    }
    for (const [project, entries] of byProject) {
      body.append(h("h3", { class: "project" }, project),
        h("ul", { class: "models" }, entries.map((entry) => h("li", {},
          h("button", { type: "button", class: "model", onclick: () => openModel(entry) },
            h("span", { class: "model-name" }, entry.name),
            h("span", { class: "model-meta" }, formatBytes(entry.bytes)))))));
    }
    library.replaceChild(body, library.lastChild);
  } catch (error) {
    library.lastChild.textContent = `${t("Kunde inte hämta listan", "Could not fetch the list")}: ${error.message}`;
  }
}

function group(models) {
  const map = new Map();
  for (const model of models) {
    map.set(model.project, [...(map.get(model.project) ?? []), model]);
  }
  return map;
}

async function openModel(entry) {
  showLibrary(false);
  if (open.has(entry.id)) {
    return;
  }
  open.set(entry.id, entry);
  try {
    await viewer.open({ id: entry.id, name: entry.name, slice: 8 * 1024 * 1024, fragments: modelReader(entry) });
  } catch (error) {
    open.delete(entry.id);
    toast(`${t("Kunde inte öppna", "Could not open")} ${entry.name}: ${error.message}`, { kind: "error" });
  }
  updateEmpty();
}

viewer.on("progress", ({ share }) => {
  progress.hidden = share >= 1;
  progress.firstChild.style.width = `${Math.round(share * 100)}%`;
});
viewer.on("opened", ({ name }) => {
  progress.hidden = true;
  title.textContent = open.size > 1 ? t(`${open.size} modeller`, `${open.size} models`) : name;
});
viewer.on("select", ({ item }) => {
  pane.hidden = !item;
  if (item) {
    renderProperties(pane, item, { several: open.size > 1, onClose: () => viewer.clearSelection() });
  }
});

function updateEmpty() {
  fill(empty, open.size > 0 ? null : h("div", { class: "empty-box" },
    h("p", {}, t("Ingen modell öppen.", "No model open.")),
    h("button", { type: "button", class: "primary", onclick: () => showLibrary(true) }, t("Välj modell", "Choose a model"))));
  empty.hidden = open.size > 0;
}
updateEmpty();
