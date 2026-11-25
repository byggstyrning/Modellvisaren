/**
 * The web version's page, in a browser and inside the iPhone app alike: the viewer, the
 * models on the server by project, the properties of what is tapped, and on a computer the
 * uploads (uploads.js). Inside the app the same page also fetches models to the device and
 * opens them from there (device.js); the app's native layer answers the same addresses.
 */

import { createViewer, FORMAT } from "../lib/index.js";
import { listModels, modelReader, deleteModel, postDiag } from "./api.js";
import { lang, t, formatBytes } from "./i18n.js";
import { h, fill, icon, ICONS, toast, confirmDialog, chooseDialog } from "./ui.js";
import { renderProperties } from "./properties.js";
import { detectApp, environment } from "./env.js";
import { createSession } from "./session.js";
import { createUploads } from "./uploads.js";
import { createLibrary } from "./library.js";
import { renderSettings, applyTheme, currentTheme, spacesSetting, themeSetting } from "./settings.js";
import { device, untilStored } from "./device.js";

const ASSETS = new URL("../lib/assets/", import.meta.url).href;
const SLICE = 8 * 1024 * 1024;
const siteVersion = document.documentElement.dataset.version;

applyTheme();
const app = await detectApp();
if (app) {
  // The app shows its own page if it does not hear this; the page's errors go into its log.
  fetch("app/alive", { method: "POST" }).catch(() => {});
  const report = (text) => fetch("app/log", { method: "POST", body: String(text).slice(0, 4000) }).catch(() => {});
  addEventListener("error", (event) => report(event.error?.stack ?? event.message));
  addEventListener("unhandledrejection", (event) => report(event.reason?.stack ?? event.reason));
}
const canUpload = !app;
const session = createSession();

// ------------------------------------------------------------------ the state

const state = {
  models: [],
  source: "server",
  store: null,
  error: null,
  loading: true,
  deviceBytes: NaN,
  /** What the viewer has open, by the open's id: { id, project, name, bytes }. */
  open: new Map(),
};

/** Upload jobs by the viewer open that converts them. */
const uploadJobs = new Map();
let uploadSerial = 0;

const uploads = createUploads({
  format: FORMAT,
  models: () => state.models,
  changed: () => renderLibrary(),
  uploaded: (entry) => {
    toast(`${entry.name}: ${t("finns nu på servern", "is now on the server")}`);
    refreshList();
  },
});

// ----------------------------------------------------------------- the viewer

const viewEl = document.getElementById("view");
const viewer = createViewer(viewEl, {
  assets: ASSETS,
  lang,
  theme: currentTheme(),
  showSpaces: spacesSetting(),
  cache: canUpload ? uploads.cache : undefined,
  progress: false,
  // The cache of geometry not on screen, all models together: on the iPad fragments' own budget
  // is ~770 MB in a page iOS stops at 2867 MB. 32 MB in the app (three Operan models and
  // navigation, 2026-11-25). ?tilecache=<MB> sets it in a browser, for measuring.
  tileCacheBytes: (Number(new URLSearchParams(location.search).get("tilecache")) || (app ? 32 : 0)) * 2 ** 20,
  // The meshes each fragments worker keeps decoded: fragments' own is 200 MB per worker in
  // Safari (one worker per model). 16 MB in the app: an evicted mesh is decoded again when a
  // tile needs it (2026-11-25: three models, workers 785 -> 659 MB settled, the picture the
  // same). ?meshcache=<MB> sets it in a browser, for measuring.
  meshCacheBytes: (Number(new URLSearchParams(location.search).get("meshcache")) || (app ? 16 : 0)) * 2 ** 20,
  // How much wider than the view fragments loads, so what lies beside it is there before it is
  // turned to (BESLUT 30). In the app the view itself: on the iPad everything loaded is held in a
  // page iOS stops at 2867 MB, and the margin loads up to four times the view's area when zoomed
  // in. ?cull=<n> sets it in a browser, for measuring.
  cullMargin: Number(new URLSearchParams(location.search).get("cull")) || (app ? 1 : 2),
  // lowMemory (pixel ratio 1) is not used in the app: on the iPad the canvas was ~0.1 GB of a
  // 2.7 GB page (WebKit.GPU vs WebContent physFootprint, 2026-11-24), and the user wanted the
  // full resolution back.
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (themeSetting() === "system") {
    viewer.setTheme(currentTheme());
  }
});

