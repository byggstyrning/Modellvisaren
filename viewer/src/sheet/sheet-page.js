/**
 * The app's Ritning page: a sheet PDF, the model in 3D and a table of the
 * elements of one IFC class, side by side and in step (BESLUT 24).
 *
 * The sheet is optional. Without one the page is the model and the table, the
 * sheet's pane gone; it comes when a sheet is opened.
 *
 * The three are joined by the Revit ElementId. The sheet draws each element
 * inside a mark that names its id (sheet/pdf-elements.js); the model carries
 * the same id as the element's Tag (sheet/rows.js `elementIdOf`). So a row of
 * the table knows its outline on the sheet and its body in the model, with
 * nothing fitted and nothing guessed. The class is the person's choice, from
 * the classes the open models have: walls, doors, rooms, coverings, anything.
 *
 * Like page.js, this page decides nothing about files: the app opens them and
 * serves them on the page's own origin.
 *
 * host -> page   {type:"open", ...}   {type:"close"}   {type:"settings", theme}      as page.js
 *                {type:"sheets", sheets:[{id, name, url}], current}   every sheet PDF the app holds, and the one to show
 *                {type:"state", value}                                 what the page last asked to have kept
 * page -> host   {type:"ready", format, protocol}   {type:"progress" | "opened" | "failed" | "cached" | "cache-bad"}   as page.js
 *                {type:"sheet-opened", id, elements, marked}   the sheet is on screen: ids with geometry, ids marked at all
 *                {type:"sheet-failed", id, message}
 *                {type:"state", value}                          keep this (the checkmarks, the table's arrangement)
 *
 * The page is opened with ?lang=sv|en and ?theme=light|dark. In the bench
 * (harness.mjs), `?model=/model/x.ifc&sheet=/sheet/x.pdf` opens both, and the
 * state is kept in localStorage.
 */

import { FORMAT, createViewer } from "../viewer.js";
import { PROTOCOL } from "../protocol.js";
import { createAppCache, listen, post, reportErrors, sent, sourceOf, webview } from "../host.js";
import { classKey } from "../filter.js";
import { buildTable } from "./rows.js";
import { createSheetView } from "./sheet-view.js";
import { createTable } from "./table.js";

const query = new URLSearchParams(location.search);
const lang = query.get("lang") === "en" ? "en" : "sv";
document.documentElement.lang = lang;
const t = (sv, en) => (lang === "en" ? en : sv);

const LIT = "#f59e0b";
const CHECKED = "#16a34a";
const SPACES = classKey("IfcSpace");
const STATE_KEY = "modellvisaren.sheet.state";

const app = document.getElementById("app");
app.dataset.theme = query.get("theme") === "light" ? "light" : "dark";
app.innerHTML = `
  <section class="sp-pane sp-sheet" style="flex-grow:34">
    <div class="sp-bar">
      <select class="sp-sheets" hidden></select>
      <button type="button" class="sp-fit" hidden>${t("Hela bladet", "Whole sheet")}</button>
      <span class="sp-sheet-info"></span>
    </div>
    <div class="sp-fill" id="sheet"></div>
    <div class="sp-hint sp-sheet-hint">${t("Öppna en ritning (PDF) som är exporterad från Revit.", "Open a sheet (PDF) exported from Revit.")}</div>
  </section>
  <div class="sp-split" data-split="0"></div>
  <section class="sp-pane sp-model" style="flex-grow:26">
    <div class="sp-fill" id="viewer"></div>
    <div class="sp-hint sp-model-hint">${t("Öppna en IFC-modell.", "Open an IFC model.")}</div>
  </section>
  <div class="sp-split" data-split="1"></div>
  <section class="sp-pane sp-table" style="flex-grow:40">
    <div class="sp-bar">
      <select class="sp-class" title="${t("IFC-klass", "IFC class")}"></select>
      <label class="sp-only"><input type="checkbox" class="sp-only-box" checked /> <span class="sp-only-text"></span></label>
      <span class="sp-count"></span>
    </div>
    <div class="sp-bar sp-pickbar" hidden>
      <span class="sp-pick"></span>
      <span class="sp-grow"></span>
      <button type="button" class="sp-clear">${t("Rensa", "Clear")}</button>
    </div>
    <div class="sp-fill" id="table"></div>
  </section>`;
const $ = (selector) => app.querySelector(selector);

// ------------------------------------------------------------------- state

/** What is kept between sessions: by the app (a `state` message), or by localStorage in the bench. */
let kept = { class: null, onlySheet: true, checked: [], layouts: {}, split: null };
let checked = new Set();
/** Hidden with the eye: for this session only, like a filter. */
let hidden = new Set();
let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    kept.checked = [...checked];
    if (webview) {
      post({ type: "state", value: kept });
    } else {
      try {
        localStorage.setItem(STATE_KEY, JSON.stringify(kept));
      } catch {
        // No storage: the state lasts as long as the page.
      }
    }
  }, 400);
}
function restore(value) {
  if (!value || typeof value !== "object") {
    return;
  }
  kept = { ...kept, ...value, layouts: { ...(value.layouts ?? {}) } };
  checked = new Set(Array.isArray(kept.checked) ? kept.checked : []);
  $(".sp-only-box").checked = kept.onlySheet !== false;
  if (Array.isArray(kept.split) && kept.split.length === 3) {
    panes.forEach((pane, i) => {
      pane.style.flexGrow = String(kept.split[i]);
    });
  }
  refreshClasses();
  applyStates();
}

// ------------------------------------------------------------------- parts

const { offered, cache: appCache } = createAppCache();

const viewer = createViewer(document.getElementById("viewer"), {
  assets: "./",
  lang,
  theme: app.dataset.theme,
  cache: appCache,
  // The page colours what is lit and what is checked itself.
  drawSelection: false,
  progress: !webview,
});

const sheet = createSheetView(document.getElementById("sheet"), {
  assets: "./pdfjs/",
  onPick: (guid) => pickOne(guid, "sheet"),
  onError: (error) => post({ type: "failed", message: String(error?.message ?? error) }),
});

const table = createTable(document.getElementById("table"), {
  t,
  onPick: (next) => setPick(next, "table"),
  onCheck(guids, on) {
    checked = new Set(checked);
    for (const guid of guids) {
      if (on) {
        checked.add(guid);
      } else {
        checked.delete(guid);
      }
    }
    save();
    applyStates();
  },
  onHide(guids, off) {
    hidden = new Set(hidden);
    for (const guid of guids) {
      if (off) {
        hidden.add(guid);
      } else {
        hidden.delete(guid);
      }
    }
    applyRows();
  },
  onLayout(layout) {
    if (current.key) {
      kept.layouts[current.key] = layout;
      save();
    }
  },
});

// ------------------------------------------------------------ what is shown

/** The sheets the app holds, the one on screen and what it draws. */
let sheets = [];
let sheetId = null;
let sheetInfo = null;
/** The class in the table: its key and name, and every row of it. */
let current = { key: null, name: "", rows: [], byGuid: new Map() };
let reading = 0;
/** What is lit: `{ column, value, guids, guid }`, or null. */
let pick = null;

const onSheet = (row) => Boolean(sheetInfo && row.elementId && sheet.draws(row.elementId));
const onlySheet = () => $(".sp-only-box").checked && Boolean(sheetInfo);

/** The table's rows: every element of the class, or only those the open sheet draws. */
const listed = () => (onlySheet() ? current.rows.filter(onSheet) : current.rows);

function refreshClasses() {
  const classes = viewer.getClasses();
  const select = $(".sp-class");
  const wanted = current.key ?? kept.class;
  select.innerHTML = `<option value="">${t("Välj IFC-klass…", "Choose IFC class…")}</option>`
    + classes.map((c) => `<option value="${c.key}">${c.name} (${c.count})</option>`).join("");
  select.disabled = classes.length === 0;
  $(".sp-model-hint").hidden = viewer.getModels().length > 0 || opening > 0;
  const found = classes.find((c) => c.key === wanted);
  select.value = found ? found.key : "";
  if (found && (found.key !== current.key || found.count !== current.rows.length)) {
    void readClass(found);
  } else if (!found && current.key) {
    current = { key: null, name: "", rows: [], byGuid: new Map() };
    table.setData({ columns: [], rows: [], emptyText: emptyText() });
    void applyRows();
  } else if (!found) {
    table.setData({ columns: [], rows: [], emptyText: emptyText() });
    describe();
  }
}