// -------------------------------------------------------------------- the bar

const bar = document.getElementById("bar");
const title = h("span", { class: "bar-title-text" }, "Modellvisaren");
const progress = h("span", { class: "bar-progress", hidden: true }, h("span"));
const closeButton = h("button", { type: "button", class: "bar-button", hidden: true, onclick: () => closeAll() }, t("Stäng", "Close"));
fill(bar,
  h("button", { type: "button", class: "bar-button", onclick: () => showPanel("library") }, icon(ICONS.models), h("span", { class: "bar-label" }, t("Modeller", "Models"))),
  h("div", { class: "bar-title" }, title, progress),
  closeButton,
  h("button", { type: "button", class: "bar-button icon-only", "aria-label": t("Inställningar", "Settings"), onclick: () => showPanel("settings") }, icon(ICONS.settings)));

function setProgress(share) {
  progress.hidden = !(share < 1);
  progress.firstChild.style.width = `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%`;
}

function updateTitle(text) {
  const open = [...state.open.values()];
  if (text) {
    title.textContent = text;
  } else if (open.length === 0) {
    title.textContent = "Modellvisaren";
  } else if (open.length === 1) {
    title.textContent = open[0].name;
  } else {
    const projects = new Set(open.map((m) => m.project));
    const count = t(`${open.length} modeller`, `${open.length} models`);
    title.textContent = projects.size === 1 ? `${[...projects][0]} · ${count}` : count;
  }
  closeButton.hidden = open.length === 0;
  updateEmpty();
}

// ------------------------------------------------------------------ the panels

const panels = { library: document.getElementById("library"), settings: document.getElementById("settings") };

function showPanel(which) {
  for (const [name, panel] of Object.entries(panels)) {
    panel.hidden = name !== which;
  }
  if (which === "library") {
    refreshList();
  } else if (which === "settings") {
    renderSettings(panels.settings, {
      app,
      viewer,
      siteVersion,
      close: () => showPanel(null),
      beforeReload: () => session.restoreNext(),
    });
  }
}

addEventListener("keydown", (event) => {
  if (event.key === "Escape" && (!panels.library.hidden || !panels.settings.hidden)) {
    showPanel(null);
    event.stopPropagation();
  }
}, { capture: true });

const library = createLibrary(panels.library, {
  inApp: Boolean(app),
  canUpload,
  format: FORMAT,
  actions: {
    close: () => showPanel(null),
    open: (entry) => openEntry(entry),
    openProject: (project, entries) => openProject(project, entries),
    more: (entry) => more(entry),
    upload: (files, project) => upload(files, project),
    retry: (job) => uploads.retry(job),
    clearFinished: () => uploads.clearFinished(),
  },
});

function renderLibrary() {
  library.render({ ...state, openIds: new Set(state.open.keys()), jobs: uploads.jobs });
}

async function refreshList() {
  state.loading = true;
  renderLibrary();
  try {
    const answer = await listModels();
    state.models = answer.models;
    state.store = answer.store ?? null;
    state.source = answer.source;
    state.error = null;
  } catch (error) {
    state.error = error.message;
  }
  if (app) {
    state.deviceBytes = (await device.models().catch(() => null))?.bytes ?? NaN;
  }
  state.loading = false;
  renderLibrary();
  return state.models;
}

// --------------------------------------------------------------- opening models

/**
 * Opens run one after another, a tap made while one is opening included. On an iPad 10 iOS
 * stops the page at ~2.0-2.8 GB, and an open started while the one before still streamed its
 * geometry stacked on that one's peak (BEVARAS then NYTT: stopped at ~2.02 GB, 2026-11-24).
 */