function emptyText() {
  if (viewer.getModels().length === 0) {
    return t("Öppna en IFC-modell och välj en IFC-klass.", "Open an IFC model and choose an IFC class.");
  }
  if (!current.key) {
    return t("Välj en IFC-klass ovan.", "Choose an IFC class above.");
  }
  if (onlySheet() && current.rows.length > 0) {
    return sheetInfo.marked === 0
      ? t("Ritningen har inga ElementId: den är inte exporterad från Revit med id:n, eller har gått genom ett annat program. Avmarkera rutan för att se alla.",
        "The sheet has no ElementIds: it was not exported from Revit with ids, or has been through another program. Untick the box to see all.")
      : t(`Ritningen ritar ingen ${current.name}. Avmarkera rutan för att se alla.`, `The sheet draws no ${current.name}. Untick the box to see all.`);
  }
  return t("Klassen har inga element.", "The class has no elements.");
}

async function readClass(found) {
  const mine = ++reading;
  current = { key: found.key, name: found.name, rows: [], byGuid: new Map() };
  kept.class = found.key;
  save();
  pick = null;
  $(".sp-count").textContent = t("läser …", "reading …");
  const items = await viewer.readClass(found.key, {
    progress: (done, total) => {
      if (mine === reading) {
        $(".sp-count").textContent = t(`läser ${done} av ${total}`, `reading ${done} of ${total}`);
      }
    },
  });
  if (mine !== reading) {
    return;
  }
  const built = buildTable(items);
  current.rows = built.rows;
  current.byGuid = new Map(built.rows.map((row) => [row.guid, row]));
  // A room is only drawn when it is what the table is about: it hides the building otherwise.
  viewer.setShowSpaces(found.key === SPACES);
  table.setData({ columns: built.columns, rows: listed(), unit: found.name, layout: kept.layouts[found.key], emptyText: emptyText() });
  await applyRows();
}

/** The rows changed (another class, another sheet, the box, the eye): the three views follow. */
async function applyRows() {
  const rows = listed();
  table.setRows(rows, emptyText());
  const visible = rows.filter((row) => !hidden.has(row.guid));
  sheet.setItems(visible.filter(onSheet).map((row) => ({ key: row.guid, elementId: row.elementId })));
  describe();
  applyStates();
  // The model shows what the table lists and nothing else; with no class chosen, all of it.
  const guids = current.key ? visible.map((row) => row.guid) : null;
  await viewer.showOnlyGuids(guids);
  // Another set of elements (another class, another sheet, the box): the camera goes to it.
  const key = `${current.key}|${onlySheet() ? sheetId : ""}`;
  if (key !== framed && guids && guids.length > 0) {
    framed = key;
    await viewer.frameGuids(guids);
  }
}
let framed = "";

/** What is lit or checked changed: colours only. */
function applyStates() {
  const lit = new Set(pick?.guids ?? []);
  sheet.setStates({ lit, checked });
  table.setStates({ lit, checked, hidden, selected: pick?.guid ?? null });
  const mine = [...current.byGuid.keys()];
  const litOnly = mine.filter((guid) => lit.has(guid));
  const done = mine.filter((guid) => checked.has(guid) && !lit.has(guid));
  viewer.setGuidColours([
    ...(done.length > 0 ? [{ guids: done, colour: CHECKED }] : []),
    ...(litOnly.length > 0 ? [{ guids: litOnly, colour: LIT }] : []),
  ]).catch(report);
  const chip = $(".sp-pick");
  $(".sp-pickbar").hidden = !pick;
  if (pick) {
    const here = sheetInfo ? pick.guids.filter((guid) => current.byGuid.get(guid) && onSheet(current.byGuid.get(guid))).length : 0;
    const what = pick.column ? `${pick.column} = ${pick.value || t("(saknas)", "(none)")} · ` : "";
    chip.textContent = `${what}${pick.guids.length} ${current.name}` + (sheetInfo ? t(`, ${here} på ritningen`, `, ${here} on the sheet`) : "");
  }
}

function describe() {
  // No sheet: the model and the table have the page to themselves.
  app.classList.toggle("sp-no-sheet", sheets.length === 0);
  const rows = listed();
  $(".sp-only-text").textContent = t(`Bara ${current.name || "element"} på ritningen`, `Only ${current.name || "elements"} on the sheet`);
  $(".sp-only-box").disabled = !sheetInfo;
  $(".sp-count").textContent = current.key
    ? t(`${rows.length} av ${current.rows.length} ${current.name} · ${table.columnCount} kolumner`,
      `${rows.length} of ${current.rows.length} ${current.name} · ${table.columnCount} columns`)
    : "";
}

/**
 * Lights `next` in all three views and brings it into view in the two the
 * person did not just click in (`from`: "table", "sheet" or "model").
 */
function setPick(next, from) {
  pick = next && next.guids.length > 0 ? next : null;
  applyStates();
  if (!pick) {
    return;
  }
  if (from !== "sheet") {
    sheet.frame(pick.guids);
  }
  if (from !== "model") {
    viewer.frameGuids(pick.guids).catch(report);
  }
  if (from !== "table" && pick.guid) {
    table.reveal(pick.guid);
  }
}

function pickOne(guid, from) {
  setPick(guid && current.byGuid.has(guid) ? { column: "", value: "", guids: [guid], guid } : null, from);
}

function report(error) {
  post({ type: "failed", message: String(error?.message ?? error) });
}

// ----------------------------------------------------------------- the sheet

async function showSheet(id) {
  const found = sheets.find((s) => s.id === id) ?? null;
  sheetId = found?.id ?? null;
  sheetInfo = null;
  describe();
  $(".sp-sheet-hint").hidden = Boolean(found);
  $(".sp-fit").hidden = !found;
  $(".sp-sheet-info").textContent = "";
  const select = $(".sp-sheets");
  select.hidden = sheets.length < 2;
  select.innerHTML = sheets.map((s) => `<option value="${s.id}">${s.name.replace(/[&<>]/g, "")}</option>`).join("");
  select.value = sheetId ?? "";
  if (!found) {
    sheet.close();
    await applyRows();
    return;
  }
  $(".sp-sheet-info").textContent = t("öppnar …", "opening …");
  try {
    const info = await sheet.open({ url: found.url });
    if (!info || sheetId !== found.id) {
      return;
    }
    sheetInfo = info;
    $(".sp-sheet-info").textContent = info.marked === 0
      ? t("inga ElementId i ritningen", "no ElementIds in the sheet")
      : t(`${info.elements} element med ElementId`, `${info.elements} elements with ElementIds`);
    post({ type: "sheet-opened", id: found.id, elements: info.elements, marked: info.marked });
    await applyRows();
  } catch (error) {
    if (sheetId === found.id) {
      $(".sp-sheet-info").textContent = t("ritningen kunde inte öppnas", "the sheet could not be opened");
      post({ type: "sheet-failed", id: found.id, message: String(error?.message ?? error) });
    }
  }
}

$(".sp-sheets").addEventListener("change", (event) => void showSheet(event.target.value));
$(".sp-fit").addEventListener("click", () => sheet.fit());
$(".sp-class").addEventListener("change", (event) => {
  const found = viewer.getClasses().find((c) => c.key === event.target.value);
  hidden = new Set();
  if (found) {
    void readClass(found);
  } else {
    reading++;
    current = { key: null, name: "", rows: [], byGuid: new Map() };
    kept.class = null;
    save();
    pick = null;
    table.setData({ columns: [], rows: [], emptyText: emptyText() });
    void applyRows();
  }
});
$(".sp-only-box").addEventListener("change", (event) => {
  kept.onlySheet = event.target.checked;
  save();
  void applyRows();
});
$(".sp-clear").addEventListener("click", () => setPick(null, "table"));
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && pick) {
    setPick(null, "table");
  } else if ((event.key === "f" || event.key === "F") && !(event.target instanceof HTMLInputElement) && document.getElementById("sheet").matches(":hover")) {
    sheet.fit();
  }
});

// ----------------------------------------------------------------- the model

/** Opens on their way: the classes are read again when the last one is in. */
let opening = 0;
for (const type of ["progress", "opened", "failed", "cached", "cache-bad"]) {
  viewer.on(type, (detail) => post({ type, ...detail }));
}
viewer.on("opened", () => {
  opening = Math.max(0, opening - 1);
  refreshClasses();
});
viewer.on("failed", () => {
  opening = Math.max(0, opening - 1);
  refreshClasses();
});
viewer.on("select", ({ item }) => {
  if (item) {
    pickOne(item.guid, "model");
  } else if (pick) {
    setPick(null, "model");
  }
});