let opening = Promise.resolve();
/**
 * How long fragments must have been idle before the next open (viewer.settled). WebKit lets go
 * of what the streaming held some time after it ends, and the page cannot see when: on the
 * iPad BEVARAS settled ~5 s after it was on screen (2026-11-24). ?settle=<ms> sets it, for
 * measuring.
 */
const settleQuiet = Number(new URLSearchParams(location.search).get("settle")) || (app ? 2500 : 750);
function inTurn(task) {
  const run = opening.then(task);
  opening = run.catch(() => {});
  return run;
}

/**
 * Opens a model from the server beside those open. Inside the app it is fetched to the
 * device first (unless the device has this revision, or the server cannot be reached and
 * the device has one), and opened from there. Waits for the opens before it (inTurn).
 */
function openEntry(entry) {
  if (state.open.has(entry.id)) {
    showPanel(null);
    return Promise.resolve(true);
  }
  showPanel(null);
  return inTurn(() => openEntryNow(entry));
}

async function openEntryNow(entry) {
  // Tapped twice while the first was waiting its turn. The panel is left as it is: the user
  // may have opened it again to choose the next model.
  if (state.open.has(entry.id)) {
    return true;
  }
  let rev = entry.rev;
  if (app) {
    const kept = entry.device;
    const usable = kept?.stored && (kept.stored === entry.rev || state.source === "device");
    if (usable) {
      rev = kept.stored;
    } else if (state.source === "device") {
      toast(t(`${entry.name} finns inte på enheten, och servern nås inte.`, `${entry.name} is not on the device, and the server cannot be reached.`), { kind: "error" });
      return false;
    } else {
      updateTitle(`${t("Hämtar", "Fetching")} ${entry.name}`);
      setProgress(0);
      try {
        await device.download(entry.id);
        await untilStored(entry.id, entry.rev, { progress: setProgress });
      } catch (error) {
        setProgress(1);
        updateTitle();
        toast(`${t("Kunde inte hämta", "Could not fetch")} ${entry.name}: ${error.message}`, { kind: "error", sticky: true });
        return false;
      }
    }
  }
  if (state.open.size > 0) {
    // What the models open still stream is let go before this one asks for more.
    updateTitle(`${t("Läser in", "Loading")} ${entry.name}`);
    await viewer.settled({ quiet: settleQuiet });
  }
  state.open.set(entry.id, { id: entry.id, project: entry.project, name: entry.name, bytes: entry.bytes });
  session.loading(entry);
  updateTitle();
  try {
    await viewer.open({ id: entry.id, name: entry.name, slice: SLICE, fragments: modelReader({ ...entry, rev }) });
    return true;
  } catch (error) {
    state.open.delete(entry.id);
    const replaced = error?.status === 412 || /replaced|412/.test(String(error?.message));
    toast(replaced
      ? t(`${entry.name} har ersatts på servern. Öppna den igen.`, `${entry.name} was replaced on the server. Open it again.`)
      : `${t("Kunde inte öppna", "Could not open")} ${entry.name}: ${error.message}`, { kind: "error", sticky: !replaced });
    if (replaced) {
      refreshList();
    }
    return false;
  } finally {
    session.settled(entry.id);
    session.setOpen([...state.open.values()]);
    setProgress(1);
    updateTitle();
  }
}

/** A whole project: added to what is open if all of that is this project's, else instead of it. */
async function openProject(project, entries) {
  await inTurn(async () => {
    if ([...state.open.values()].some((m) => m.project !== project)) {
      await closeAll();
    }
  });
  for (const entry of entries) {
    if (!(await openEntry(entry)) && app && state.source === "device") {
      break;
    }
  }
}

async function closeAll() {
  await viewer.close().catch(() => {});
  state.open.clear();
  uploadJobs.clear();
  session.setOpen([]);
  pane.hidden = true;
  setProgress(1);
  updateTitle();
}

async function more(entry) {
  if (!app) {
    return removeFromServer(entry);
  }
  const kept = entry.device;
  const online = state.source === "server";
  const options = [];
  // A fetch with an error has stopped; asked again, it goes on from where it stopped.
  const busy = Boolean(kept?.fetching && !kept?.error);
  if (online && !entry.onlyOnDevice && !busy && kept?.stored !== entry.rev) {
    options.push({ value: "keep", label: kept?.stored ? t("Hämta den nya versionen", "Fetch the new version") : t("Hämta till enheten", "Fetch to the device") });
  }
  if (busy) {
    options.push({ value: "cancel", label: t("Avbryt hämtningen", "Stop fetching") });
  }
  if (kept?.stored || kept?.error) {
    options.push({ value: "forget", label: t("Ta bort från enheten", "Remove from the device") });
  }
  if (online && !entry.onlyOnDevice) {
    options.push({ value: "delete", label: t("Radera från servern", "Delete from the server"), danger: true });
  }
  const chosen = await chooseDialog({
    title: entry.name,
    text: `${entry.project} · ${formatBytes(entry.bytes)}`,
    options,
    cancel: t("Avbryt", "Cancel"),
  });
  try {
    if (chosen === "keep") {
      await device.download(entry.id);
      refreshList();
      untilStored(entry.id, entry.rev).catch(() => {}).finally(() => refreshList());
    } else if (chosen === "cancel") {
      await device.cancel(entry.id);
      refreshList();
    } else if (chosen === "forget") {
      await device.remove(entry.id);
      refreshList();
    } else if (chosen === "delete") {
      await removeFromServer(entry);
    }
  } catch (error) {
    toast(error.message, { kind: "error" });
  }
}

async function removeFromServer(entry) {
  const yes = await confirmDialog({
    title: t(`Radera ${entry.name} från servern?`, `Delete ${entry.name} from the server?`),
    text: t("Den försvinner för alla enheter. IFC-filen på datorn påverkas inte.", "It goes for every device. The IFC file on the computer is not touched."),
    yes: t("Radera", "Delete"),
    no: t("Avbryt", "Cancel"),
    danger: true,
  });
  if (!yes) {
    return;
  }
  try {
    await deleteModel(entry.id);
    toast(`${entry.name}: ${t("raderad från servern", "deleted from the server")}`);
  } catch (error) {
    toast(`${t("Kunde inte radera", "Could not delete")}: ${error.message}`, { kind: "error" });
  }
  refreshList();
}

// ---------------------------------------------------------------------- uploads

function upload(files, project) {
  for (const file of files) {
    const { job, key } = uploads.offer(project, file);
    const id = `upload:${++uploadSerial}`;
    uploadJobs.set(id, job);
    state.open.set(id, { id, project, name: file.name, bytes: file.size });
    updateTitle();
    viewer.open({ id, name: file.name, file, cacheKey: key })
      .then((opened) => {
        if (!opened) {
          state.open.delete(id);
        }
      })
      .catch((error) => {
        state.open.delete(id);
        uploads.failed(job, error);
        toast(`${file.name}: ${error.message}`, { kind: "error", sticky: true });
      })
      .finally(() => updateTitle());
  }
}