// ------------------------------------------------------------- the splitters

const panes = [...app.querySelectorAll(".sp-pane")];
for (const split of app.querySelectorAll(".sp-split")) {
  split.addEventListener("pointerdown", (event) => {
    const index = Number(split.dataset.split);
    const [left, right] = [panes[index], panes[index + 1]];
    const start = event.clientX;
    const widths = [left.getBoundingClientRect().width, right.getBoundingClientRect().width];
    const grow = [Number(left.style.flexGrow), Number(right.style.flexGrow)];
    const perPixel = (grow[0] + grow[1]) / (widths[0] + widths[1]);
    split.setPointerCapture(event.pointerId);
    app.classList.add("sp-dragging");
    const move = (e) => {
      const dx = Math.max(-widths[0] + 120, Math.min(widths[1] - 120, e.clientX - start));
      left.style.flexGrow = String(grow[0] + dx * perPixel);
      right.style.flexGrow = String(grow[1] - dx * perPixel);
    };
    const up = () => {
      split.removeEventListener("pointermove", move);
      split.removeEventListener("pointerup", up);
      split.removeEventListener("pointercancel", up);
      app.classList.remove("sp-dragging");
      kept.split = panes.map((pane) => Number(pane.style.flexGrow));
      save();
    };
    split.addEventListener("pointermove", move);
    split.addEventListener("pointerup", up);
    split.addEventListener("pointercancel", up);
  });
}

// ------------------------------------------------------------------- the app

function receive(message) {
  switch (message.type) {
    case "open":
      opening++;
      $(".sp-model-hint").hidden = true;
      describe();
      viewer.open(sourceOf(message, offered)).catch(() => {
        // Already told: the viewer's "failed" event is posted above.
      });
      break;
    case "close":
      offered.clear();
      opening = 0;
      reading++;
      pick = null;
      hidden = new Set();
      current = { key: null, name: "", rows: [], byGuid: new Map() };
      viewer.close().then(refreshClasses).catch(report);
      break;
    case "sheets":
      sheets = Array.isArray(message.sheets) ? message.sheets : [];
      describe();
      void showSheet(message.current ?? sheets[sheets.length - 1]?.id ?? null);
      break;
    case "state":
      restore(message.value);
      break;
    case "settings":
      if (message.theme === "light" || message.theme === "dark") {
        app.dataset.theme = message.theme;
        viewer.setTheme(message.theme);
      }
      break;
    default:
      break;
  }
}

// The bench and the canary checks drive the page through this.
const bench = Object.assign(viewer.debug, {
  sent,
  receive,
  sheet,
  table,
  page: () => ({ sheetId, sheetInfo, class: current.key, rows: current.rows, listed: listed(), pick, checked: [...checked], hidden: [...hidden] }),
});
window.bench = bench;

listen(receive);
if (!webview) {
  // No app behind the page to show through it.
  document.body.style.background = app.dataset.theme === "light" ? "#f3f3f3" : "#202020";
  window.viewer = { receive, protocol: PROTOCOL };
  try {
    restore(JSON.parse(localStorage.getItem(STATE_KEY) ?? "null"));
  } catch {
    // Nothing kept, or nothing readable: start plain.
  }
  let opened = 0;
  bench.add = (url) => fetch(`${url}?size`).then((r) => r.json()).then(({ size, cacheKey, frag }) => receive({
    type: "open", id: ++opened, url, name: decodeURIComponent(url.split("/").pop()), size, slice: 32 * 1024 * 1024,
    cacheKey, frag: query.has("nocache") ? null : frag,
  }));
  const asked = query.getAll("model");
  viewer.ready.then(() => Promise.all(asked.map((url) => bench.add(url)))).catch(report);
  const pdfs = query.getAll("sheet");
  if (pdfs.length > 0) {
    receive({ type: "sheets", sheets: pdfs.map((url, i) => ({ id: String(i + 1), name: decodeURIComponent(url.split("/").pop()), url })), current: "1" });
  }
}

reportErrors();
describe();
refreshClasses();

viewer.ready.then(() => post({ type: "ready", format: FORMAT, protocol: PROTOCOL }));