if (canUpload) {
  addEventListener("dragover", (event) => {
    if ([...(event.dataTransfer?.types ?? [])].includes("Files")) {
      event.preventDefault();
    }
  });
  addEventListener("drop", (event) => {
    if (event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    showPanel("library");
    library.drop(event.dataTransfer?.files ?? []);
  });
}

// ------------------------------------------------------------- viewer events

viewer.on("progress", ({ id, share }) => {
  const job = uploadJobs.get(id);
  if (job) {
    uploads.progress(job, share);
  }
  setProgress(share);
});
viewer.on("opened", () => {
  setProgress(1);
  updateTitle();
});
viewer.on("failed", ({ id, message }) => {
  if (id === undefined) {
    toast(`${t("Visaren", "The viewer")}: ${message}`, { kind: "error" });
  }
});

// ------------------------------------------------------------- the properties

const pane = document.getElementById("properties");
viewer.on("select", ({ item }) => {
  pane.hidden = !item;
  pane.classList.remove("expanded");
  if (item) {
    renderProperties(pane, item, { several: state.open.size > 1, onClose: () => viewer.clearSelection() });
    pane.querySelector(".properties-grip")?.addEventListener("click", () => pane.classList.toggle("expanded"));
    pane.querySelector(".properties-head")?.addEventListener("click", (event) => {
      if (!event.target.closest("button")) {
        pane.classList.toggle("expanded");
      }
    });
  }
});
// On a phone the sheet lies over the view's foot: the viewer keeps its tools above it.
new ResizeObserver(() => {
  const over = !pane.hidden && getComputedStyle(pane).position === "absolute";
  viewEl.style.setProperty("--sheet", over ? `${pane.offsetHeight}px` : "0px");
}).observe(pane);

// ----------------------------------------------------------------- empty view

const empty = document.getElementById("empty");
function updateEmpty() {
  const nothing = state.open.size === 0;
  empty.hidden = !nothing;
  if (nothing && !empty.firstChild) {
    fill(empty, h("div", { class: "empty-box" },
      h("p", {}, t("Ingen modell öppen.", "No model open.")),
      h("button", { type: "button", class: "primary", onclick: () => showPanel("library") }, icon(ICONS.models, 18), t("Välj modell", "Choose a model")),
      canUpload && !matchMedia("(pointer: coarse)").matches
        ? h("p", { class: "muted hint" }, t("Eller släpp IFC-filer här för att ladda upp dem.", "Or drop IFC files here to upload them."))
        : null));
  }
}

// -------------------------------------------------- a lost picture, a stopped page

viewer.canvas.addEventListener("webglcontextlost", () => {
  // The picture cannot be drawn again in this page: start it over with the same models.
  session.restoreNext();
  location.reload();
});

async function start() {
  updateTitle();
  const begun = session.start;
  if (begun.interrupted) {
    const size = begun.interrupted.bytes ? ` (${formatBytes(begun.interrupted.bytes)})` : "";
    toast(t(
      `Sidan stängdes av iOS medan ${begun.interrupted.name}${size} öppnades, troligen för att minnet tog slut.`,
      `iOS closed the page while ${begun.interrupted.name}${size} was opening, most likely for lack of memory.`), { kind: "error", sticky: true });
    postDiag({ kind: "interrupted", at: new Date().toISOString(), site: siteVersion, env: environment(), app, model: begun.interrupted, open: begun.open }).catch(() => {});
  }
  const models = await refreshList();
  const wanted = begun.restore ?? [];
  if (wanted.length > 0) {
    for (const { id } of wanted) {
      const entry = models.find((m) => m.id === id);
      if (entry) {
        await openEntry(entry);
      }
    }
  } else if (begun.open.length > 0 && !begun.interrupted) {
    const entries = begun.open.map(({ id }) => models.find((m) => m.id === id)).filter(Boolean);
    if (entries.length > 0) {
      toast(entries.map((e) => e.name).join(", "), {
        sticky: true,
        action: {
          label: t("Öppna igen", "Open again"),
          run: async () => {
            for (const entry of entries) {
              await openEntry(entry);
            }
          },
        },
      });
    }
  } else if (models.length > 0 && state.open.size === 0) {
    showPanel("library");
  }
}

start().catch((error) => toast(error.message, { kind: "error" }));

// Inside the app: a newer web version the app has fetched in the background is offered once
// (it is used anyway at the next start). Coming back to the app asks the server again.
let newSiteOffered = false;
async function checkSiteVersion() {
  const status = await device.status().catch(() => null);
  const active = status?.site?.active;
  if (active && active !== siteVersion && !newSiteOffered) {
    newSiteOffered = true;
    toast(t("En ny version av Modellvisaren finns.", "A new version of Modellvisaren is here."), {
      sticky: true,
      action: {
        label: t("Ladda om", "Reload"),
        run: () => {
          session.restoreNext();
          location.reload();
        },
      },
    });
  }
}
if (app) {
  setTimeout(checkSiteVersion, 8000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      device.checkSite().catch(() => {});
      setTimeout(checkSiteVersion, 8000);
    }
  });
}

// For the end-to-end checks (web/test/e2e) and for looking around in a browser's console.
window.modellvisaren = { viewer, state, uploads, session };
