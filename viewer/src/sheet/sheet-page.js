/**
 * The app's Ritning page: a sheet PDF, the model in 3D and a table of the
 * elements of one IFC class, side by side and in step (BESLUT 24).
 *
 * The sheet is optional, and so is each view. With no sheet chosen (none open,
 * or the app's "3D-modell" chosen in place of one) the page is the model and
 * the table, over the whole model. Each of the three views can be closed by
 * the app (`panes`), and the others take its room.
 *
 * Several models and several sheets are open together. The table is of all the
 * models, one row an element; one sheet is shown at a time, and it knows which
 * of the models its ElementIds mean (sheet/fit.js `foreignModels`).
 *
 * The three are joined by the Revit ElementId. The sheet draws each element
 * inside a mark that names its id (sheet/pdf-elements.js); the model carries
 * the same id as the element's Tag (sheet/rows.js `elementIdOf`). So a row of
 * the table knows its outline on the sheet and its body in the model, with
 * nothing fitted and nothing guessed. The class is the person's choice, from
 * the classes the open models have: walls, doors, rooms, coverings, anything.
 *
 * A row the sheet does NOT draw is laid on it from the model (sheet/fit.js):
 * the elements the sheet does draw fit each plan view to the model, and the
 * row's footprint goes through that fit, dashed. So whatever the table lists
 * and lies within a view of the sheet can be seen on it, whichever class.
 *
 * Like page.js, this page decides nothing about files: the app opens them and
 * serves them on the page's own origin.
 *
 * host -> page   {type:"open", ...}   {type:"close"}   {type:"settings", theme}      as page.js
 *                {type:"sheets", sheets:[{id, name, url}], current}   every sheet PDF the app holds, and the one to show;
 *                                                                      `current` null: none, the whole model
 *                {type:"panes", sheet, model, table}                   which of the three views are open
 *                {type:"state", value}                                 what the page last asked to have kept
 * page -> host   {type:"ready", format, protocol}   {type:"progress" | "opened" | "failed" | "cached" | "cache-bad"}   as page.js
 *                {type:"sheet-opened", id, elements, marked}   the sheet is on screen: ids with geometry, ids marked at all
 *                {type:"sheet-failed", id, message}
 *                {type:"state", value}                          keep this (the checkmarks, the table's arrangement)
 *                {type:"reveal"}                                the file last saved: show it in its folder
 *                POST ./export/{file name}, the file as the body: a file for the person to keep (the table as Excel
 *                or CSV, or its mall: the template a pipeline makes the table from); the app asks where and answers
 *                {saved, name, path} (host.js `saveFile`)
 *
 * The page is opened with ?lang=sv|en, ?theme=light|dark and ?version= (the app's, for what it writes out). In the bench
 * (harness.mjs), `?model=/model/x.ifc&sheet=/sheet/x.pdf` opens both, and the
 * state is kept in localStorage.
 *
 * `?embed`: the page in a same-origin iframe of another web page (a project portal), which opens the models.
 * The host calls `frame.contentWindow.viewer.receive(message)` - an `open` then carries `source`, a viewer source as
 * the library's open takes it (`{ url, fragments: { url }, cacheKey }`) - and hears the page on the frame window's
 * "viewer" event (host.js). The page's own Öppna IFC, Stäng and IFC drop are not there.
 */

import { FORMAT, createViewer } from "../viewer.js";
import { PROTOCOL } from "../protocol.js";
import { createAppCache, listen, post, reportErrors, saveFile, sent, sourceOf, webview } from "../host.js";
import { classKey } from "../filter.js";
import { hasSubclasses } from "../engine/schema.js";
import { buildExport, readMall, tableFromMall } from "./mall.js";
import { readIto } from "./ito.js";
import { defaultLookups, isLookup, lookupFromSheet, lookupSheets } from "./lookup.js";
import { BIP_COLUMNS, bipIndex, bipSource } from "./bip.js";

/** bipkoder.se's columns, as Uppslag offers them. */
const BIP_COLUMN_NAMES = BIP_COLUMNS.map((c) => c.name);
import { readXlsx } from "./xlsx.js";
import { buildTable, tableBuilder, wholeLayout } from "./rows.js";
import { classesOf, contextOf, readQuery, selectRows, unreadOf } from "./selector.js";
import { boxOutline, fitModels, footprint, foreignModels, heightBand, inView, plan } from "./fit.js";
import { createSheetView } from "./sheet-view.js";
import { DRAG_TYPE, createTable } from "./table.js";
import {
  OPERATORS, classesOf as classFacetsOf, columnOfFacet, fieldLabel, fieldOf, groupsOf, joinUp, lookupCondition, queryOf, splitAt, valueInput, valueOfInput,
  withClass, withCondition,
} from "./query-edit.js";
import { ATTRIBUTES, FILE_COLUMN, columnKey, formatCell } from "./rows.js";
import { areaOf, candidates, explain, faceAt, planeFaces, sameWays, trianglesOf, wayOf } from "./measure.js";
import { createPropsPanel } from "./props-panel.js";
import { createPopOut } from "./pop-out.js";
import { createBrowserCache } from "./browser-cache.js";
import { STANDARD_MALLS } from "./standard-malls.js";
import { checkRules, failuresOf, filledRule, keptRules, newRuleId, withoutGlobal } from "./check.js";

const query = new URLSearchParams(location.search);
const lang = query.get("lang") === "en" ? "en" : "sv";
document.documentElement.lang = lang;
const t = (sv, en) => (lang === "en" ? en : sv);
/** The app and its version, for the files the page writes out: "made with". */
const MADE_WITH = query.get("version") ? `Modellvisaren ${query.get("version")}` : "Modellvisaren";

const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const LIT = "#f59e0b";
const CHECKED = "#16a34a";
const SPACES = classKey("IfcSpace");
/** The choice that is no class: every class at once, the whole building. No class's key is this. */
const WHOLE = "*";
/** What the key of a mall in the list begins with, before its name. No class's key does. */
const MALL = "mall:";
/** The tab of the model check (check.js), the global filter and a rule, as the filter panel edits them. */
const CHECK = "check:";
const GLOBAL = "global:";
const RULE = "rule:";
const FAIL = "#dc2626";
const STATE_KEY = "modellvisaren.sheet.state";

const app = document.getElementById("app");
app.dataset.theme = query.get("theme") === "light" ? "light" : "dark";
// In a plain browser the page is a take-off: the model with the picked element's
// properties beside it, the table under both (sheet.css .sp-qto). In the app the views stand side by side,
// as the app's own pane buttons expect; `?layout=app` gives a browser that layout too (the canary checks it there).
const takeOff = !webview && query.get("layout") !== "app";
// `?embed`: the page inside another web page of the same origin (a project portal's iframe), which opens the models:
// it sends `open` messages carrying a viewer source (`source`: url, fragments, cacheKey, as the library's open takes)
// through window.viewer.receive and hears the page on the frame window's "viewer" event. No Öppna IFC, Stäng or drop
// of IFC files here, and no models of the person's own opened again; malls, filters and layouts are kept as before.
const embedded = !webview && query.has("embed");
app.classList.toggle("sp-qto", takeOff);
app.classList.toggle("sp-embed", embedded);
app.innerHTML = `
  <section class="sp-pane sp-sheet" style="flex-grow:34">
    <div class="sp-bar">
      <button type="button" class="sp-fit">${t("Hela bladet", "Whole sheet")}</button>
      <span class="sp-sheet-info"></span>
    </div>
    <div class="sp-fill" id="sheet"></div>
  </section>
  <div class="sp-split" data-split="0"></div>
  <section class="sp-pane sp-model" style="flex-grow:26">
    <div class="sp-fill" id="viewer"></div>
    <div class="sp-measure-box">
      <div class="sp-model-actions">
      <button type="button" class="sp-measure-open" title="${t("Mät ytor på ett element: klicka en yta så tänds den och summeras. Jämför med elementets egen area (BIP.Area) för att se vad den betyder.", "Measure faces on an element: click a face and it is lit and summed. Compare with the element's own area (BIP.Area) to see what it means.")}">${t("Mät yta", "Measure faces")}</button>
      ${webview ? "" : `<button type="button" class="sp-popout-toggle"></button>`}
      </div>
      <div class="sp-measure" hidden></div>
    </div>
    ${takeOff ? `<section class="sp-props" hidden></section>` : ""}
    <div class="sp-hint sp-model-hint">${webview || embedded
      ? (embedded ? t("Välj modeller att öppna.", "Choose models to open.") : t("Öppna en IFC-modell.", "Open an IFC model."))
      : t("Öppna en eller flera IFC-modeller med Öppna IFC…, eller dra hit filerna.", "Open one or more IFC models with Open IFC…, or drag the files here.")}</div>
  </section>
  <div class="sp-split" data-split="1"></div>
  <section class="sp-pane sp-table" style="flex-grow:40">
    <div class="sp-modes" role="tablist">
      <button type="button" class="sp-mode" data-mode="qto" role="tab" title="${t("Mängdavtagning: tabeller, mallar och export", "Quantity take-off: tables, templates and export")}">QTO</button>
      <button type="button" class="sp-mode" data-mode="check" role="tab" title="${t("Modellkontroll: en regel i taget, bristerna isolerade i 3D", "Model check: one rule at a time, the failures isolated in 3D")}">Model check</button>
    </div>
    <div class="sp-tabs" role="tablist" hidden></div>
    <div class="sp-bar">
      ${webview || embedded ? "" : `<button type="button" class="sp-ifc-open" title="${t("Öppna en eller flera IFC-filer. De läggs till de som redan är öppna; filerna kan också dras hit.", "Open one or more IFC files. They are added to those already open; the files can be dragged here too.")}">${t("Öppna IFC…", "Open IFC…")}</button>
      <input type="file" class="sp-ifc-file" accept=".ifc" multiple hidden />
      <button type="button" class="sp-ifc-close" title="${t("Stäng alla modeller", "Close every model")}" disabled>${t("Stäng", "Close")}</button>`}
      <button type="button" class="sp-models-open" hidden title="${t("Modellerna som är öppna: slå på och av var och en i 3D", "The models open: turn each on and off in 3D")}"></button>
      <select class="sp-class" title="${t("IFC-klass", "IFC class")}"></select>
      <button type="button" class="sp-filter-open" hidden title="${t("Filter: vilka element som är tabellens rader. Bygg det med knappar eller dra hit egenskaper; det sparas för klassen, eller mallen", "Filter: which elements are the table's rows. Build it with buttons or drag properties here; it is kept for the class, or the template")}">${t("Filter", "Filter")}</button>
      <button type="button" class="sp-global-open" title="${t("Globalt filter: det som det väljer döljs överallt - i varje tabell, mall och kontroll, och i 3D (t.ex. BIP · OP_Skuggobjekt = Yes)", "Global filter: what it selects is hidden everywhere - in every table, template and check, and in 3D (e.g. BIP · OP_Skuggobjekt = Yes)")}">${t("Globalt filter", "Global filter")}</button>
      <label class="sp-only"><input type="checkbox" class="sp-only-box" checked /> <span class="sp-only-text"></span></label>
      <span class="sp-count"></span>
      <span class="sp-grow"></span>
      <span class="sp-table-tools"></span>
      <span class="sp-saved" hidden><span class="sp-saved-text"></span><button type="button" class="sp-reveal" hidden>${t("Visa i mappen", "Show in folder")}</button></span>
      <span class="sp-mall-note" hidden></span>
      <span class="sp-note" hidden></span>
      <button type="button" class="sp-mall-save tb-primary" hidden title="${t("Spara mallen som tabellen är uppställd nu - filtret, kolumnerna, grupperingen och formaten", "Save the template as the table is set up now - its filter, columns, grouping and formats")}">${t("Spara mall", "Save template")}</button>
      <button type="button" class="sp-mall-remove" hidden title="${t("Ta bort mallen ur listan", "Remove the template from the list")}">${t("Ta bort mall", "Remove template")}</button>
      <button type="button" class="sp-lookup-open" title="${t("Uppslagstabeller: slå upp ett värde i modellen (t.ex. BIP · BSABe) i bipkoder.se eller en egen tabell (BSAB …) och få kolumner med vad det betyder, först i tabellen", "Lookup tables: look a value of the model (e.g. BIP · BSABe) up in bipkoder.se or a table of your own (BSAB …) and get columns with what it means, first in the table")}">${t("Uppslag", "Lookups")}</button>
      <input type="file" class="sp-lookup-file" accept=".xlsx" hidden />
      <button type="button" class="sp-mall-open" title="${t("Öppna en eller flera mallar (Template *.xlsx, eller en tabell som exporterats härifrån): tabellen ställs upp som den säger - frågan, kolumnerna, grupperingen och formaten - och följer med när den exporteras. Varje mall blir en flik och finns kvar för nästa modell.", "Open one or more templates (Template *.xlsx, or a table exported from here): the table is set up as it says - the query, the columns, the grouping and the formats - and they go with it when it is exported. Every template becomes a tab and stays for the next model.")}">${t("Mall…", "Template…")}</button>
      <input type="file" class="sp-mall-file" accept=".xlsx,.ito" multiple hidden />
      <select class="sp-export" title="${t("Skriv ut tabellen som den är uppställd (kolumner och gruppering), eller dess mall: frågan och kolumnernas typ och IfcCSV-attribut, utan värden, som tabellen byggs ur en IFC-fil med", "Write the table out as it is set up (columns and grouping), or its template: the query and the columns' types and IfcCSV attributes, without values, which the table is made from an IFC file with")}">
        <option value="">${t("Exportera…", "Export…")}</option>
        <optgroup label="${t("Tabellen, med värden", "The table, with its values")}">
          <option value="xlsx">Excel (.xlsx)</option>
          <option value="csv">CSV (.csv)</option>
        </optgroup>
        <optgroup label="${t("Tabellens mall, utan värden", "The table's template, without values")}">
          <option value="mall">${t("Mall (.xlsx)", "Template (.xlsx)")}</option>
        </optgroup>
      </select>
    </div>
    <div class="sp-check" hidden></div>
    <div class="sp-filter" hidden>
      <div class="sp-filter-head"><span class="sp-filter-title"></span><span class="sp-grow"></span><button type="button" class="sp-filter-shut" title="${t("Stäng", "Close")}">×</button></div>
      <div class="sp-fb-wrap"><div class="sp-fb"></div><button type="button" class="sp-filter-apply" title="${t("Använd filtret på tabellen", "Apply the filter to the table")}">${t("Använd", "Apply")}</button></div>
      <div class="sp-filter-ways" hidden></div>
      <label class="sp-filter-label">${t("Frågan (IfcOpenShells selector, som mallens B1)", "The query (IfcOpenShell's selector, as the template's B1)")}</label>
      <textarea class="sp-filter-text" rows="2" spellcheck="false"></textarea>
      <div class="sp-filter-actions"><span class="sp-filter-error"></span><span class="sp-grow"></span><button type="button" class="sp-filter-save" hidden title="${t("Spara det globala filtret: för alla i projektet, eller bara för dig", "Save the global filter: for everyone in the project, or just for you")}">${t("Spara…", "Save…")}</button><button type="button" class="sp-filter-clear" hidden title="${t("Ta bort klassens filter: alla dess element igen", "Take the class's filter away: all its elements again")}">${t("Rensa filter", "Clear filter")}</button></div>
    </div>
    <div class="sp-save-ask" hidden>
      <strong>${t("Spara det globala filtret", "Save the global filter")}</strong>
      <span class="sp-save-who"></span>
      <div class="sp-save-buttons">
        <button type="button" class="sp-save-all">${t("Ja, för alla i projektet", "Yes, for everyone in the project")}</button>
        <button type="button" class="sp-save-me">${t("Bara för mig", "Just for me")}</button>
        <button type="button" class="sp-save-cancel">${t("Avbryt", "Cancel")}</button>
      </div>
    </div>
    <div class="sp-bar sp-pickbar" hidden>
      <span class="sp-pick"></span>
      <span class="sp-grow"></span>
      <button type="button" class="sp-clear">${t("Rensa", "Clear")}</button>
    </div>
    <div class="sp-fill" id="table"></div>
  </section>`;
const modelPane = app.querySelector(".sp-model");
/** The panes that go out into a window of their own together (pop-out.js): the model and, beside it, the properties. */
const popPanes = [modelPane, app.querySelector(".sp-props")].filter(Boolean);
/** One of the page's elements; the popped-out panes' too while they are in a window of their own. */
const $ = (selector) => app.querySelector(selector)
  ?? popPanes.map((pane) => (pane.matches(selector) ? pane : pane.querySelector(selector))).find(Boolean) ?? null;

// ------------------------------------------------------------------- state

/**
 * What is kept between sessions: by the app (a `state` message), or by
 * localStorage in the bench. `malls`: the malls opened in the table, by their
 * key in the list (MALL + name), each as readMall gave it - kept, so that one
 * set up once is there for every model after.
 */
/**
 * What every installation starts with (user, 2026-12-02): the standard malls
 * (standard-malls.js) as tabs, and the shadow objects
 * hidden by the global filter. Each can be changed or taken away; a standard
 * mall taken away is there to add again under + Mall.
 */
const DEFAULT_GLOBAL_FILTER = 'BIP.OP_Skuggobjekt = "Yes"';
const standardMalls = () => Object.fromEntries(STANDARD_MALLS.map((mall) => [`${MALL}${mall.name}`, structuredClone(mall)]));
let kept = {
  class: null, onlySheet: true, checked: [], layouts: {}, split: null, malls: standardMalls(), standardMalls: true,
  lookups: defaultLookups(), rules: keptRules(undefined), globalFilter: DEFAULT_GLOBAL_FILTER, places: keptPlaces(undefined),
};

/**
 * Plats (table.js): the columns, by name, that say where an element is, and
 * whether the table groups on them - at first Husdel, Våning and
 * OP_Ombyggnadsdel, on (user, 2026-12-03).
 */
function keptPlaces(value) {
  const names = Array.isArray(value?.names) ? value.names.filter((name) => typeof name === "string") : ["Husdel", "Våning", "OP_Ombyggnadsdel"];
  return { names, on: value?.on !== false };
}

/**
 * The lookups kept (lookup.js) as they can be used: those whole, and
 * bipkoder.se among them - first, where it was not kept at all.
 */
function keptLookups(value) {
  const list = Array.isArray(value) ? value.filter(isLookup) : [];
  return list.some((one) => one.builtin === "bip") ? list : [...defaultLookups(), ...list];
}
/**
 * The project's own global filter, as the app gives it in a `project` message:
 * `{ globalFilter, mayShare, by }` (null till then, and out of a project).
 */
let projectFilter = null;
/** The query being saved for everyone in the project, till the app says it is: null when none is. */
let sharing = null;
let checked = new Set();
/** Hidden with the eye: for this session only, like a filter. */
let hidden = new Set();
/**
 * The page's work in flight that nobody awaits (a class read, the rows applied, the model shown, ...).
 * The bench's idle() waits for it and for the viewer's own (viewer.debug.settled), so a check waits for what
 * a click started rather than a guessed number of ms.
 */
const working = new Set();
function busy(promise) {
  working.add(promise);
  promise.then(() => working.delete(promise), () => working.delete(promise));
  return promise;
}

let saveTimer = 0;
/** While a save waits for its timer: what it resolves (busy). */
let savePending = null;
let saveWritten = () => {};
function save() {
  clearTimeout(saveTimer);
  // Until it is written, the bench's idle() waits for it too.
  savePending ??= busy(new Promise((done) => {
    saveWritten = done;
  }));
  saveTimer = setTimeout(() => {
    savePending = null;
    saveWritten();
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
  // A mall is kept without what was said of a Solibri template it came from (user, 2026-12-03: "strunta i solibrireservationer").
  const malls = Object.fromEntries(Object.entries(value.malls ?? {}).map(([key, { notes, ...mall }]) => [key, mall]));
  kept = { ...kept, ...value, layouts: { ...(value.layouts ?? {}) }, malls, lookups: keptLookups(value.lookups), rules: keptRules(value.rules), globalFilter: typeof value.globalFilter === "string" ? value.globalFilter : DEFAULT_GLOBAL_FILTER, places: keptPlaces(value.places) };
  // globalFilterOwn: the global filter is the person's own, not the project's. Kept before there was a project
  // filter: own when it is not the default.
  if (typeof value.globalFilterOwn !== "boolean") {
    kept.globalFilterOwn = typeof value.globalFilter === "string" && value.globalFilter !== DEFAULT_GLOBAL_FILTER;
  }
  if (value.standardMalls !== true) {
    // Kept before there were standard malls: they are added, beside the person's own (which win on a name).
    kept.malls = { ...standardMalls(), ...kept.malls };
    kept.standardMalls = true;
  }
  // A BSAB table kept before there were lookups: it is opened again in Uppslag, as any other table.
  delete kept.bsab;
  checked = new Set(Array.isArray(kept.checked) ? kept.checked : []);
  $(".sp-only-box").checked = kept.onlySheet !== false;
  applyQtoSplit();
  renderTabs();
  table.setClassifications(kept.classify ?? {});
  table.setPlaces(kept.places);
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
/**
 * Out of the app, an IFC opened from the disk is kept converted in the browser
 * (browser-cache.js) and opened again by itself when the page is (LOCAL_KEY):
 * no new conversion on a reload. What the app (or the bench's ?model=) offers
 * is the app's cache, as before.
 */
const browserCache = webview ? null : createBrowserCache();
const LOCAL_KEY = "modellvisaren.sheet.models";
const modelCache = browserCache ? {
  get: (key) => (offered.has(key) ? appCache.get(key) : browserCache.get(key)),
  put: (key, bytes) => (offered.has(key) ? appCache.put(key, bytes) : browserCache.put(key, bytes)),
  drop: (key) => (offered.has(key) ? undefined : browserCache.drop(key)),
} : appCache;
/** The IFCs opened from the disk, `[{ key, name }]`, as kept for the next time the page opens. */
function localModels() {
  try {
    const list = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((one) => one && typeof one.key === "string") : [];
  } catch {
    return [];
  }
}
/** The cache key of each IFC opened from the disk, by its model id, so that the one removed is forgotten too. */
const localKeys = new Map();
function keepLocalModels(list) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
  } catch {
    // No storage: nothing is opened again.
  }
}

const viewer = createViewer(document.getElementById("viewer"), {
  assets: "./",
  lang,
  theme: app.dataset.theme,
  cache: modelCache,
  // The page colours what is lit and what is checked itself.
  drawSelection: false,
  progress: !webview,
  // The Box and "Snittbox runt" turn to the element's own heading: a slanted wall gets a box along it.
  boxOrient: "auto",
});

// ------------------------------------------------------------ the model in its own window

/** The model's pane out in a window of its own, for a second screen, and back (pop-out.js). Not in the app. */
const popOut = webview ? null : createPopOut({
  panes: popPanes,
  theme: app.dataset.theme,
  lang: lang === "en" ? "en" : "sv",
  title: t("Modellvisaren - modell", "Modellvisaren - model"),
  viewer,
  onChange: (out) => {
    app.classList.toggle("sp-popped", out);
    showPopOut();
    // The host page (?embed) hears it too: what it lays over the model pane would cover the table while the pane is out.
    post({ type: "popped", out });
  },
});
function showPopOut() {
  const button = $(".sp-popout-toggle");
  if (!button || !popOut) {
    return;
  }
  button.textContent = popOut.out ? t("Tillbaka", "Dock") : t("Eget fönster", "Own window");
  button.title = popOut.out
    ? t("Lägg tillbaka modellen i sidan", "Put the model back in the page")
    : t("Visa modellen och egenskaperna i ett eget fönster, t.ex. på en andra skärm. Tabellen och modellen hänger ihop som förut.", "Show the model and the properties in a window of their own, e.g. on a second screen. The table and the model stay linked as before.");
}
showPopOut();
$(".sp-popout-toggle")?.addEventListener("click", () => {
  if (popOut && !popOut.toggle()) {
    window.alert(t("Webbläsaren stoppade fönstret. Tillåt popup-fönster för sidan och försök igen.", "The browser blocked the window. Allow pop-ups for the page and try again."));
  }
});

const sheet = createSheetView(document.getElementById("sheet"), {
  assets: "./pdfjs/",
  onPick: (guid) => pickOne(guid, "sheet"),
  onError: (error) => post({ type: "failed", message: String(error?.message ?? error) }),
});

const table = createTable(document.getElementById("table"), {
  t,
  // Färga, the search and the gear stand in the table pane's own bar: the table has no bar of its own (user, 2026-11-16).
  toolbar: $(".sp-table-tools"),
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
    hideRows(guids, off);
  },
  // Klassificera (table.js classifyRows): kept for every table, as a column is the same in each.
  onPlaces(places) {
    kept.places = keptPlaces(places);
    save();
    describe();
  },
  onClassify(classify) {
    kept.classify = classify;
    save();
    describe();
  },
  onLayout(layout) {
    if (current.key) {
      kept.layouts[current.key] = layout;
      save();
    }
    props?.refresh({ shown: table.shownKeys, known: table.knownKeys });
  },
  // Färga: the table's groups, each in its colour, under what is lit and checked.
  onColours(list) {
    groupColours = list ?? [];
    applyStates({ model: false });
  },
  // A property dragged from the properties panel that the table has no column for.
  onMissing(key) {
    note(t(`Tabellen har ingen kolumn ${nameOfKey(key)}: välj en klass som har den, eller Hela byggnaden.`,
      `The table has no column ${nameOfKey(key)}: choose a class that has it, or the whole building.`));
  },
});
table.setPlaces(kept.places);
/** The picked element's properties, to drag onto the table (props-panel.js); in a plain browser only. */
const props = !takeOff ? null : createPropsPanel($(".sp-props"), {
  t,
  onAdd(key) {
    if (!table.addColumn(key)) {
      note(t(`Tabellen har ingen kolumn ${nameOfKey(key)}: välj en klass som har den, eller Hela byggnaden.`,
        `The table has no column ${nameOfKey(key)}: choose a class that has it, or the whole building.`));
    }
  },
});
/** The element the model last gave its properties for, read again only when another is picked. */
let pickedItem = null;
/** A column key's name as people say it: "Set.Name". */
function nameOfKey(key) {
  const column = current.columns?.find((c) => c.key === key) ?? propsColumns.find((c) => c.key === key);
  return column ? `${column.group}.${column.name}` : key;
}
let propsColumns = [];
/** Shows the element `guid` in the properties panel: from its row in the table, else from what the model gave. */
function showProps(guid) {
  if (!props) {
    return;
  }
  if (!guid) {
    props.clear();
    return;
  }
  let columns = current.columns ?? [];
  let row = current.byGuid.get(guid);
  if (pickedItem?.guid === guid) {
    // What the model gave holds every set of the element; the table's row only what its class's columns are.
    const classNames = new Map(viewer.getClasses().map((c) => [c.key, c.name]));
    const own = buildTable([pickedItem], { classes: classNames, lookups: kept.lookups });
    if (!row || own.columns.length > columns.length) {
      columns = own.columns;
      row = own.rows[0];
    }
  }
  if (!row) {
    props.clear();
    return;
  }
  // With several models open the element says which it is in, to be dragged to a filter as the table's Modell column is.
  const fileKey = columnKey(ATTRIBUTES, FILE_COLUMN);
  if (viewer.getModels().length > 1 && row.file && !columns.some((c) => c.key === fileKey)) {
    columns = [...columns, { key: fileKey, group: ATTRIBUTES, name: FILE_COLUMN }];
    row = { ...row, values: { ...row.values, [fileKey]: [...new Set(row.files ?? [row.file])].join(", ") } };
  }
  propsColumns = columns;
  const value = (name) => row.values[columns.find((c) => c.group === "Attribut" && c.name === name)?.key];
  props.show({
    title: value("Name") ?? guid,
    subtitle: [value("Klass") ?? row.category, value("Typ"), row.file].filter(Boolean).join(" · "),
    columns,
    values: row.values,
    shown: table.shownKeys,
    known: table.knownKeys,
  });
}
let noteTimer = 0;
/** A word for a moment in the table's bar: what a drop could not do. */
function note(text) {
  const span = $(".sp-note");
  span.textContent = text;
  span.hidden = false;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    span.hidden = true;
  }, 6000);
}
/** The table's groups in their colours (`onColours`), `[{ guids, colour }]`; empty when Färga is off. */
let groupColours = [];

// ------------------------------------------------------------ what is shown

/** The sheets the app holds, the one on screen and what it draws. */
let sheets = [];
let sheetId = null;
let sheetInfo = null;
/**
 * What the table is of: a class (its key and name) or the whole building (the
 * key WHOLE, a name for the files it is written to, and its `classes`), what
 * one row of it is called (`unit`), how many elements it had when it was read
 * (`count`), and every row of it.
 */
const NOTHING = () => ({ key: null, name: "", unit: "", count: 0, classes: null, rows: [], byGuid: new Map(), mall: null, check: null, globalLeft: 0, globalError: null });
let current = NOTHING();
let reading = 0;
/** What `viewer.readClass` gave, by class, for the models open (`models`: their ids): read once while they are. */
let readCache = { models: "", items: new Map() };
/** What is lit: `{ column, value, guids, guid }`, or null. */
let pick = null;
/** Where it was picked: "table", "sheet" or "model". Isolera follows a pick, but not one clicked in the model (applyStates). */
let pickFrom = null;
/** The views the app has open (`panes`). The sheet's also needs a sheet to show. */
let shown = { sheet: true, model: true, table: true };

/**
 * Whether the open sheet draws the row under its ElementId. Not a row of a
 * model the sheet's ids do not mean (`foreign`): the number is the same, the
 * element another.
 */
const drawnOnSheet = (row) => Boolean(sheetInfo && row.elementId && sheet.draws(row.elementId)
  && row.models.some((model) => !foreign.has(model)));
/** On the sheet: drawn by it, or laid on it from the model. */
const onSheet = (row) => drawnOnSheet(row) || placed.has(row.guid);

// ------------------------------------------------- the model on the sheet

/** The open sheet's views fitted to the model: `[{ id, clip, fit, band }]`. None until a sheet and a model are both in. */
let fits = [];
/** Per model, every element's ElementId (its Tag, digits) -> GlobalId; and the models they were read for. */
let tags = new Map();
let tagsFor = null;
/** The open models whose ElementIds the sheet does not mean (fit.js `foreignModels`): another Revit file's. */
let foreign = new Set();
/** The rows of the class the sheet does not draw but a fitted view holds: GlobalId -> `{ fill, edge, box }` on the sheet. */
let placed = new Map();
let fitting = 0;
let placing = 0;
/** As many elements of a view as this are enough to fit it. */
const FIT_SAMPLE = 500;
/** Up to this many rows are laid as their real footprint; the rest of a larger class as their boxes. */
const FOOTPRINTS = 1500;

/**
 * Fits the open sheet's views to the open models, from the elements the sheet
 * draws: each a pair of where it is drawn and where it stands (fit.js).
 */
async function fitSheet() {
  const mine = ++fitting;
  fits = [];
  foreign = new Set();
  // Not while a model is on its way in: the viewer is still putting it up, and a read of it
  // then left the open standing at its last step (seen in the bench). Its `opened` fits again.
  if (!sheetInfo || opening > 0 || viewer.getModels().length === 0) {
    return;
  }
  const signature = viewer.getModels().map((m) => m.id).join(",");
  if (tagsFor !== signature) {
    const read = await viewer.readAttributes(["Tag"]);
    if (mine !== fitting) {
      return;
    }
    tags = new Map();
    for (const { guid, model, values } of read) {
      const tag = values.Tag?.trim();
      if (tag && /^\d+$/.test(tag)) {
        const own = tags.get(model) ?? new Map();
        if (!own.has(tag)) {
          own.set(tag, guid);
        }
        tags.set(model, own);
      }
    }
    tagsFor = signature;
  }
  const { elements, views } = sheet.drawn;
  const found = [];
  const tallies = [];
  for (const view of views.values()) {
    if (!view.clip) {
      // The sheet's own region (the title block, the legend): no view of the model.
      continue;
    }
    // Only what this view alone draws: an element drawn in two views has one box around both.
    const own = [...elements.values()].filter((e) => e.views.length === 1 && e.views[0] === view.id);
    // Each model by itself: the sheet's ids are one Revit file's, and the models are never pooled (fit.js).
    const candidates = [];
    for (const [model, ids] of tags) {
      let theirs = own.filter((e) => ids.has(e.id));
      if (theirs.length === 0) {
        continue;
      }
      if (theirs.length > FIT_SAMPLE) {
        const step = theirs.length / FIT_SAMPLE;
        theirs = Array.from({ length: FIT_SAMPLE }, (_, i) => theirs[Math.floor(i * step)]);
      }
      const boxes = await viewer.boxesOfGuids(theirs.map((e) => ids.get(e.id)));
      if (mine !== fitting) {
        return;
      }
      const pairs = [];
      for (const e of theirs) {
        const box = boxes.get(ids.get(e.id));
        if (box) {
          pairs.push({
            sheet: [(e.box[0] + e.box[2]) / 2, (e.box[1] + e.box[3]) / 2],
            model: plan([(box.min[0] + box.max[0]) / 2, 0, (box.min[2] + box.max[2]) / 2]),
            box,
          });
        }
      }
      candidates.push({ model, pairs });
    }
    const fitted = fitModels(candidates);
    if (!fitted) {
      continue;
    }
    tallies.push(fitted.tallies);
    // The storey the view shows: the heights of the elements that landed where they are drawn.
    found.push({ id: view.id, clip: view.clip, fit: fitted.fit, band: heightBand(fitted.agreeing.map((pair) => pair.box)), model: fitted.model });
  }
  fits = found;
  foreign = foreignModels(tallies);
}

/** Lays the rows of the class the sheet does not draw on it, where a fitted view holds them. */
async function placeRows() {
  const mine = ++placing;
  placed = new Map();
  if (fits.length === 0 || !current.key) {
    return;
  }
  const rows = current.rows.filter((row) => !drawnOnSheet(row));
  const boxes = await viewer.boxesOfGuids(rows.map((row) => row.guid));
  if (mine !== placing) {
    return;
  }
  const held = [];
  for (const row of rows) {
    const box = boxes.get(row.guid);
    const view = box ? fits.find((v) => inView(box, v.fit, v.band, v.clip)) : null;
    if (view) {
      held.push({ guid: row.guid, box, fit: view.fit });
    }
  }
  const next = new Map();
  for (let at = 0; at < held.length; at += 100) {
    const batch = held.slice(at, at + 100);
    const triangles = at < FOOTPRINTS ? await viewer.trianglesOfGuids(batch.map((h) => h.guid)) : new Map();
    if (mine !== placing) {
      return;
    }
    for (const { guid, box, fit } of batch) {
      const mesh = triangles.get(guid);
      next.set(guid, mesh ? footprint(mesh, fit, box) : boxOutline(box, fit));
    }
  }
  placed = next;
}

/** The sheet or the models changed: fit again, lay the rows again, and show it. */
async function refit() {
  await fitSheet();
  await placeRows();
  describeSheet();
  await applyRows();
}

function describeSheet() {
  if (!sheetInfo) {
    return;
  }
  const info = $(".sp-sheet-info");
  info.textContent = sheetInfo.marked === 0
    ? t("inga ElementId i ritningen", "no ElementIds in the sheet")
    : t(`${sheetInfo.elements} element med ElementId`, `${sheetInfo.elements} elements with ElementIds`);
  // How the sheet lies on the model is said on hover, not in the line: it is the page's own
  // working, and written out it was in the way (user, 2026-11-10).
  const worst = fits.length > 0 ? Math.max(...fits.map((v) => v.fit.residual)) : 0;
  info.title = viewer.getModels().length === 0 || sheetInfo.marked === 0 ? ""
    : fits.length > 0
      ? t(`Ritningen är inpassad mot modellen (±${Math.round(worst * 100)} cm), ur de element den ritar. Det den inte ritar under ett elements id läggs in från modellen, streckat.`,
        `The sheet is fitted to the model (±${Math.round(worst * 100)} cm), from the elements it draws. What it does not draw under an element's id is laid on it from the model, dashed.`)
      : t("Ingen vy på ritningen kunde passas mot modellen: bara det ritningen själv ritar visas på den.",
        "No view of the sheet could be fitted to the model: only what the sheet itself draws is shown on it.");
}
const onlySheet = () => $(".sp-only-box").checked && Boolean(sheetInfo);

/** The table's rows: every element of the class, or only those the open sheet draws. */
const listed = () => (onlySheet() ? current.rows.filter(onSheet) : current.rows);

/**
 * What the table can be of: the whole building first - every class at once,
 * where the models have more than one - and then each class, the largest
 * first. `[{ key, name, count, classes? }]`.
 */
function choices() {
  const classes = viewer.getClasses();
  const whole = classes.length > 1
    ? [{ key: WHOLE, name: t("Hela byggnaden", "The whole building"), count: classes.reduce((sum, c) => sum + c.count, 0), classes }]
    : [];
  // The malls kept, each of the classes its query asks for: what it counts is how many elements those have.
  const malls = classes.length === 0 ? [] : Object.entries(kept.malls ?? {}).map(([key, mall]) => {
    let asked = [];
    try {
      const { keys } = classesOf(readQuery(mall.query), classes);
      asked = classes.filter((c) => keys.has(c.key));
    } catch {
      // Read when it was opened; a query that no longer reads gives an empty table, which says why.
    }
    return { key, name: mall.name, count: asked.reduce((sum, c) => sum + c.count, 0), classes: asked, mall };
  }).sort((a, b) => a.name.localeCompare(b.name, "sv"));
  // The model check: every class, its rules over them (check.js). A tab, not a choice of the list.
  const check = classes.length === 0 ? [] : [{ key: CHECK, name: t("Modellkontroll", "Model check"), count: classes.reduce((sum, c) => sum + c.count, 0), classes, check: true }];
  return [...whole, ...classes, ...malls, ...check];
}

function refreshClasses() {
  const classes = choices();
  const select = $(".sp-class");
  const wanted = current.key ?? kept.class;
  const option = (c) => `<option value="${escapeHtml(c.key)}">${escapeHtml(c.name)} (${c.count})</option>`;
  // With a model open the table is never of nothing (user, 2026-11-11): the list has no "choose", and what
  // was last chosen - or, with nothing chosen yet or a class the models no longer have, the first of the list,
  // the whole building - is read at once.
  const malls = classes.filter((c) => c.mall);
  select.innerHTML = (classes.length === 0 ? `<option value="">${t("Välj IFC-klass…", "Choose IFC class…")}</option>` : "")
    + classes.filter((c) => !c.mall && !c.check).map(option).join("")
    + (malls.length > 0 ? `<optgroup label="${t("Mallar", "Templates")}">${malls.map(option).join("")}</optgroup>` : "");
  select.disabled = classes.length === 0;
  $(".sp-model-hint").hidden = viewer.getModels().length > 0 || opening > 0;
  if ($(".sp-ifc-close")) {
    $(".sp-ifc-close").disabled = viewer.getModels().length === 0 && opening === 0;
  }
  refreshModelsButton();
  const found = classes.find((c) => c.key === wanted) ?? classes[0];
  select.value = found ? found.key : "";
  if (found && (found.key !== current.key || found.count !== current.count)) {
    void busy(readClass(found));
  } else if (!found && current.key) {
    current = NOTHING();
    table.setData({ columns: [], rows: [], emptyText: emptyText() });
    void busy(applyRows());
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
  if (current.check) {
    const on = current.check.results.length;
    return on === 0
      ? t("Ingen regel är på: lägg till eller slå på en regel ovan.", "No rule is on: add or turn on a rule above.")
      : t(`Inga brister: alla ${current.check.drawn.length} kontrollerade element klarar ${current.check.rule ? "regeln" : "reglerna"}.`, `No failures: all ${current.check.drawn.length} elements checked pass ${current.check.rule ? "the rule" : "the rules"}.`);
  }
  if (current.problem) {
    return t(`Mallens fråga kan inte följas här: ${current.problem}`, `The template's query cannot be followed here: ${current.problem}`);
  }
  if (current.mall && current.rows.length === 0) {
    return t(`Mallens fråga väljer inga av modellens element: ${current.mall.query}`, `The template's query selects none of the model's elements: ${current.mall.query}`);
  }
  if (onlySheet() && current.rows.length > 0) {
    return sheetInfo.marked === 0
      ? t("Ritningen har inga ElementId: den är inte exporterad från Revit med id:n, eller har gått genom ett annat program. Avmarkera rutan för att se alla.",
        "The sheet has no ElementIds: it was not exported from Revit with ids, or has been through another program. Untick the box to see all.")
      : current.key === WHOLE
        ? t("Ritningen ritar inget av modellens element. Avmarkera rutan för att se alla.", "The sheet draws none of the model's elements. Untick the box to see all.")
        : t(`Ritningen ritar ingen ${current.name}. Avmarkera rutan för att se alla.`, `The sheet draws no ${current.name}. Untick the box to see all.`);
  }
  return t("Klassen har inga element.", "The class has no elements.");
}

/**
 * Reads what was chosen (`choices`) into the table: a class, or the whole
 * building - every class in turn, each row then saying which class it is of.
 * A class at a time and not all the elements at once: what is read of a class
 * is let go of when its rows are made.
 */
async function readClass(found) {
  const mine = ++reading;
  const whole = found.key === WHOLE;
  const mall = found.mall ?? null;
  const checking = Boolean(found.check);
  // Of several classes: the whole building, what a mall's query asks for, or the model check. Every row then says its class.
  const several = whole || Boolean(mall) || checking;
  current = {
    ...NOTHING(),
    key: found.key,
    // The whole building is no class: a name for the files and the sheet it is written to, and for one row of it.
    // A mall's table is called what the mall is.
    name: mall ? mall.name : whole ? t("Alla klasser", "All classes") : found.name,
    unit: several ? t("element", "elements") : found.name,
    count: found.count,
    classes: several ? found.classes.map((c) => c.name) : null,
    mall,
  };
  kept.class = found.key;
  if (!checking) {
    // The QTO mode goes back to this tab, a mall's or a class's.
    kept.lastQto = found.key;
  }
  if (!mall && !checking) {
    // The tab of the classes goes back to this one.
    kept.lastClass = found.key;
  }
  save();
  pick = null;
  $(".sp-saved").hidden = true;
  showMallNote(null);
  $(".sp-count").textContent = t("läser …", "reading …");
  const classNames = new Map(viewer.getClasses().map((c) => [c.key, c.name]));
  const builder = tableBuilder({ classes: several ? classNames : null, lookups: kept.lookups });
  let before = 0;
  // What was read of a class is kept while the same models are open: another tab of the same classes (the whole
  // building, the model check, a mall) is made from it at once, not read again (user, 2026-11-19: "tog skitlång tid").
  const models = viewer.getModels().map((model) => model.id).join(",");
  if (readCache.models !== models) {
    readCache = { models, items: new Map() };
  }
  for (const one of several ? found.classes : [found]) {
    // Kept only for as many elements as the class has now: a model still coming in adds to it (sheet-several-models).
    const cachedRead = readCache.items.get(one.key);
    let items = cachedRead && cachedRead.count === one.count ? cachedRead.items : null;
    if (!items) {
      items = await viewer.readClass(one.key, {
        progress: (done) => {
          if (mine === reading) {
            $(".sp-count").textContent = t(`läser ${before + done} av ${found.count}`, `reading ${before + done} of ${found.count}`);
          }
        },
      });
      if (mine !== reading) {
        return;
      }
      readCache.items.set(one.key, { count: one.count, items });
    }
    if (mine !== reading) {
      return;
    }
    builder.add(items);
    before += one.count;
  }
  let built = builder.table();
  // The global filter first: what it selects is in no table, no mall and no check (check.js withoutGlobal).
  const globalCtx = contextOf(built.columns, { classNames });
  const global = withoutGlobal(kept.globalFilter, built.rows, globalCtx);
  built = { columns: built.columns, rows: global.rows };
  current.globalLeft = global.left;
  current.globalError = global.error;
  let layout = kept.layouts[found.key] ?? (whole ? wholeLayout(built.columns, built.rows) : undefined);
  if (checking) {
    current.check = { all: built.rows, drawn: [], columns: built.columns, ctx: globalCtx, results: [], rule: kept.checkRule ?? null, onlyFails: kept.checkOnlyFails !== false };
    await showCheck();
    return;
  }
  if (mall) {
    // The rows the mall's query selects, and its columns, types and formats over them (selector.js, mall.js).
    try {
      const ctx = globalCtx;
      const rows = selectRows(readQuery(mall.query), built.rows, ctx);
      const set = tableFromMall(mall, { columns: built.columns, rows }, ctx);
      built = { columns: set.columns, rows };
      layout = kept.layouts[found.key] ?? set.layout;
      showMallNote(set.missing);
    } catch (error) {
      current.problem = String(error?.message ?? error);
      built = { columns: built.columns, rows: [] };
    }
  } else if (kept.filters?.[found.key]) {
    // A class's own filter (the Filter button): the rows its query selects, the columns as the class has them.
    try {
      const ctx = contextOf(built.columns, { classNames });
      built = { columns: built.columns, rows: selectRows(readQuery(kept.filters[found.key]), built.rows, ctx) };
    } catch (error) {
      current.problem = String(error?.message ?? error);
      built = { columns: built.columns, rows: [] };
    }
  }
  current.rows = built.rows;
  current.columns = built.columns;
  current.byGuid = new Map(built.rows.map((row) => [row.guid, row]));
  // A room is only drawn when it is what the table is about: it hides the building otherwise (showModel).
  viewer.setShowSpaces(found.key === SPACES && roomsOfBox().length === 0);
  await placeRows();
  if (mine !== reading) {
    return;
  }
  table.setData({
    columns: built.columns,
    rows: listed(),
    unit: current.unit,
    // The whole building starts out grouped on its classes, and without the columns only some classes have (rows.js);
    // a mall's table as the mall says.
    layout,
    emptyText: emptyText(),
  });
  props?.refresh({ shown: table.shownKeys, known: table.knownKeys });
  await applyRows();
}

/** The rows changed (another class, another sheet, the box, the eye): the three views follow. */
async function applyRows() {
  const rows = listed();
  table.setRows(rows, emptyText());
  const visible = rows.filter((row) => !hidden.has(row.guid));
  sheet.setItems(visible.filter(onSheet).map((row) => ({
    key: row.guid,
    // The sheet's own outline only where its id means this row; else the outline laid from the model.
    elementId: drawnOnSheet(row) ? row.elementId : null,
    outline: placed.get(row.guid),
  })));
  describe();
  applyStates({ model: false });
  const guids = await showModel();
  // Another set of elements (another class, another sheet, the box): the camera goes to it.
  const key = `${current.key}|${onlySheet() ? sheetId : ""}`;
  // Not while the model's view is closed: it has no size to turn a camera in. It is turned when it opens (setPanes).
  if (key !== framed && guids && guids.length > 0 && shown.model) {
    framed = key;
    await viewer.frameGuids(guids);
  }
}
let framed = "";

/** The section tool's Box is on (the viewer's section-box event). */
let boxed = false;
/** The rooms the Box is around: what was lit last, held while nothing is, until the Box is off. */
let boxRooms = [];
const isRoom = (row) => Boolean(row) && (current.key === SPACES || classKey(row.category) === SPACES);

/** The rooms of what the Box is around now; none without a Box. */
function roomsOfBox() {
  if (!boxed) {
    boxRooms = [];
  } else if (pick) {
    boxRooms = pick.guids.filter((guid) => isRoom(current.byGuid.get(guid)));
  } else {
    boxRooms = boxRooms.filter((guid) => current.byGuid.has(guid));
  }
  return boxRooms;
}

/**
 * What the model draws: what the table lists and nothing else; with no class chosen, all of it.
 *
 * A Box around ROOMS is another view, and only theirs: a room is a solid that fills the box it is cut
 * to, so cut like a wall it shows nothing of what is in it. The rooms are drawn whole instead -
 * see-through, with dashed edges, whatever the Box cuts (setUncutGuids) - and not as elements; and where
 * the table is of rooms alone, the building around them is drawn, cut to the Box. Until the Box is off.
 * Returns the GlobalIds the table lists (null: everything).
 */
async function showModel() {
  // The model check draws every element it checked, those that fail in red (applyStates); or only those, as chosen.
  // A rule with no failures draws everything it checked, isolated or not: nothing would be left to see.
  const drawn = current.check && (!current.check.onlyFails || current.rows.length === 0) ? current.check.drawn : listed();
  const guids = current.key ? drawn.filter((row) => !hidden.has(row.guid)).map((row) => row.guid) : null;
  const rooms = roomsOfBox();
  const around = rooms.length > 0;
  // A room is only drawn as an element when it is what the table is about: it hides the building otherwise.
  viewer.setShowSpaces(current.key === SPACES && !around);
  await viewer.showOnlyGuids(around && current.key === SPACES ? null : guids);
  await viewer.setUncutGuids(around
    ? [
      { guids: rooms.filter((guid) => !checked.has(guid)), colour: LIT, opacity: 0.1 },
      { guids: rooms.filter((guid) => checked.has(guid)), colour: CHECKED, opacity: 0.1 },
    ].filter((group) => group.guids.length > 0)
    : null);
  return guids;
}

/** What is lit or checked changed: colours only - and, in a Box, the rooms it is around (`model`: false when the caller shows the model itself). */
function applyStates({ model = true } = {}) {
  const lit = new Set(pick?.guids ?? []);
  sheet.setStates({ lit, checked });
  table.setStates({ lit, checked, hidden, selected: pick?.guid ?? null });
  // The section tool's Box and Isolera are of what is lit: a row, a group of the table, what was clicked on the sheet.
  // Isolera, while on, moves to a new pick - but not to one clicked in the model, which is already inside what is isolated.
  busy(viewer.setBoxTarget(pick ? pick.guids : null, { follow: pickFrom !== "model" })).catch(report);
  if (model && boxed) {
    busy(showModel()).catch(report);
  }
  const mine = [...current.byGuid.keys()];
  const litOnly = mine.filter((guid) => lit.has(guid));
  const done = mine.filter((guid) => checked.has(guid) && !lit.has(guid));
  // The later a colour stands, the more it counts (model.paint): the groups' first, so what is lit or checked shows over them.
  const failing = current.check ? mine.filter((guid) => !lit.has(guid) && !checked.has(guid)) : [];
  busy(viewer.setGuidColours([
    ...groupColours,
    ...(failing.length > 0 ? [{ guids: failing, colour: FAIL }] : []),
    ...(done.length > 0 ? [{ guids: done, colour: CHECKED }] : []),
    ...(litOnly.length > 0 ? [{ guids: litOnly, colour: LIT }] : []),
  ])).catch(report);
  const chip = $(".sp-pick");
  $(".sp-pickbar").hidden = !pick;
  if (pick) {
    const here = sheetInfo ? pick.guids.filter((guid) => current.byGuid.get(guid) && onSheet(current.byGuid.get(guid))).length : 0;
    const what = pick.column ? `${pick.column} = ${pick.value || t("(saknas)", "(none)")} · ` : "";
    chip.textContent = `${what}${pick.guids.length} ${current.unit}` + (sheetInfo ? t(`, ${here} på ritningen`, `, ${here} on the sheet`) : "");
  }
}

// ------------------------------------------------------------- written out

/**
 * What an export is told (mall.js): the class - or the classes of the whole
 * building -, the table as the person has set it up - the columns shown, what
 * it is grouped on, the rows listed - and where it is from.
 */
function exportInput() {
  const arranged = table.arrangement;
  return {
    t,
    lang,
    className: current.name,
    classes: current.classes,
    subclassed: !current.classes && hasSubclasses(current.name),
    columns: arranged.columns,
    rows: arranged.rows,
    // What the eye has put out is in no export, and the mall's query leaves it out.
    hidden: new Set(hidden),
    groupColumns: arranged.groupColumns,
    // Row 6, and what a mall the table was set up from said: its query, its columns' words, its count's heading.
    formats: arranged.formats,
    types: arranged.types,
    countName: arranged.countName,
    mall: current.mall ? { query: current.mall.query } : null,
    models: viewer.getModels().map((model) => model.name),
    app: MADE_WITH,
    now: new Date(),
  };
}

/** What of a mall's columns the table cannot read here (mall.js tableFromMall `missing`), or nothing. */
function showMallNote(missing) {
  const note = $(".sp-mall-note");
  note.hidden = !missing || missing.length === 0;
  if (!note.hidden) {
    note.textContent = t(`${missing.length} av mallens kolumner kan inte läsas här`, `${missing.length} of the template's columns cannot be read here`);
    note.title = missing.map((m) => `${m.name}: ${m.why}`).join("\n");
  }
}

/** A message where the export says how it went. */
function say(text, title = "") {
  const note = $(".sp-saved");
  note.hidden = false;
  $(".sp-reveal").hidden = true;
  $(".sp-saved-text").textContent = text;
  $(".sp-saved-text").title = title;
}

/**
 * Opens a mall (`file`, a Template *.xlsx or a table the app wrote) into the
 * list: read (mall.js readMall), its query read and asked whether the table can
 * follow all of it (selector.js), kept, and the table set up from it at once.
 * One of the same name takes the place of the one before, and how that was
 * arranged goes with it: the mall is what it says now.
 */
async function openMall(file, select = true) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // An .ito (ito.js) is read for its query and columns; what it had beyond them is let go.
    const mall = /\.ito$/i.test(file.name) ? await readIto(bytes, file.name, t) : await readMall(bytes, file.name, t);
    const parsed = readQuery(mall.query);
    const unread = unreadOf(parsed);
    if (unread.length > 0) {
      throw new Error(t(
        `Mallens fråga ber om det tabellen inte har att gå på (${unread.join("; ")}): klassificering, plats, grupp och förälder jämförs inte här. Frågan: ${mall.query}`,
        `The template's query asks for what the table has nothing to go on for (${unread.join("; ")}): classification, location, group and parent are not compared here. The query: ${mall.query}`,
      ));
    }
    const key = `${MALL}${mall.name}`;
    kept.malls = { ...kept.malls, [key]: { name: mall.name, query: mall.query, columns: mall.columns, ...(kept.malls[key]?.discipline ? { discipline: kept.malls[key].discipline } : newMallDiscipline()) } };
    delete kept.layouts[key];
    const detail = mall.query;
    const left = "";
    if (!select) {
      save();
      renderTabs();
      return;
    }
    kept.class = key;
    save();
    hidden = new Set();
    const found = choices().find((c) => c.key === key);
    say(found
      ? t(`Mallen ${mall.name} är öppnad${parsed.swapped ? " (dess enkla citattecken lästa som dubbla)" : ""}${left}`, `The template ${mall.name} is open${parsed.swapped ? " (its single quotes read as double ones)" : ""}${left}`)
      : t(`Mallen ${mall.name} är sparad som flik: öppna en modell.`, `The template ${mall.name} is kept as a tab: open a model.`), detail);
    refreshClasses();
    renderTabs();
    if (found) {
      $(".sp-class").value = key;
      await readClass(found);
      say(t(`Mallen ${mall.name}: ${current.rows.length} element${left}`, `The template ${mall.name}: ${current.rows.length} elements${left}`), detail);
    }
  } catch (error) {
    say(t("Kunde inte läsa mallen", "Could not read the template"), String(error?.message ?? error));
    report(error);
  }
}

/** Opens several malls (the file picker's, or dropped): each becomes a tab, and the first is shown. */
async function openMalls(files) {
  for (let i = 0; i < files.length; i++) {
    await openMall(files[i], i === 0);
  }
}

/**
 * Takes a mall out of the list (its tab), and how it was arranged with it:
 * `key`, or the one on screen. Taken from the screen, the table goes back to
 * the classes.
 */
function removeMall(key = current.mall ? current.key : null) {
  if (!key || !kept.malls[key]) {
    return;
  }
  delete kept.malls[key];
  delete kept.layouts[key];
  kept.malls = { ...kept.malls };
  if (key !== current.key) {
    save();
    refreshClasses();
    renderTabs();
    return;
  }
  kept.class = kept.lastClass ?? null;
  reading++;
  current = NOTHING();
  hidden = new Set();
  showMallNote(null);
  save();
  refreshClasses();
  renderTabs();
}

/**
 * The malls as tabs over the table: the classes first (the table as chosen
 * in the list), then each mall by name. A tab says the mall's query in its
 * hover; its cross takes the mall out. Always there, with a + at the end that opens malls, so that
 * the way to them is seen before there are any (user, 2026-11-16).
 */
function renderTabs() {
  const bar = $(".sp-tabs");
  const malls = Object.entries(kept.malls ?? {}).sort(([, a], [, b]) => a.name.localeCompare(b.name, "sv"));
  const checking = (current.key ?? kept.class) === CHECK;
  // The mode switch over the tabs: QTO (the classes and the malls) or the model check, which has no tabs of its own.
  app.classList.toggle("sp-mode-check", checking);
  for (const button of app.querySelectorAll(".sp-mode")) {
    const on = (button.dataset.mode === "check") === checking;
    button.classList.toggle("sp-mode-on", on);
    button.setAttribute("aria-selected", String(on));
  }
  bar.hidden = checking;
  const onMall = Boolean(kept.malls[current.key ?? kept.class]) || checking;
  const tab = (key, label, title, on, removable) => `<span class="sp-tab${on ? " sp-tab-on" : ""}" role="tab" aria-selected="${on}" data-tab="${escapeHtml(key)}" title="${escapeHtml(title)}">`
    + `<span class="sp-tab-name">${escapeHtml(label)}</span>`
    + (removable ? `<button type="button" class="sp-tab-close" data-tab-close="${escapeHtml(key)}" title="${t("Ta bort mallen", "Remove the template")}">×</button>` : "")
    + "</span>";
  // Malls by discipline (user, 2026-12-22: "välja A1-modellen så bara mallar till den"): the chosen discipline's malls,
  // all of them under "Alla"; the tab on screen stays whatever its discipline.
  const disc = kept.discipline ?? "";
  const shownMalls = malls.filter(([key, mall]) => !disc || mall.discipline === disc || key === (current.key ?? kept.class));
  const picker = `<select class="sp-disc" title="${t("Visa mallarna för en disciplin. Nya mallar får den disciplin som är vald.", "Show the templates of one discipline. New templates get the discipline chosen.")}">`
    + `<option value=""${disc ? "" : " selected"}>${t("Alla discipliner", "All disciplines")}</option>`
    + mallDisciplines().map((code) => `<option value="${escapeHtml(code)}"${code === disc ? " selected" : ""}>${escapeHtml(code)}</option>`).join("")
    + `<option value="+">${t("Ny disciplin…", "New discipline…")}</option></select>`;
  bar.innerHTML = picker + tab("", t("Klasser", "Classes"), t("Tabellen som den väljs i listan: en klass, eller hela byggnaden", "The table as chosen in the list: a class, or the whole building"), !onMall, false)
    + shownMalls.map(([key, mall]) => tab(key, mall.discipline && !disc ? `${mall.discipline} · ${mall.name}` : mall.name, `${mall.name}${mall.discipline ? ` (${mall.discipline})` : ""}\n${mall.query}`, (current.key ?? kept.class) === key, true)).join("")
    + `<button type="button" class="sp-tab-add" title="${t("Mallar: standardmallarna, en mallfil (.xlsx), eller spara tabellen som den är uppställd som en mall", "Templates: the standard ones, a template file (.xlsx), or save the table as it is set up as a template")}">+${malls.length === 0 ? ` ${t("Mall", "Template")}` : ""}</button>`;
}

/** A model's discipline code: the start of its name ("A1-400-WL-…" → "A1"), or null. */
const disciplineOfName = (name) => /^([A-Za-z]{1,2}\d{1,2})(?=[-_ .]|$)/.exec(String(name ?? ""))?.[1].toUpperCase() ?? null;

/** The disciplines to choose from: the malls' own, the open models', and the one chosen; sorted. */
function mallDisciplines() {
  const out = new Set();
  for (const mall of Object.values(kept.malls ?? {})) {
    if (mall.discipline) {
      out.add(mall.discipline);
    }
  }
  for (const model of viewer.getModels?.() ?? []) {
    const code = disciplineOfName(model.name);
    if (code) {
      out.add(code);
    }
  }
  if (kept.discipline) {
    out.add(kept.discipline);
  }
  return [...out].sort((a, b) => a.localeCompare(b, "sv", { numeric: true }));
}

/** The discipline a new mall gets: the one chosen, none under "Alla". */
const newMallDiscipline = () => (kept.discipline ? { discipline: kept.discipline } : {});

/** Sets the mall `key`'s discipline ("" none). */
function setMallDiscipline(key, code) {
  const mall = kept.malls?.[key];
  if (!mall) {
    return;
  }
  const { discipline, ...rest } = mall;
  kept.malls = { ...kept.malls, [key]: code ? { ...rest, discipline: code } : rest };
  save();
  renderTabs();
  say(code
    ? t(`Mallen ${mall.name} hör till ${code}`, `The template ${mall.name} belongs to ${code}`)
    : t(`Mallen ${mall.name} hör inte till någon disciplin`, `The template ${mall.name} belongs to no discipline`));
}

/** What a comparison of the query says, in words. */
const CMP_WORDS = {
  "=": ["är", "is"], "!=": ["är inte", "is not"], "*=": ["innehåller", "contains"], "!*=": ["innehåller inte", "does not contain"],
  ">": [">", ">"], ">=": ["≥", "≥"], "<": ["<", "<"], "<=": ["≤", "≤"],
};
const valueWords = (value) => {
  if (value === null || value === undefined) {
    return "";
  }
  if (value.str !== undefined) {
    return `"${value.str}"`;
  }
  if (value.regex !== undefined) {
    return `/${value.regex}/`;
  }
  if (Array.isArray(value.list)) {
    return value.list.map(valueWords).join(t(" eller ", " or "));
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
};
/** A facet of the query (selector.js parseQuery) as a line a person reads. */
function facetWords(facet) {
  const cmp = facet.cmp ? t(...CMP_WORDS[facet.cmp] ?? [facet.cmp, facet.cmp]) : t("finns", "exists");
  const rest = facet.cmp ? ` ${cmp} ${valueWords(facet.value)}` : ` ${cmp}`;
  switch (facet.kind) {
    case "entity":
      return { label: t("Klass", "Class"), text: `${facet.not ? t("inte ", "not ") : ""}${facet.cls}` };
    case "instance":
      return { label: t("Element", "Element"), text: `${facet.not ? t("inte ", "not ") : ""}${facet.guid}` };
    case "property":
      return { label: t("Egenskap", "Property"), text: `${valueWords(facet.pset).replace(/"/g, "")}.${valueWords(facet.prop).replace(/"/g, "")}${rest}` };
    case "attribute":
      return { label: t("Attribut", "Attribute"), text: `${facet.name}${rest}` };
    default:
      return { label: facet.kind, text: `${facet.keys ?? ""}${rest}` };
  }
}

/**
 * The filter of the mall on screen, read out: each way into the table (the
 * query's parts between "+") as its class and conditions, and the query
 * itself to be changed. Changed, the
 * mall is kept with its new query and the table read again.
 */
/**
 * The filter of the table `key`: a mall's query (`kind: "mall"`), or - for a
 * class, or the whole building - the class's own filter (user, 2026-11-17:
 * "skapa ett filter snabbt ... även om jag inte jobbar i en mall"), kept in
 * `kept.filters` by the class's key. Without one it is the class itself
 * (`base`: IfcWall), or nothing for the whole building, and filters nothing.
 * `{ kind, name, query, base }`, or null where there is no table.
 */
function filterOf(key) {
  if (!key) {
    return null;
  }
  if (key === GLOBAL) {
    return { kind: "global", name: t("Globalt filter (döljs överallt)", "Global filter (hidden everywhere)"), query: kept.globalFilter ?? "", base: "" };
  }
  if (key.startsWith(RULE)) {
    const rule = kept.rules.find((one) => one.id === key.slice(RULE.length));
    return rule ? { kind: "rule", name: t(`Regel · ${rule.name}`, `Rule · ${rule.name}`), query: rule.query, base: "", rule } : null;
  }
  const mall = kept.malls[key];
  if (mall) {
    return { kind: "mall", name: mall.name, query: mall.query, base: "" };
  }
  const found = choices().find((c) => c.key === key);
  const base = key === WHOLE || !found ? "" : found.name;
  return { kind: "class", name: found?.name ?? current.name, query: kept.filters?.[key] ?? base, base };
}

function renderFilter(key = current.key) {
  const panel = $(".sp-filter");
  const mall = filterOf(key);
  if (!mall) {
    panel.hidden = true;
    return;
  }
  panel.dataset.key = key;
  $(".sp-filter-title").textContent = mall.kind === "global" || mall.kind === "rule" ? mall.name : t(`Filter · ${mall.name}`, `Filter · ${mall.name}`);
  $(".sp-filter-clear").hidden = mall.kind === "global" ? !kept.globalFilter : mall.kind !== "class" || !kept.filters?.[key];
  // Spara… only on the global filter, and only in a project (the app gave its filter).
  $(".sp-filter-save").hidden = mall.kind !== "global" || !projectFilter;
  if (mall.kind !== "global") {
    $(".sp-save-ask").hidden = true;
  }
  let ways = "";
  try {
    const parsed = readQuery(mall.query);
    ways = parsed.lists.map((list, i) => `<div class="sp-filter-way">`
      + (parsed.lists.length > 1 ? `<div class="sp-filter-or">${i === 0 ? t("Element som är", "Elements that are") : t("eller", "or")}</div>` : "")
      + list.facets.map((facet) => {
        const { label, text } = facetWords(facet);
        return `<div class="sp-filter-row"><span class="sp-filter-kind">${escapeHtml(label)}</span><span>${escapeHtml(text)}</span></div>`;
      }).join("")
      + "</div>").join("");
  } catch (error) {
    ways = `<div class="sp-filter-row">${escapeHtml(String(error?.message ?? error))}</div>`;
  }
  $(".sp-filter-ways").innerHTML = ways;
  $(".sp-filter-text").value = mall.query;
  $(".sp-filter-error").textContent = "";
  $(".sp-filter-apply").classList.remove("tb-primary");
  fbOpen = null;
  renderBuilder();
}

// ------------------------------------------------------------ the filter builder

/**
 * The query in the filter panel as something to build with (query-edit.js):
 * a card for each group (the groups are "or" to each other), its classes as
 * chips and its conditions as rows of field, comparison and value, with the
 * model's own values offered. A property dragged from the properties panel
 * or a column's header onto a group is a condition in it, the picked
 * element's value filled in. The text under it is the same query, and either
 * can be changed: the builder writes the text, and the text read again draws
 * the builder. Använd applies it, as before.
 */
/**
 * The groups open to be changed, by index; the rest are a line each - their
 * classes and conditions said in one row - that a click opens (user,
 * 2026-12-03: "varje regel visas på en rad ... klicka ut en meny om man vill
 * ändra något"). null: not decided yet for the filter shown, and the empty
 * groups are opened when it is drawn.
 */
let fbOpen = null;

/** The open groups from `from` on moved `by` places: a group came in or went before them. */
function shiftOpen(from, by) {
  fbOpen = new Set([...(fbOpen ?? [])].flatMap((g) => (g < from ? [g] : g + by >= from ? [g + by] : [])));
}

/** A group in one line: its classes, then its conditions, "och" between them. */
function groupLine(group) {
  const classes = group.facets.filter((facet) => facet.kind === "entity")
    .map((facet) => `<span class="sp-fb-sum-class${facet.not ? " sp-fb-not" : ""}">${facet.not ? t("inte ", "not ") : ""}${escapeHtml(facet.cls)}</span>`);
  const conditions = group.facets.filter((facet) => facet.kind !== "entity").map((facet) => {
    if (!("cmp" in facet)) {
      return `<span class="sp-fb-sum-cond">${escapeHtml(fieldLabel(facet))} <span class="tb-muted">${escapeHtml(facet.guid ?? "")}</span></span>`;
    }
    const op = OPERATORS.find((o) => o.cmp === facet.cmp);
    const value = valueInput(facet.value);
    return `<span class="sp-fb-sum-cond">${escapeHtml(fieldLabel(facet))} <span class="sp-fb-sum-op">${escapeHtml(op ? t(op.sv, op.en) : facet.cmp)}</span> <b>${escapeHtml(value === "" ? "…" : value)}</b></span>`;
  });
  if (classes.length === 0 && conditions.length === 0) {
    return `<span class="tb-muted">${t("Tom grupp: klicka för att välja", "Empty group: click to choose")}</span>`;
  }
  return [classes.join(` <span class="sp-fb-sum-op">/</span> `), ...conditions].filter(Boolean).join(` <span class="sp-fb-sum-and">${t("och", "and")}</span> `);
}

function renderBuilder() {
  const box = $(".sp-fb");
  const ways = $(".sp-filter-ways");
  let read;
  try {
    read = groupsOf($(".sp-filter-text").value);
  } catch (error) {
    box.innerHTML = `<div class="sp-fb-note">${escapeHtml(t("Frågan kan inte läsas och ändras bara som text: ", "The query does not read and is changed as text only: ") + String(error?.message ?? error))}</div>`;
    ways.hidden = true;
    return;
  }
  if (!read.editable) {
    box.innerHTML = `<div class="sp-fb-note">${t("Frågan har delar som bara kan ändras som text.", "The query has parts that can only be changed as text.")}</div>`;
    ways.hidden = false;
    return;
  }
  ways.hidden = true;
  const groups = read.groups.length > 0 ? read.groups : [{ facets: [] }];
  const classes = viewer.getClasses().map((c) => c.name).sort((a, b) => a.localeCompare(b));
  // What a condition can be on: what the query can ask for, and the lookups' columns (said on their key).
  const fields = [
    ...table.allColumns.filter((c) => c.kind === "bip" || c.kind === "lookup"),
    ...table.allColumns.filter((c) => fieldOf(c) && fieldOf(c).kind !== "entity"),
  ];
  const ops = (cmp) => OPERATORS.map((o) => `<option value="${escapeHtml(o.cmp)}"${o.cmp === cmp ? " selected" : ""}>${escapeHtml(t(o.sv, o.en))}</option>`).join("");
  let lists = "";
  if (fbOpen === null) {
    fbOpen = new Set(groups.flatMap((group, g) => (group.facets.length === 0 ? [g] : [])));
  }
  box.innerHTML = groups.map((group, g) => {
    const or = g > 0 ? `<button type="button" class="sp-fb-or" data-join="${g}" title="${t("Det ena eller det andra. Klicka för OCH: villkoren läggs ihop med gruppen ovan och måste båda gälla", "One or the other. Click for AND: the conditions join the group above and must both hold")}">${t("eller", "or")}</button>` : "";
    if (!fbOpen.has(g)) {
      return `${or}<div class="sp-fb-group sp-fb-line" data-g="${g}" data-open-group title="${t("Klicka för att ändra", "Click to change")}">
        <span class="sp-fb-sum">${groupLine(group)}</span>
        <span class="sp-fb-edit" aria-hidden="true">✎</span>
        ${groups.length > 1 ? `<button type="button" data-remove-group title="${t("Ta bort gruppen", "Remove the group")}">×</button>` : ""}
      </div>`;
    }
    const chips = group.facets.map((facet, f) => (facet.kind === "entity"
      ? `<span class="sp-fb-chip${facet.not ? " sp-fb-not" : ""}" data-f="${f}">${facet.not ? t("inte ", "not ") : ""}${escapeHtml(facet.cls)}<button type="button" data-remove-facet title="${t("Ta bort", "Remove")}">×</button></span>` : "")).join("");
    const rows = group.facets.map((facet, f) => {
      if (facet.kind === "entity") {
        return "";
      }
      const where = columnOfFacet(facet);
      let list = "";
      if (where) {
        // The values the model has in the column, the commonest first: what is offered as the value.
        const key = columnKey(where.group, where.name);
        const counts = new Map();
        for (const row of current.rows) {
          const value = row.values[key];
          if (value !== undefined && value !== null && value !== "") {
            counts.set(String(value), (counts.get(String(value)) ?? 0) + 1);
          }
        }
        if (counts.size > 0) {
          const id = `sp-fb-values-${g}-${f}`;
          lists += `<datalist id="${id}">${[...counts].sort((a, b) => b[1] - a[1]).slice(0, 300).map(([value, n]) => `<option value="${escapeHtml(value)}">${n}</option>`).join("")}</datalist>`;
          list = ` list="${id}"`;
        }
      }
      const comparable = "cmp" in facet;
      // The conditions of a group must all hold: said between them, so that "or" is looked for where it is (user, 2026-12-01).
      const and = group.facets.slice(0, f).some((other) => other.kind !== "entity")
        ? `<button type="button" class="sp-fb-and" data-split title="${t("Båda villkoren måste gälla. Klicka för ELLER: det ena eller det andra", "Both conditions must hold. Click for OR: one or the other")}">${t("och", "and")}</button>` : "";
      return `<div class="sp-fb-row" data-f="${f}">${and}
        <span class="sp-fb-field" title="${escapeHtml(fieldLabel(facet))}">${escapeHtml(fieldLabel(facet))}</span>
        ${comparable ? `<select data-cmp>${ops(facet.cmp)}</select>
        <input type="text" data-value spellcheck="false"${list} value="${escapeHtml(valueInput(facet.value))}" placeholder="${t("värde", "value")}" />` : `<span class="tb-muted">${escapeHtml(facet.guid ?? "")}</span>`}
        <button type="button" data-remove-facet title="${t("Ta bort villkoret", "Remove the condition")}">×</button>
      </div>`;
    }).join("");
    return `${or}<div class="sp-fb-group sp-fb-opened" data-g="${g}">
      <div class="sp-fb-classes"><span class="sp-fb-label">${t("Klass", "Class")}</span>${chips}
        <select data-add-class><option value="">${t("+ klass…", "+ class…")}</option>${classes.map((c) => `<option>${escapeHtml(c)}</option>`).join("")}<option value="IfcElement">IfcElement (${t("alla", "all")})</option></select>
        <span class="tb-grow"></span>
        ${groups.length > 1 ? `<button type="button" class="sp-fb-drop-group" data-remove-group title="${t("Ta bort gruppen", "Remove the group")}">${t("Ta bort gruppen", "Remove the group")}</button>` : ""}
        <button type="button" class="sp-fb-drop-group" data-close-group title="${t("Fäll ihop till en rad", "Fold to one line")}">${t("Klar", "Done")}</button>
      </div>
      ${rows}
      <div class="sp-fb-add"><select data-add-field><option value="">${t("+ villkor…", "+ condition…")}</option>${fields.map((c) => `<option value="${escapeHtml(c.key)}">${escapeHtml(`${c.group} · ${c.name}`)}</option>`).join("")}</select>
        <span class="sp-fb-hint">${t("eller dra hit en egenskap från panelen till höger eller en kolumnrubrik", "or drag a property here from the panel on the right, or a column's header")}</span></div>
    </div>`;
  }).join("") + `<button type="button" class="sp-fb-or-add" data-add-group>${t("+ Eller: en grupp till", "+ Or: another group")}</button>${lists}`;
  box.dataset.groups = JSON.stringify(groups);
}

/** The builder's groups as they are drawn. */
const builderGroups = () => JSON.parse($(".sp-fb").dataset.groups || "[]");

/** The builder changed: its query into the text, and the builder drawn again (unless a value is being typed). */
function builderChanged(groups, redraw = true) {
  $(".sp-filter-text").value = queryOf(groups);
  $(".sp-fb").dataset.groups = JSON.stringify(groups);
  $(".sp-filter-error").textContent = t("Ändrat: klicka Använd", "Changed: click Apply");
  $(".sp-filter-apply").classList.add("tb-primary");
  if (redraw) {
    renderBuilder();
  }
}

/** The picked element's value in column `key`: in the table's rows, else in what the properties panel shows. */
function pickedValue(key) {
  if (!pick?.guid) {
    return undefined;
  }
  const value = current.byGuid.get(pick.guid)?.values[key];
  return value === undefined || value === null || value === "" ? undefined : value;
}

/**
 * The condition the column `key` makes (`{ facet, said }`, or `{ error }`):
 * its value `given` (what the properties panel showed where it was dragged
 * from), else the picked element's. The column is the table's, or one of the
 * picked element's the properties panel shows.
 */
function conditionFor(key, given) {
  const column = table.allColumns.find((c) => c.key === key) ?? propsColumns.find((c) => c.key === key);
  if (column && (column.kind === "lookup" || column.kind === "bip")) {
    return lookupConditionFor(column, given);
  }
  const field = fieldOf(column);
  if (!field || field.kind === "entity") {
    return {
      error: column
        ? t(`${column.group} · ${column.name} kan inte filtreras på i frågan (bara egenskaper, IFC-attribut, typ och material)`, `${column.group} · ${column.name} cannot be filtered on in the query (only properties, IFC attributes, the type and the material)`)
        : t("Den egenskapen finns inte i tabellen", "The table has no such property"),
    };
  }
  const picked = given !== undefined && given !== null && given !== "" ? given : pickedValue(key);
  // A boolean in the model is TRUE / FALSE bare: IfcOpenShell never finds a bool equal to the text "TRUE"
  // (user, 2026-12-22: "skuggobjekt = true syns ju ändå").
  if ((picked === "TRUE" || picked === "FALSE") && isBoolColumn(key)) {
    return { facet: { ...field, cmp: "=", value: { special: picked === "TRUE" } }, said: null };
  }
  return { facet: { ...field, cmp: "=", value: { str: picked === undefined || picked === null ? "" : String(picked) } }, said: null };
}

/** Whether the model holds the column `key` as a boolean: the picked element's, else any row's (rows.js `bools`). */
function isBoolColumn(key) {
  const row = pick?.guid ? current.byGuid?.get(pick.guid) : undefined;
  if (row?.bools?.has(key)) {
    return true;
  }
  return (current.rows ?? []).some((r) => r.bools?.has(key));
}

/**
 * A condition on the column `key` into the builder at group `g` - as "or"
 * (query-edit.js withCondition): a group of its own after it, where that
 * group has a condition already.
 */
function addCondition(g, key, given) {
  const made = conditionFor(key, given);
  if (made.error) {
    $(".sp-filter-error").textContent = made.error;
    return;
  }
  const before = builderGroups().length;
  const { groups, at } = withCondition(builderGroups(), g, made.facet);
  // The group the condition went into is opened, its value to be written.
  if (groups.length > before) {
    shiftOpen(at, groups.length - before);
  }
  fbOpen = fbOpen ?? new Set();
  fbOpen.add(at);
  builderChanged(groups);
  if (made.said) {
    $(".sp-filter-error").textContent = made.said;
  }
  // The value to be written next: the new row's field.
  const rows = $(".sp-fb").querySelectorAll(`.sp-fb-group[data-g="${at}"] .sp-fb-row input[data-value]`);
  rows[rows.length - 1]?.focus();
}

/**
 * A condition on a column a lookup made (Benämning, Underkategori): no IFC
 * holds it, so it is said on the lookup's key in the model instead (BSABe) -
 * every key whose value is the picked element's, or the commonest one in the
 * table where none is picked (query-edit.js lookupCondition). `{ facet, said }`
 * - what it became - or `{ error }`.
 */
function lookupConditionFor(column, given) {
  const bip = column.kind === "bip";
  const lookup = kept.lookups.find((one) => (bip ? one.builtin === "bip" : !one.builtin && one.name === column.group));
  if (!lookup) {
    return { error: t(`Uppslaget för ${column.group} finns inte längre`, `The lookup of ${column.group} is gone`) };
  }
  const modelKey = lookup.modelKey ?? bipSource(table.allColumns)?.bsabe ?? null;
  const keyColumn = table.allColumns.find((c) => c.key === modelKey);
  const field = fieldOf(keyColumn);
  if (!field || field.kind === "entity") {
    return { error: t(`${column.name} slås upp på en kolumn som frågan inte kan fråga efter`, `${column.name} is looked up on a column the query cannot ask for`) };
  }
  // The lookup's keys and their values in the column dropped.
  let entries;
  let base;
  if (bip) {
    const what = BIP_COLUMNS.find((c) => c.name === column.name)?.field;
    entries = [...bipIndex()].flatMap(([code, types]) => types.map((type) => [code, type[what]]));
    base = true;
  } else {
    const at = lookup.headers.indexOf(column.name);
    entries = lookup.rows.map((row) => [row[lookup.keyColumn], row[at]]);
    base = Boolean(lookup.base);
  }
  // The value: the picked element's, else the commonest in the table.
  let text = given !== undefined && given !== null && given !== "" ? given : pickedValue(column.key);
  if (text === undefined || text === null || text === "") {
    const counts = new Map();
    for (const row of current.rows) {
      const value = row.values[column.key];
      if (value !== undefined && value !== "") {
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
    text = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  }
  if (text === undefined) {
    return { error: t(`Inget element i tabellen har ${column.name}: välj ett element med värdet först`, `No element in the table has ${column.name}: pick an element with the value first`) };
  }
  const made = lookupCondition(entries, "=", String(text), base);
  if (made.error) {
    return { error: t(`${column.name} = "${text}": ingen nyckel i uppslaget har det värdet`, `${column.name} = "${text}": no key of the lookup has that value`) };
  }
  return {
    facet: { ...field, cmp: made.cmp, value: made.value },
    said: t(
      `${column.name} = "${text}" blev ${fieldLabel(field)} = ${made.keys.join(", ")}${bip ? " (bipkoder.se: koderna med den typen, utan att se på TypeID)" : ""}. Klicka Använd.`,
      `${column.name} = "${text}" became ${fieldLabel(field)} = ${made.keys.join(", ")}${bip ? " (bipkoder.se: the codes with that type, without looking at the TypeID)" : ""}. Click Apply.`,
    ),
  };
}

$(".sp-fb").addEventListener("change", (event) => {
  const target = event.target;
  const g = Number(target.closest("[data-g]")?.dataset.g ?? -1);
  const f = Number(target.closest("[data-f]")?.dataset.f ?? -1);
  const groups = builderGroups();
  if (target.matches("[data-add-class]") && target.value) {
    groups[g] = withClass(groups[g], target.value);
    builderChanged(groups);
  } else if (target.matches("[data-add-field]") && target.value) {
    addCondition(g, target.value);
  } else if (target.matches("[data-cmp]")) {
    groups[g].facets[f].cmp = target.value;
    builderChanged(groups);
  } else if (target.matches("[data-value]")) {
    groups[g].facets[f].value = valueOfInput(target.value);
    builderChanged(groups);
  }
});
$(".sp-fb").addEventListener("input", (event) => {
  // Typing a value: the text follows at once; the builder is drawn again when the field is left.
  const target = event.target;
  if (target.matches("[data-value]")) {
    const groups = builderGroups();
    const g = Number(target.closest("[data-g]").dataset.g);
    const f = Number(target.closest("[data-f]").dataset.f);
    groups[g].facets[f].value = valueOfInput(target.value);
    builderChanged(groups, false);
  }
});
$(".sp-fb").addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const groups = builderGroups();
  const g = Number(target?.closest("[data-g]")?.dataset.g ?? -1);
  if (target?.closest("[data-split]")) {
    // OCH -> ELLER: the group parted at this condition; both halves open.
    shiftOpen(g + 1, 1);
    fbOpen.add(g + 1);
    builderChanged(splitAt(groups, g, Number(target.closest("[data-f]").dataset.f)));
  } else if (target?.closest("[data-join]")) {
    // ELLER -> OCH: the group's conditions joined to the one above, which is open to show it.
    const at = Number(target.closest("[data-join]").dataset.join);
    const was = fbOpen?.has(at);
    shiftOpen(at + 1, -1);
    fbOpen.delete(at);
    if (was) {
      fbOpen.add(at - 1);
    }
    builderChanged(joinUp(groups, at));
  } else if (target?.closest("[data-remove-facet]")) {
    groups[g].facets.splice(Number(target.closest("[data-f]").dataset.f), 1);
    builderChanged(groups);
  } else if (target?.closest("[data-remove-group]")) {
    groups.splice(g, 1);
    fbOpen?.delete(g);
    shiftOpen(g + 1, -1);
    builderChanged(groups);
  } else if (target?.closest("[data-close-group]")) {
    fbOpen?.delete(g);
    renderBuilder();
  } else if (target?.closest("[data-open-group]")) {
    fbOpen = fbOpen ?? new Set();
    fbOpen.add(g);
    renderBuilder();
  } else if (target?.closest("[data-add-group]")) {
    // A new group starts with the first group's classes: "or" is most often another condition on the same things.
    groups.push({ facets: classFacetsOf(groups[0] ?? { facets: [] }).map((facet) => ({ ...facet })) });
    fbOpen = fbOpen ?? new Set();
    fbOpen.add(groups.length - 1);
    builderChanged(groups);
  }
});
// A property dragged here (the properties panel, or a column's header): a condition in the group it lands on.
const filterPanel = $(".sp-filter");
filterPanel.addEventListener("dragover", (event) => {
  if ([...(event.dataTransfer?.types ?? [])].includes(DRAG_TYPE) && !$(".sp-fb").querySelector(".sp-fb-note")) {
    event.preventDefault();
    for (const marked of filterPanel.querySelectorAll(".sp-fb-drop")) {
      marked.classList.remove("sp-fb-drop");
    }
    (event.target instanceof Element ? event.target.closest(".sp-fb-group") : null)?.classList.add("sp-fb-drop");
  }
});
filterPanel.addEventListener("dragleave", (event) => {
  if (!filterPanel.contains(event.relatedTarget)) {
    for (const marked of filterPanel.querySelectorAll(".sp-fb-drop")) {
      marked.classList.remove("sp-fb-drop");
    }
  }
});
filterPanel.addEventListener("drop", (event) => {
  let data = null;
  try {
    data = JSON.parse(event.dataTransfer.getData(DRAG_TYPE) || "null");
  } catch {
    // Not a column: let it be.
  }
  if (!data?.key) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  for (const marked of filterPanel.querySelectorAll(".sp-fb-drop")) {
    marked.classList.remove("sp-fb-drop");
  }
  const group = event.target instanceof Element ? event.target.closest(".sp-fb-group") : null;
  addCondition(group ? Number(group.dataset.g) : 0, data.key, data.value);
});
// The text changed by hand: the builder drawn from it again, once it reads.
let textTimer = 0;
$(".sp-filter-text").addEventListener("input", () => {
  clearTimeout(textTimer);
  textTimer = setTimeout(renderBuilder, 300);
});

/** The query changed in the filter: read, asked whether the table can follow it, kept, and the table read again. */
async function applyFilter() {
  const key = $(".sp-filter").dataset.key;
  const mall = filterOf(key);
  const text = $(".sp-filter-text").value.trim();
  if (!mall || (!text && (mall.kind === "mall" || mall.kind === "rule"))) {
    return;
  }
  try {
    const unread = text ? unreadOf(readQuery(text)) : [];
    if (unread.length > 0) {
      throw new Error(t(`Tabellen kan inte jämföra ${unread.join("; ")} (klassificering, plats, grupp och förälder)`,
        `The table cannot compare ${unread.join("; ")} (classification, location, group and parent)`));
    }
  } catch (error) {
    $(".sp-filter-error").textContent = String(error?.message ?? error);
    return;
  }
  if (mall.kind === "global" || mall.kind === "rule") {
    if (mall.kind === "global") {
      kept.globalFilter = text;
      // Edited here, it is the person's own: the project's no longer replaces it.
      kept.globalFilterOwn = true;
    } else {
      kept.rules = kept.rules.map((rule) => (rule.id === mall.rule.id ? { ...rule, query: text } : rule));
    }
    save();
    renderFilter(key);
    if (mall.kind === "rule" && current.check) {
      // The rows are as they were: the rules are run over them again.
      await showCheck();
    } else {
      hidden = new Set();
      const found = choices().find((c) => c.key === current.key);
      if (found) {
        await readClass(found);
      }
    }
    // None hidden by several conditions in one group: most likely an "or" said as "and".
    const anded = (() => {
      try {
        return readQuery(text).lists.some((list) => list.facets.filter((facet) => facet.kind !== "entity").length > 1);
      } catch {
        return false;
      }
    })();
    if (mall.kind === "global" && current.globalLeft === 0 && anded) {
      $(".sp-filter-error").textContent = t(
        "Inget element har alla villkoren på en gång. Ska det ena eller det andra döljas: lägg dem i var sin grupp med + Eller: en grupp till.",
        "No element meets every condition at once. To hide one or the other: put them in a group each with + Or: another group.");
    }
    say(mall.kind === "global"
      ? t(`Globalt filter: ${current.globalLeft} element dolda`, `Global filter: ${current.globalLeft} elements hidden`)
      : t(`Regeln ${mall.rule.name} är ändrad`, `The rule ${mall.rule.name} is changed`), text);
    return;
  }
  if (mall.kind === "mall") {
    kept.malls = { ...kept.malls, [key]: { ...kept.malls[key], query: text } };
  } else {
    // A class's own filter: kept for the class; none (empty, or the class alone) is no filter.
    kept.filters = { ...(kept.filters ?? {}) };
    if (text && text !== mall.base) {
      kept.filters[key] = text;
    } else {
      delete kept.filters[key];
    }
  }
  save();
  hidden = new Set();
  const found = choices().find((c) => c.key === key);
  if (found) {
    await readClass(found);
  }
  renderFilter();
  say(t(`Filtret för ${mall.name} är ändrat: ${current.rows.length} element`, `The filter of ${mall.name} is changed: ${current.rows.length} elements`), text);
}

// ------------------------------------------------------------ Modellkontroll

/** The column the model check adds: the rules each element fails. */
const CHECK_COLUMN = columnKey("Kontroll", "Brister");

/**
 * The model check (the Model check mode, check.js), its rows read (readClass):
 * every rule run over every element, and the table made of the elements that
 * fail the one rule chosen in the panel (the first, where none is), with a
 * column saying which rules each fails, grouped on it. The model draws every
 * element the rule checked, the failing ones red (applyStates), or isolates
 * the failures.
 */
async function showCheck() {
  const check = current.check;
  if (!check) {
    return;
  }
  // Every rule is run, one at a time is shown: the one chosen, else the first. It is kept for the next time.
  check.results = checkRules(kept.rules.map((rule) => ({ ...rule, on: true })), check.all, check.ctx);
  if (!check.results.some((r) => r.rule.id === check.rule)) {
    check.rule = check.results[0]?.rule.id ?? null;
  }
  if (kept.checkRule !== check.rule) {
    kept.checkRule = check.rule;
    save();
  }
  const failures = failuresOf(check.results, check.rule);
  const checkedRows = new Set(check.results.filter((r) => !check.rule || r.rule.id === check.rule).flatMap((r) => r.checked));
  check.drawn = checkedRows.size > 0 ? check.all.filter((row) => checkedRows.has(row)) : check.all;
  const column = { key: CHECK_COLUMN, group: "Kontroll", name: t("Brister", "Failures"), kind: "check" };
  const rows = check.all
    .filter((row) => failures.has(row.guid))
    .map((row) => ({ ...row, values: { ...row.values, [CHECK_COLUMN]: failures.get(row.guid).join(", ") } }));
  const columns = [column, ...check.columns];
  const layout = kept.layouts[CHECK] ?? { ...wholeLayout(columns, rows), groupBy: [CHECK_COLUMN] };
  current.rows = rows;
  current.columns = columns;
  current.byGuid = new Map(rows.map((row) => [row.guid, row]));
  pick = null;
  await placeRows();
  table.setData({ columns, rows: listed(), unit: current.unit, layout, emptyText: emptyText() });
  props?.refresh({ shown: table.shownKeys, known: table.knownKeys });
  renderCheck();
  await applyRows();
}

/** The columns a rule can be made on: what the query can ask for (query-edit.js fieldOf), but the class. */
const ruleFields = () => table.allColumns.filter((c) => fieldOf(c) && fieldOf(c).kind !== "entity");

/**
 * The check's panel: a button for each rule, with what it found, and under them the rule chosen - its name and
 * query to change, what it found in words, and whether only its failures are drawn in 3D.
 */
function renderCheck() {
  const box = $(".sp-check");
  const check = current.check;
  if (!check) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const resultOf = new Map(check.results.map((r) => [r.rule.id, r]));
  const number = (n) => n.toLocaleString("sv-SE");
  // What a rule's button says of it: ! where it cannot be followed, how many fail, or ✓.
  const verdict = (result) => {
    if (!result) {
      return "";
    }
    if (result.error) {
      return `<span class="sp-rule-result sp-rule-error" title="${escapeHtml(result.error)}">!</span>`;
    }
    return result.failing.length > 0
      ? `<span class="sp-rule-result sp-rule-fail">${number(result.failing.length)}</span>`
      : `<span class="sp-rule-result sp-rule-ok">✓</span>`;
  };
  const rules = kept.rules.map((rule) => `<button type="button" class="sp-rule-btn${check.rule === rule.id ? " sp-rule-chosen" : ""}" data-rule="${escapeHtml(rule.id)}" title="${escapeHtml(rule.query)}"><span class="sp-rule-btn-name">${escapeHtml(rule.name)}</span>${verdict(resultOf.get(rule.id))}</button>`).join("");
  const chosen = kept.rules.find((rule) => rule.id === check.rule);
  const result = chosen ? resultOf.get(chosen.id) : null;
  let summary = "";
  if (result?.error) {
    summary = `<span class="sp-rule-error">${t("Regeln kan inte följas", "The rule cannot be followed")}: ${escapeHtml(result.error)}</span>`;
  } else if (result) {
    summary = result.failing.length > 0
      ? `<span class="sp-rule-fail">✗ ${t(`${number(result.failing.length)} av ${number(result.checked.length)} element klarar inte regeln`, `${number(result.failing.length)} of ${number(result.checked.length)} elements fail the rule`)}</span>
        <span class="sp-check-tip">${t("Klicka på ett objekt i 3D för att se vad det är.", "Click an object in 3D to see what it is.")}</span>`
      : `<span class="sp-rule-ok">✓ ${t(`Alla ${number(result.checked.length)} element klarar regeln`, `All ${number(result.checked.length)} elements pass the rule`)}</span>`;
  }
  const detail = chosen ? `<div class="sp-rule-detail" data-rule="${escapeHtml(chosen.id)}">
      <input type="text" class="sp-rule-name" value="${escapeHtml(chosen.name)}" spellcheck="false" title="${t("Regelns namn", "The rule's name")}" />
      <code class="sp-rule-query" title="${escapeHtml(chosen.query)}">${escapeHtml(chosen.query)}</code>
      <button type="button" data-rule-edit title="${t("Ändra regeln i filterbyggaren: klasserna är vad som kontrolleras, villkoren vad de ska uppfylla", "Change the rule in the filter builder: the classes are what is checked, the conditions what they must meet")}">${t("Redigera", "Edit")}</button>
      <button type="button" data-rule-remove title="${t("Ta bort regeln", "Remove the rule")}">×</button>
    </div>
    <div class="sp-check-summary">${summary}
      <span class="sp-grow"></span>
      <label class="sp-check-only" title="${t("Av: allt regeln kontrollerar visas, bristerna röda", "Off: everything the rule checks is shown, the failures red")}"><input type="checkbox"${check.onlyFails ? " checked" : ""} /> ${t("Isolera brister", "Isolate failures")}</label>
    </div>` : "";
  box.innerHTML = `<div class="sp-check-head">
      <strong>${t("Regler", "Rules")}</strong>
      <span class="sp-grow"></span>
      <select class="sp-check-add" title="${t("En regel att egenskapen ska vara ifylld på alla element", "A rule that the property is filled in on every element")}"><option value="">${t("+ Regel: ifylld…", "+ Rule: filled in…")}</option>${ruleFields().map((c) => `<option value="${escapeHtml(c.key)}">${escapeHtml(`${c.group} · ${c.name}`)}</option>`).join("")}</select>
      <button type="button" class="sp-check-new" title="${t("En egen regel, byggd som ett filter", "A rule of your own, built as a filter")}">${t("+ Egen regel", "+ Own rule")}</button>
    </div>
    <div class="sp-check-rules">${rules || `<div class="sp-fb-note">${t("Inga regler. Lägg till en ovan, eller dra hit en egenskap.", "No rules. Add one above, or drag a property here.")}</div>`}</div>
    ${detail}
    <div class="sp-fb-hint">${t("Dra hit en egenskap från egenskapspanelen: en regel att den ska vara ifylld.", "Drag a property here from the properties panel: a rule that it is filled in.")}</div>`;
}

/** The rules changed: kept, and run again. */
function rulesChanged(rules) {
  kept.rules = rules;
  save();
  return showCheck();
}

/** A rule that the column `key` is filled in. */
function addFilledRule(key) {
  const column = table.allColumns.find((c) => c.key === key);
  const field = column ? fieldOf(column) : null;
  if (!field || field.kind === "entity") {
    note(column
      ? t(`${column.group} · ${column.name} kan inte vara en regel (bara egenskaper, IFC-attribut, typ och material)`, `${column.group} · ${column.name} cannot be a rule (only properties, IFC attributes, the type and the material)`)
      : t("Den egenskapen finns inte i tabellen", "The table has no such property"));
    return;
  }
  const label = column.group === ATTRIBUTES ? column.name : `${column.group}.${column.name}`;
  const rule = filledRule(field, label, kept.rules);
  if (kept.rules.some((one) => one.query === rule.query)) {
    note(t(`Regeln finns redan: ${rule.name}`, `The rule is there already: ${rule.name}`));
    return;
  }
  void rulesChanged([...kept.rules, rule]);
}

const checkBox = $(".sp-check");
checkBox.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target || !current.check) {
    return;
  }
  const row = target.closest("[data-rule]");
  const id = row?.dataset.rule;
  if (target.closest("[data-rule-edit]")) {
    $(".sp-filter").hidden = false;
    renderFilter(RULE + id);
    return;
  }
  if (target.closest("[data-rule-remove]")) {
    const rule = kept.rules.find((one) => one.id === id);
    if (rule && confirm(t(`Ta bort regeln ${rule.name}?`, `Remove the rule ${rule.name}?`))) {
      if ($(".sp-filter").dataset.key === RULE + id) {
        $(".sp-filter").hidden = true;
      }
      void rulesChanged(kept.rules.filter((one) => one.id !== id));
    }
    return;
  }
  if (target.closest(".sp-check-new")) {
    const rule = { id: newRuleId(kept.rules), name: t("Ny regel", "New rule"), query: "IfcElement", on: true };
    void rulesChanged([...kept.rules, rule]).then(() => {
      $(".sp-filter").hidden = false;
      renderFilter(RULE + rule.id);
    });
    return;
  }
  if (target.closest("[data-rule-all]")) {
    current.check.rule = null;
    void showCheck();
    return;
  }
  if (target.closest(".sp-rule-btn") && current.check.rule !== id) {
    // Another rule's button: its failures, and the camera goes to them.
    current.check.rule = id;
    framed = "";
    void showCheck();
  }
});
checkBox.addEventListener("change", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target || !current.check) {
    return;
  }
  const id = target.closest("[data-rule]")?.dataset.rule;
  if (target.matches("[data-rule-on]")) {
    void rulesChanged(kept.rules.map((rule) => (rule.id === id ? { ...rule, on: target.checked } : rule)));
  } else if (target.matches(".sp-rule-name")) {
    const name = target.value.trim();
    if (name) {
      void rulesChanged(kept.rules.map((rule) => (rule.id === id ? { ...rule, name } : rule)));
    }
  } else if (target.matches(".sp-check-only input")) {
    current.check.onlyFails = target.checked;
    kept.checkOnlyFails = target.checked;
    save();
    showModel().catch(report);
  } else if (target.matches(".sp-check-add") && target.value) {
    addFilledRule(target.value);
  }
});
checkBox.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.matches(".sp-rule-name")) {
    event.target.blur();
  }
});
checkBox.addEventListener("dragover", (event) => {
  if ([...(event.dataTransfer?.types ?? [])].includes(DRAG_TYPE)) {
    event.preventDefault();
    checkBox.classList.add("sp-fb-drop");
  }
});
checkBox.addEventListener("dragleave", (event) => {
  if (!checkBox.contains(event.relatedTarget)) {
    checkBox.classList.remove("sp-fb-drop");
  }
});
checkBox.addEventListener("drop", (event) => {
  checkBox.classList.remove("sp-fb-drop");
  let data = null;
  try {
    data = JSON.parse(event.dataTransfer.getData(DRAG_TYPE) || "null");
  } catch {
    // Not a column.
  }
  if (data?.key) {
    event.preventDefault();
    event.stopPropagation();
    addFilledRule(data.key);
  }
});

// ------------------------------------------------------------ Mät yta

/**
 * Mät yta (measure.js): on, a click on the model picks a face of the element
 * under it - the plane it is in - and lights it; Shift+click adds or takes
 * away a face. The panel sums what is lit, holds it up against a quantity of
 * the element (BIP.Area, or any number of its row, or one typed), and says
 * which ways of summing its surface come within 3 % of that quantity - what
 * the quantity most likely is.
 *
 * `measure`: `{ guid, triangles, faces, chosen: Set of face ids, last, list, against }`.
 */
let measure = null;
let measuring = false;
/** Isolera ytorna: the models' shown state from before, by id, while only the faces are drawn; else null. */
let isolatedFaces = null;

/**
 * Only the faces marked, drawn (user, 2026-11-17: to see whether they
 * overlap, or lie behind something): every model hidden, and the element
 * itself see-through with dashed edges around the lit faces. Off again, each
 * model is as it was.
 */
async function isolateFaces(on) {
  if (on && measure) {
    isolatedFaces = new Map(viewer.getModels().map((m) => [m.id, m.shown]));
    for (const id of isolatedFaces.keys()) {
      viewer.setModelVisible(id, false);
    }
    await viewer.setUncutGuids([{ guids: [measure.guid], colour: "#9ca3af", opacity: 0.12 }]);
    // The camera turns about the element whose faces are shown.
    await viewer.orbitAbout([measure.guid]);
  } else if (isolatedFaces) {
    for (const [id, shown] of isolatedFaces) {
      if (viewer.getModels().some((m) => m.id === id)) {
        viewer.setModelVisible(id, shown);
      }
    }
    isolatedFaces = null;
    // The see-through layer is the page's own again: a Box's rooms, or nothing.
    await showModel();
  }
  renderMeasure();
}
const M2 = (area) => `${formatCell(Math.round(area * 100) / 100)} m²`;

function setMeasuring(on) {
  if (!on && isolatedFaces) {
    void isolateFaces(false);
  }
  measuring = on;
  $(".sp-measure-open").classList.toggle("tb-on", on);
  viewer.setMeasureHook(on ? (hit) => void measureClick(hit) : null);
  if (!on) {
    measure = null;
    viewer.showMeasured(null);
  }
  renderMeasure();
}

/** The numbers of the element's row in the table (its quantities), by column key with a label: what it is held up against. */
function quantitiesOf(guid) {
  const row = current.byGuid.get(guid);
  if (!row) {
    return [];
  }
  return table.allColumns
    .filter((c) => typeof row.values[c.key] === "number" && c.kind !== "count")
    .map((c) => ({ key: c.key, label: `${c.group} · ${c.name}`, value: row.values[c.key], area: /area|yta/i.test(c.name) }))
    .sort((a, b) => Number(b.area) - Number(a.area) || (a.label === "BIP · Area" ? -1 : b.label === "BIP · Area" ? 1 : 0));
}

async function measureClick({ guid, point, normal, shift }) {
  // Isolated, the model is hidden: a click hits nothing, and what is marked stays.
  if (isolatedFaces) {
    return;
  }
  if (!guid || !point) {
    if (!shift) {
      measure = measure ? { ...measure, chosen: new Set() } : null;
      showChosen();
    }
    return;
  }
  if (!measure || measure.guid !== guid) {
    const triangles = (await viewer.trianglesOfGuids([guid])).get(guid);
    if (!triangles || triangles.length < 9) {
      say(t("Elementet har ingen geometri att mäta", "The element has no geometry to measure"));
      return;
    }
    const faces = planeFaces(triangles);
    const quantities = quantitiesOf(guid);
    // Held up against an area of the element's (BIP.Area first); a length or a count says nothing of a surface.
    const areaFirst = quantities.find((q) => q.area);
    measure = {
      guid, triangles, faces, chosen: new Set(), last: null, list: candidates(faces, t),
      against: areaFirst?.key ?? "", own: !areaFirst, typed: "",
    };
  }
  const face = faceAt(measure.faces, point, normal ?? [0, 1, 0]);
  if (!face) {
    return;
  }
  const chosen = shift ? new Set(measure.chosen) : new Set();
  if (shift && chosen.has(face.id)) {
    chosen.delete(face.id);
  } else {
    chosen.add(face.id);
  }
  measure = { ...measure, chosen, last: face };
  showChosen();
}

/** The chosen faces lit, and the panel drawn again. */
function showChosen() {
  if (measure) {
    const faces = measure.faces.filter((f) => measure.chosen.has(f.id));
    viewer.showMeasured(faces.length > 0 ? trianglesOf(measure.triangles, faces) : null);
  } else {
    viewer.showMeasured(null);
  }
  renderMeasure();
}

function renderMeasure() {
  const panel = $(".sp-measure");
  panel.hidden = !measuring;
  if (!measuring) {
    return;
  }
  if (!measure) {
    panel.innerHTML = `<div class="sp-measure-tip">${t(
      "Klicka på en yta på ett element. Shift+klick lägger till eller tar bort en yta. Esc avslutar.",
      "Click a face of an element. Shift+click adds or removes a face. Esc ends.")}</div>`;
    return;
  }
  const row = current.byGuid.get(measure.guid);
  const name = row?.values[columnKey(ATTRIBUTES, "Name")] ?? measure.guid;
  const chosen = measure.faces.filter((f) => measure.chosen.has(f.id));
  const area = areaOf(chosen);
  const quantities = quantitiesOf(measure.guid);
  const against = measure.own ? Number(String(measure.typed).replace(/\s/g, "").replace(",", ".")) : quantities.find((q) => q.key === measure.against)?.value;
  const off = against > 0 && area > 0 ? (area - against) / against : null;
  const fits = explain(measure.list, against);
  const percent = (x) => `${x > 0 ? "+" : ""}${formatCell(Math.round(x * 1000) / 10)} %`;
  panel.innerHTML = `
    <div class="sp-measure-name" title="${escapeHtml(String(name))}">${escapeHtml(String(name))}</div>
    <div class="sp-measure-sum"><b>${M2(area)}</b> <span class="tb-muted">${t(`uppmätt, ${chosen.length} ytor`, `measured, ${chosen.length} faces`)}${measure.last ? ` · ${t("senast", "last")} ${wayOf(measure.last.normal, t)}` : ""}</span></div>
    <div class="sp-measure-actions">
      <button type="button" data-measure="way" ${chosen.length > 0 ? "" : "disabled"} title="${t("Alla elementets ytor som vetter åt samma håll som någon av de markerade, på alla djup: markera en yta åt varje håll som ska med", "Every face of the element that faces as any of those marked, at every depth: mark a face each way that is to be in")}">${t("Alla ytor åt samma håll", "Every face those ways")}</button>
      <button type="button" data-measure="isolate" class="${isolatedFaces ? "tb-on" : ""}" ${chosen.length > 0 || isolatedFaces ? "" : "disabled"} title="${t("Visa bara de markerade ytorna (och elementet genomskinligt): se om de överlappar eller ligger bakom något", "Show only the faces marked (and the element see-through): see whether they overlap or lie behind something")}">${t("Isolera ytorna", "Isolate the faces")}</button>
      <button type="button" data-measure="all">${t("Hela ytan", "Whole surface")}</button>
      <button type="button" data-measure="none">${t("Rensa", "Clear")}</button>
    </div>
    <div class="sp-measure-against">
      <span class="tb-muted">${t("Jämför med", "Compare with")}</span>
      <select data-against>${quantities.map((q) => `<option value="${escapeHtml(q.key)}"${q.key === measure.against && !measure.own ? " selected" : ""}>${escapeHtml(q.label)}: ${escapeHtml(formatCell(q.value))}</option>`).join("")}<option value=""${measure.own ? " selected" : ""}>${t("eget värde…", "a value of my own…")}</option></select>
      <input type="text" data-typed placeholder="m²" value="${escapeHtml(String(measure.typed))}" ${measure.own ? "" : "hidden"} />
    </div>
    ${off === null ? (quantities.length === 0 && !measure.typed ? `<div class="sp-measure-tip">${t("Elementet finns inte i tabellen: välj dess klass för att jämföra med dess area, eller skriv ett värde.", "The element is not in the table: choose its class to compare with its area, or type a value.")}</div>` : "")
      : `<div class="sp-measure-diff ${Math.abs(off) <= 0.03 ? "sp-measure-ok" : "sp-measure-off"}">${t("Skillnad", "Difference")}: <b>${percent(off)}</b> (${M2(area - against)})</div>`}
    ${against > 0 ? `<div class="sp-measure-fits">
      <div class="tb-muted">${fits.length > 0 ? t(`${formatCell(against)} m² motsvarar troligen:`, `${formatCell(against)} m² most likely is:`) : t(`Inget sätt att summera ytan kommer inom 3 % av ${formatCell(against)} m². Alternativ:`, `No way of summing the surface comes within 3 % of ${formatCell(against)} m². The ways:`)}</div>
      ${(fits.length > 0 ? fits : measure.list.slice(0, 6).map((c) => ({ ...c, off: (c.area - against) / against }))).map((c) =>
        `<button type="button" class="sp-measure-fit" data-fit="${escapeHtml(c.faces.join(","))}" ${c.faces.length === 0 ? "disabled" : ""} title="${t("Tänd de ytorna", "Light those faces")}"><span>${escapeHtml(c.label)}</span><span>${M2(c.area)} <span class="tb-muted">${percent(c.off)}</span></span></button>`).join("")}
    </div>` : ""}`;
}

$(".sp-measure-open").addEventListener("click", () => setMeasuring(!measuring));
$(".sp-measure").addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!measure || !target) {
    return;
  }
  const action = target.closest("[data-measure]")?.dataset.measure;
  const fit = target.closest("[data-fit]")?.dataset.fit;
  if (action === "isolate") {
    void isolateFaces(!isolatedFaces);
    return;
  }
  if (action === "way") {
    const marked = measure.faces.filter((f) => measure.chosen.has(f.id));
    measure = { ...measure, chosen: new Set(sameWays(measure.faces, marked).map((f) => f.id)) };
  } else if (action === "all") {
    measure = { ...measure, chosen: new Set(measure.faces.map((f) => f.id)) };
  } else if (action === "none") {
    measure = { ...measure, chosen: new Set() };
  } else if (fit) {
    measure = { ...measure, chosen: new Set(fit.split(",").map(Number)) };
  } else {
    return;
  }
  showChosen();
});
$(".sp-measure").addEventListener("change", (event) => {
  const target = event.target;
  if (!measure) {
    return;
  }
  if (target.matches("[data-against]")) {
    measure = { ...measure, against: target.value, own: !target.value };
    if (measure.own) {
      renderMeasure();
      $(".sp-measure [data-typed]")?.focus();
      return;
    }
  } else if (target.matches("[data-typed]")) {
    measure = { ...measure, typed: target.value.trim() };
  }
  renderMeasure();
});
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && measuring) {
    setMeasuring(false);
  }
});

// ------------------------------------------------------------ Uppslag

/**
 * Uppslag (lookup.js): the lookups in a pop-up, each on or off, in its order,
 * with the column of the model whose value is its key, the column of its own
 * the keys are in, and the columns it adds. A table of one's own is read in
 * from a workbook. Changed on a copy; Spara keeps it and reads the table again.
 */
function openLookups() {
  let draft = kept.lookups.map((one) => ({ ...one, columns: [...(one.columns ?? [])] }));
  const modelColumns = table.allColumns.filter((c) => c.kind !== "bip" && c.kind !== "lookup" && c.kind !== "count" && c.kind !== "id");
  const back = document.createElement("div");
  back.className = "tb-dialog-back";
  back.innerHTML = `<div class="tb-dialog sp-lookups" role="dialog" aria-modal="true">
    <div class="tb-dialog-head"><b>${t("Uppslag", "Lookups")}</b></div>
    <div class="tb-dialog-tip">${t(
      "En uppslagstabell slår upp ett värde i modellen (nyckeln, t.ex. BIP · BSABe) och lägger till kolumner med vad det betyder. Kolumnerna hamnar först i tabellen, i tabellernas ordning. Egna tabeller (t.ex. BSAB Byggdelar) läses in från Excel: första raden rubriker, en rad per nyckel. De sparas bara här, inte i appen.",
      "A lookup table looks a value of the model up (the key, e.g. BIP · BSABe) and adds columns with what it means. The columns come first in the table, in the tables' order. Tables of your own (e.g. BSAB Byggdelar) are read from Excel: the first row headers, a row a key. They are kept here only, not in the app.",
    )}</div>
    <div class="tb-dialog-list sp-lookup-list"></div>
    <div class="tb-dialog-actions">
      <button type="button" class="sp-lookup-add">${t("Läs in tabell…", "Read a table…")}</button>
      <span class="tb-dialog-error"></span>
      <span class="tb-grow"></span>
      <button type="button" class="sp-lookup-cancel">${t("Avbryt", "Cancel")}</button>
      <button type="button" class="sp-lookup-save tb-primary">${t("Spara", "Save")}</button>
    </div>
  </div>`;
  app.append(back);
  const q = (selector) => back.querySelector(selector);
  const list = q(".sp-lookup-list");
  const label = (c) => `${c.group} · ${c.name}`;
  const keyOptions = (one) => {
    const auto = `<option value=""${one.modelKey ? "" : " selected"}>${t("Automatiskt: BSABe", "Automatic: BSABe")}</option>`;
    const known = one.modelKey && !modelColumns.some((c) => c.key === one.modelKey)
      ? `<option value="${escapeHtml(one.modelKey)}" selected>${escapeHtml(one.modelKey.replace("\u0001", " · "))} ${t("(finns inte i tabellen)", "(not in the table)")}</option>` : "";
    return auto + known + modelColumns.map((c) => `<option value="${escapeHtml(c.key)}"${c.key === one.modelKey ? " selected" : ""}>${escapeHtml(label(c))}</option>`).join("");
  };
  const render = () => {
    list.innerHTML = draft.map((one, i) => {
      const builtin = one.builtin === "bip";
      const choices = builtin
        ? BIP_COLUMN_NAMES.map((name) => [name, name, one.columns.includes(name)])
        : one.headers.map((header, h) => [h, header || `(${h + 1})`, one.columns.includes(h)]).filter(([h]) => h !== one.keyColumn);
      return `<div class="sp-lookup${one.enabled === false ? " sp-lookup-off" : ""}" data-i="${i}">
        <div class="sp-lookup-head">
          <label class="sp-lookup-on"><input type="checkbox" data-on${one.enabled === false ? "" : " checked"} /></label>
          ${builtin ? `<b>${escapeHtml(one.name)}</b><span class="tb-muted">${t("inbyggd", "built in")}</span>`
            : `<input type="text" class="sp-lookup-name" data-name value="${escapeHtml(one.name)}" spellcheck="false" title="${t("Namnet: kolumnernas grupp", "The name: the columns' group")}" /><span class="tb-muted">${escapeHtml(one.source ?? "")} · ${one.rows.length} ${t("rader", "rows")}</span>`}
          <span class="tb-grow"></span>
          <button type="button" data-move="-1" ${i === 0 ? "disabled" : ""} title="${t("Flytta upp: kolumnerna före", "Move up: its columns before")}">↑</button>
          <button type="button" data-move="1" ${i === draft.length - 1 ? "disabled" : ""} title="${t("Flytta ned", "Move down")}">↓</button>
          ${builtin ? "" : `<button type="button" data-remove title="${t("Ta bort tabellen", "Remove the table")}">${t("Ta bort", "Remove")}</button>`}
        </div>
        <div class="sp-lookup-row"><span class="sp-lookup-label">${t("Nyckel i modellen", "Key in the model")}</span>
          <select data-model-key>${keyOptions(one)}</select></div>
        ${builtin ? "" : `<div class="sp-lookup-row"><span class="sp-lookup-label">${t("Nyckel i tabellen", "Key in the table")}</span>
          <select data-key-column>${one.headers.map((header, h) => `<option value="${h}"${h === one.keyColumn ? " selected" : ""}>${escapeHtml(header || `(${h + 1})`)}</option>`).join("")}</select>
          <label class="sp-lookup-base" title="${t("27.C/21 som inte finns slås upp som 27.C: materialdelen i en BSAB-kod", "27.C/21 that is not there is looked up as 27.C: the material of a BSAB code")}"><input type="checkbox" data-base${one.base ? " checked" : ""} /> ${t("Pröva utan det som står efter /", "Try without what follows /")}</label></div>`}
        <div class="sp-lookup-row sp-lookup-columns"><span class="sp-lookup-label">${t("Kolumner", "Columns")}</span>
          <span class="sp-lookup-checks">${choices.map(([value, text, on]) => `<label><input type="checkbox" data-column="${escapeHtml(String(value))}"${on ? " checked" : ""} /> ${escapeHtml(text)}</label>`).join("")}</span></div>
      </div>`;
    }).join("");
  };
  render();
  const close = () => {
    back.remove();
    document.removeEventListener("keydown", onKey, true);
  };
  const onKey = (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
    }
  };
  document.addEventListener("keydown", onKey, true);
  back.addEventListener("mousedown", (event) => {
    if (event.target === back) {
      close();
    }
  });
  const at = (event) => {
    const card = event.target instanceof Element ? event.target.closest("[data-i]") : null;
    return card ? Number(card.dataset.i) : -1;
  };
  list.addEventListener("change", (event) => {
    const i = at(event);
    const one = draft[i];
    const target = event.target;
    if (!one) {
      return;
    }
    if (target.matches("[data-on]")) {
      one.enabled = target.checked;
    } else if (target.matches("[data-model-key]")) {
      one.modelKey = target.value || null;
    } else if (target.matches("[data-key-column]")) {
      one.keyColumn = Number(target.value);
      one.columns = one.columns.filter((c) => c !== one.keyColumn);
    } else if (target.matches("[data-base]")) {
      one.base = target.checked;
    } else if (target.matches("[data-name]")) {
      one.name = target.value.trim() || one.name;
    } else if (target.matches("[data-column]")) {
      const value = one.builtin === "bip" ? target.dataset.column : Number(target.dataset.column);
      one.columns = target.checked ? [...one.columns, value] : one.columns.filter((c) => c !== value);
      // In the order the table lists them.
      const order = one.builtin === "bip" ? BIP_COLUMN_NAMES : one.headers.map((_, h) => h);
      one.columns.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    }
    render();
  });
  list.addEventListener("click", (event) => {
    const i = at(event);
    const move = event.target instanceof Element ? event.target.closest("[data-move]") : null;
    if (move && i >= 0) {
      const j = i + Number(move.dataset.move);
      [draft[i], draft[j]] = [draft[j], draft[i]];
      render();
    } else if (event.target instanceof Element && event.target.closest("[data-remove]") && i >= 0) {
      draft.splice(i, 1);
      render();
    }
  });
  q(".sp-lookup-add").addEventListener("click", () => {
    const input = $(".sp-lookup-file");
    input.onchange = async () => {
      const [file] = input.files ?? [];
      input.value = "";
      if (!file) {
        return;
      }
      try {
        const book = await readXlsx(new Uint8Array(await file.arrayBuffer()));
        const sheets = lookupSheets(book);
        if (sheets.length === 0) {
          throw new Error(t("Inget blad i arbetsboken har två rubriker i första raden.", "No sheet of the workbook has two headers in its first row."));
        }
        // The sheet with the most rows: the table, not its Info.
        const sheet = sheets.reduce((best, one) => (one.rows > best.rows ? one : best));
        const name = file.name.replace(/\.xlsx$/i, "").replace(/_/g, " ").trim();
        const made = lookupFromSheet(book, sheet.name, name);
        // Keyed as bipkoder.se is, where the table has a BSABe: a code table is looked up in on the code.
        draft.push(made);
        q(".tb-dialog-error").textContent = t(`${made.rows.length} rader lästa från bladet ${sheet.name}`, `${made.rows.length} rows read from the sheet ${sheet.name}`);
        render();
      } catch (error) {
        q(".tb-dialog-error").textContent = String(error?.message ?? error);
      }
    };
    input.click();
  });
  q(".sp-lookup-cancel").addEventListener("click", close);
  q(".sp-lookup-save").addEventListener("click", async () => {
    close();
    kept.lookups = keptLookups(draft);
    save();
    const again = choices().find((c) => c.key === current.key);
    if (again) {
      await readClass(again);
    }
    const on = kept.lookups.filter((one) => one.enabled !== false).map((one) => one.name);
    say(t(`Uppslag: ${on.length > 0 ? on.join(", ") : "inga"}`, `Lookups: ${on.length > 0 ? on.join(", ") : "none"}`));
  });
}

/** A tab clicked: its mall, or - the first tab - the class last chosen. */
function chooseTab(key) {
  hidden = new Set();
  const all = choices();
  const found = key
    ? all.find((c) => c.key === key)
    : all.find((c) => !c.mall && c.key === kept.lastClass) ?? all.find((c) => !c.mall);
  if (found) {
    $(".sp-class").value = found.key;
    void readClass(found);
    return;
  }
  // No model open: the choice is kept for when one is.
  kept.class = key || kept.lastClass || null;
  save();
  renderTabs();
}

let exporting = false;

/** Writes the table out as `kind` ("xlsx" or "csv"), or its mall ("mall"), and hands the file to the person. */
async function exportTable(kind) {
  if (exporting || !current.key) {
    return;
  }
  exporting = true;
  const note = $(".sp-saved");
  const text = $(".sp-saved-text");
  note.hidden = false;
  $(".sp-reveal").hidden = true;
  text.textContent = t("skriver …", "writing …");
  text.title = "";
  try {
    const file = await buildExport(kind, exportInput());
    const result = await saveFile(file.name, file.bytes, file.type);
    if (!result.saved) {
      // The person closed the dialog: nothing was written, and nothing is said.
      note.hidden = true;
      return;
    }
    text.textContent = t(`Sparad: ${result.name ?? file.name}`, `Saved: ${result.name ?? file.name}`);
    text.title = result.path ?? "";
    $(".sp-reveal").hidden = !(webview && result.path);
  } catch (error) {
    text.textContent = t("Kunde inte exportera", "Could not export");
    text.title = String(error?.message ?? error);
    report(error);
  } finally {
    exporting = false;
  }
}

/**
 * Which of the three views are on screen: those the app has open, the sheet's
 * only with a sheet to show. A splitter stands between two views that are both
 * there. Gives the views that are: `{ sheet, model, table }`.
 */
function layout() {
  const visible = { sheet: shown.sheet && sheetId !== null, model: shown.model, table: shown.table };
  $(".sp-sheet").hidden = !visible.sheet;
  $(".sp-model").hidden = !visible.model;
  $(".sp-table").hidden = !visible.table;
  const [first, second] = app.querySelectorAll(".sp-split");
  first.hidden = !(visible.sheet && (visible.model || visible.table));
  second.hidden = !(visible.model && visible.table);
  app.classList.toggle("sp-with-sheet", visible.sheet);
  return visible;
}

function describe() {
  layout();
  const rows = listed();
  // "Only what is on the sheet" is a question for a sheet: with none chosen it is not asked.
  $(".sp-only").hidden = sheetId === null;
  $(".sp-only-text").textContent = t(`Bara ${current.unit || "element"} på ritningen`, `Only ${current.unit || "elements"} on the sheet`);
  $(".sp-only-box").disabled = !sheetInfo;
  const count = $(".sp-count");
  // How many of the columns are shown is said when some are not: the whole building starts out with most of them hidden.
  const columns = table.columnCount < table.columnTotal ? t(`${table.columnCount} av ${table.columnTotal}`, `${table.columnCount} of ${table.columnTotal}`) : table.columnCount;
  const left = current.globalLeft > 0 ? t(` · ${current.globalLeft} dolda globalt`, ` · ${current.globalLeft} hidden globally`) : "";
  count.textContent = !current.key ? ""
    : current.check
      ? t(`${rows.length} brister · ${current.check.drawn.length} element kontrollerade${left}`, `${rows.length} failures · ${current.check.drawn.length} elements checked${left}`)
      : t(`${rows.length} av ${current.rows.length} ${current.unit} · ${columns} kolumner${left}`,
        `${rows.length} of ${current.rows.length} ${current.unit} · ${columns} columns${left}`);
  $(".sp-export").disabled = !current.key;
  $(".sp-mall-remove").hidden = !current.mall;
  $(".sp-mall-save").hidden = !current.mall;
  $(".sp-filter-open").hidden = !current.key || Boolean(current.check);
  const globalOn = Boolean(String(kept.globalFilter ?? "").trim());
  $(".sp-global-open").classList.toggle("tb-on", globalOn);
  $(".sp-global-open").textContent = globalOn ? t("Globalt filter ●", "Global filter ●") : t("Globalt filter", "Global filter");
  $(".sp-global-open").title = globalOn
    ? (current.globalError
      ? t(`Det globala filtret kan inte följas: ${current.globalError}`, `The global filter cannot be followed: ${current.globalError}`)
      : t(`Globalt filter: ${kept.globalFilter} - ${current.globalLeft ?? 0} element dolda i den här tabellen och i 3D`, `Global filter: ${kept.globalFilter} - ${current.globalLeft ?? 0} elements hidden in this table and in 3D`))
    : t("Globalt filter: det som det väljer döljs överallt - i varje tabell, mall och kontroll, och i 3D (t.ex. BIP · OP_Skuggobjekt = Yes)", "Global filter: what it selects is hidden everywhere - in every table, template and check, and in 3D (e.g. BIP · OP_Skuggobjekt = Yes)");
  $(".sp-check").hidden = !current.check;
  // The button says when a filter is on: a class's own, or (always) a mall's query.
  const own = Boolean(current.key && kept.filters?.[current.key]);
  $(".sp-filter-open").classList.toggle("tb-on", own);
  $(".sp-filter-open").textContent = own ? t("Filter ●", "Filter ●") : t("Filter", "Filter");
  if (!current.key) {
    $(".sp-filter").hidden = true;
  } else if (!$(".sp-filter").hidden && $(".sp-filter").dataset.key !== current.key && $(".sp-filter").dataset.key !== GLOBAL
    && !(current.check && String($(".sp-filter").dataset.key).startsWith(RULE))) {
    renderFilter();
  }
  renderTabs();
  count.title = current.key && placed.size > 0
    ? t(`${placed.size} av dem ritar ritningen inte själv: de är inlagda från modellen, streckade.`,
      `${placed.size} of them the sheet does not draw itself: they are laid on it from the model, dashed.`)
    : "";
}

/** The app opened or closed a view. One that opens is brought up to date: nothing was turned or framed in it while it had no size. */
function setPanes(next) {
  const opened = next.model && !shown.model;
  shown = next;
  describe();
  if (opened) {
    framed = "";
    busy(applyRows().then(() => (pick ? viewer.frameGuids(pick.guids) : null))).catch(report);
  }
}

/**
 * Lights `next` in all three views and brings it into view in the two the
 * person did not just click in (`from`: "table", "sheet" or "model").
 */
function setPick(next, from) {
  pick = next && next.guids.length > 0 ? next : null;
  pickFrom = pick ? from : null;
  // Avmarkera in the model's right-click menu lets go of a pick from the table or the sheet too.
  viewer.setHostSelection(Boolean(pick));
  applyStates();
  if (pick?.guid || !pick) {
    showProps(pick?.guid ?? null);
  }
  if (!pick) {
    return;
  }
  if (from !== "sheet") {
    sheet.frame(pick.guids);
  }
  if (from !== "model" && shown.model) {
    busy(viewer.frameGuids(pick.guids)).catch(report);
  }
  if (from !== "table" && pick.guid) {
    table.reveal(pick.guid);
  }
}

function pickOne(guid, from) {
  setPick(guid && current.byGuid.has(guid) ? { column: "", value: "", guids: [guid], guid } : null, from);
}

/** The eye: these rows out (`off`) or back. Out, they are not drawn, not on the sheet and in no export. */
function hideRows(guids, off) {
  hidden = new Set(hidden);
  for (const guid of guids) {
    if (off) {
      hidden.add(guid);
    } else {
      hidden.delete(guid);
    }
  }
  return applyRows();
}

function report(error) {
  post({ type: "failed", message: String(error?.message ?? error) });
}

// ----------------------------------------------------------------- the sheet

/** While a sheet is being opened: the same sheet asked for again is not opened twice. */
let sheetOpening = false;

/**
 * Shows the sheet `id`, or none (null): the whole model, without the sheet's
 * view (the app's "3D-modell"). The sheet that is already shown stays as it is.
 */
async function showSheet(id) {
  const found = sheets.find((s) => s.id === id) ?? null;
  if (found && found.id === sheetId && (sheetInfo || sheetOpening)) {
    describe();
    return;
  }
  sheetId = found?.id ?? null;
  sheetInfo = null;
  fits = [];
  foreign = new Set();
  placed = new Map();
  $(".sp-sheet-info").textContent = "";
  $(".sp-sheet-info").title = "";
  // What was outlined belongs to the sheet that is going: not left lying over the next one while
  // it opens (the outlines laid from the model are the page's, and the sheet view would keep them).
  sheet.setItems([]);
  layout();
  if (!found) {
    sheetOpening = false;
    sheet.close();
    await refit();
    return;
  }
  $(".sp-sheet-info").textContent = t("öppnar …", "opening …");
  sheetOpening = true;
  try {
    const info = await sheet.open({ url: found.url });
    if (!info || sheetId !== found.id) {
      return;
    }
    sheetInfo = info;
    describeSheet();
    post({ type: "sheet-opened", id: found.id, elements: info.elements, marked: info.marked });
    await refit();
  } catch (error) {
    if (sheetId === found.id) {
      $(".sp-sheet-info").textContent = t("ritningen kunde inte öppnas", "the sheet could not be opened");
      post({ type: "sheet-failed", id: found.id, message: String(error?.message ?? error) });
    }
  } finally {
    if (sheetId === found.id) {
      sheetOpening = false;
    }
  }
}

$(".sp-fit").addEventListener("click", () => sheet.fit());
$(".sp-class").addEventListener("change", (event) => {
  const found = choices().find((c) => c.key === event.target.value);
  hidden = new Set();
  if (found) {
    void busy(readClass(found));
  } else {
    reading++;
    current = NOTHING();
    kept.class = null;
    save();
    pick = null;
    table.setData({ columns: [], rows: [], emptyText: emptyText() });
    void busy(applyRows());
  }
});
$(".sp-only-box").addEventListener("change", (event) => {
  kept.onlySheet = event.target.checked;
  save();
  void busy(applyRows());
});
$(".sp-clear").addEventListener("click", () => setPick(null, "table"));
$(".sp-export").addEventListener("change", (event) => {
  // A menu, not a choice: it shows "Exportera…" again at once.
  const kind = event.target.value;
  event.target.value = "";
  if (kind) {
    void busy(exportTable(kind));
  }
});
$(".sp-reveal").addEventListener("click", () => post({ type: "reveal" }));
$(".sp-mall-open").addEventListener("click", () => $(".sp-mall-file").click());
$(".sp-mall-file").addEventListener("change", (event) => {
  const files = [...(event.target.files ?? [])];
  event.target.value = "";
  if (files.length > 0) {
    void busy(openMalls(files));
  }
});
$(".sp-mall-remove").addEventListener("click", () => removeMall());
$(".sp-mall-save").addEventListener("click", () => void saveMall());
$(".sp-lookup-open").addEventListener("click", openLookups);
$(".sp-filter-open").addEventListener("click", () => {
  const panel = $(".sp-filter");
  panel.hidden = !panel.hidden;
  if (!panel.hidden) {
    renderFilter();
  }
});
$(".sp-global-open").addEventListener("click", () => {
  const panel = $(".sp-filter");
  if (!panel.hidden && panel.dataset.key === GLOBAL) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  renderFilter(GLOBAL);
});
/**
 * A property dropped on Globalt filter: hidden everywhere at once, as an "or"
 * of the global filter - its value the one dragged from the properties panel
 * (or the picked element's) - without the panel opening (user, 2026-12-01:
 * "så man snabbt kan dölja saker").
 */
async function hideGlobally(key, given) {
  const made = conditionFor(key, given);
  if (made.error) {
    note(made.error);
    return;
  }
  if (made.facet.value?.str === "") {
    note(t("Välj ett element och dra egenskapen från panelen till höger: dess värde är det som döljs", "Pick an element and drag the property from the panel on the right: its value is what is hidden"));
    return;
  }
  let groups = [];
  try {
    groups = groupsOf(kept.globalFilter ?? "").groups;
  } catch {
    // A global filter that does not read: the new condition alone.
  }
  // The new condition a group of its own: every element, whatever class.
  kept.globalFilter = queryOf([...groups, { facets: [made.facet] }]);
  kept.globalFilterOwn = true;
  save();
  hidden = new Set();
  const found = choices().find((c) => c.key === current.key);
  const before = current.globalLeft ?? 0;
  if (found) {
    await readClass(found);
  }
  if (!$(".sp-filter").hidden && $(".sp-filter").dataset.key === GLOBAL) {
    renderFilter(GLOBAL);
  }
  const { text } = facetWords(made.facet);
  say(t(`Dolt globalt: ${text} (${Math.max(0, (current.globalLeft ?? 0) - before)} element till)`, `Hidden globally: ${text} (${Math.max(0, (current.globalLeft ?? 0) - before)} more elements)`), kept.globalFilter);
}

/**
 * The project's global filter (a `project` message from the app): `{ globalFilter, mayShare, by }`, or `{ error }`
 * where saving it for everyone failed. The project's filter is the one used unless the person has one of their own
 * (globalFilterOwn); one saved for everyone becomes the project's, and no longer the person's own.
 */
async function receiveProject(message) {
  if (message.error) {
    sharing = null;
    $(".sp-filter-error").textContent = t(`Kunde inte spara för alla: ${message.error}`, `Could not save for everyone: ${message.error}`);
    renderSaveAsk();
    return;
  }
  projectFilter = {
    globalFilter: typeof message.globalFilter === "string" ? message.globalFilter : null,
    mayShare: Boolean(message.mayShare),
    by: typeof message.by === "string" ? message.by : null,
  };
  if (sharing !== null && projectFilter.globalFilter === sharing) {
    // What was saved for everyone came back: it is the project's now.
    sharing = null;
    kept.globalFilterOwn = false;
    $(".sp-save-ask").hidden = true;
    say(t("Det globala filtret är sparat för alla i projektet", "The global filter is saved for everyone in the project"), projectFilter.globalFilter);
  }
  if (projectFilter.globalFilter !== null && !kept.globalFilterOwn && kept.globalFilter !== projectFilter.globalFilter) {
    kept.globalFilter = projectFilter.globalFilter;
    save();
    hidden = new Set();
    const found = choices().find((c) => c.key === current.key);
    if (found) {
      await readClass(found);
    }
  }
  save();
  if (!$(".sp-filter").hidden && $(".sp-filter").dataset.key === GLOBAL) {
    renderFilter(GLOBAL);
  }
  describe();
}

/** The save question's buttons and what it says of the project's filter now. */
function renderSaveAsk() {
  const all = $(".sp-save-all");
  // Only the project's admins save for everyone (mayShare), and one save at a time.
  all.disabled = !projectFilter?.mayShare || sharing !== null;
  all.textContent = sharing !== null ? t("Sparar…", "Saving…") : t("Ja, för alla i projektet", "Yes, for everyone in the project");
  all.title = projectFilter?.mayShare ? "" : t("Bara projektets administratörer kan spara för alla", "Only the project's admins can save for everyone");
  $(".sp-save-who").textContent = projectFilter?.globalFilter !== null && projectFilter?.globalFilter !== undefined
    ? t(`Projektets filter nu${projectFilter.by ? ` (${projectFilter.by})` : ""}: ${projectFilter.globalFilter || "inget"}`, `The project's filter now${projectFilter.by ? ` (${projectFilter.by})` : ""}: ${projectFilter.globalFilter || "none"}`)
    : t("Projektet har inget eget filter än.", "The project has no filter of its own yet.");
}
$(".sp-filter-save").addEventListener("click", async () => {
  // What is typed and not yet applied is applied first: that is what is saved.
  if ($(".sp-filter-text").value.trim() !== (kept.globalFilter ?? "")) {
    await applyFilter();
  }
  $(".sp-save-ask").hidden = false;
  renderSaveAsk();
});
$(".sp-save-cancel").addEventListener("click", () => {
  $(".sp-save-ask").hidden = true;
});
$(".sp-save-me").addEventListener("click", () => {
  kept.globalFilterOwn = true;
  save();
  $(".sp-save-ask").hidden = true;
  say(t("Det globala filtret är sparat för dig", "The global filter is saved for you"), kept.globalFilter);
});
$(".sp-save-all").addEventListener("click", () => {
  if (!projectFilter?.mayShare || sharing !== null) {
    return;
  }
  // The app saves it for the project and answers with a `project` message (receiveProject).
  sharing = kept.globalFilter ?? "";
  $(".sp-filter-error").textContent = "";
  renderSaveAsk();
  post({ type: "global-filter-save", query: sharing });
});
const globalButton = $(".sp-global-open");
globalButton.addEventListener("dragover", (event) => {
  if ([...(event.dataTransfer?.types ?? [])].includes(DRAG_TYPE)) {
    event.preventDefault();
    event.stopPropagation();
    globalButton.classList.add("sp-drop-target");
  }
});
globalButton.addEventListener("dragleave", () => globalButton.classList.remove("sp-drop-target"));
globalButton.addEventListener("drop", (event) => {
  globalButton.classList.remove("sp-drop-target");
  let data = null;
  try {
    data = JSON.parse(event.dataTransfer.getData(DRAG_TYPE) || "null");
  } catch {
    // Not a property.
  }
  if (data?.key) {
    event.preventDefault();
    event.stopPropagation();
    void hideGlobally(data.key, data.value);
  }
});
/**
 * A property dropped on Filter: the table on screen narrowed to it - the
 * condition added to every group of its filter, so each must also hold it -
 * and applied at once, as Använd does: a mall's query is the mall's from then
 * on (user, 2026-12-03: "dra och släppa Modell på filterknappen", "när jag
 * uppdaterar filtret så ska mallen uppdateras"). Its value is the one dragged
 * (or the picked element's); with none the panel opens on it to be written.
 */
async function narrowFilter(key, given) {
  if (!current.key || current.check) {
    return;
  }
  const made = conditionFor(key, given);
  if (made.error) {
    note(made.error);
    return;
  }
  const filter = filterOf(current.key);
  let groups;
  try {
    groups = groupsOf(filter.query).groups;
  } catch {
    note(t("Filtret kan inte läsas och ändras bara som text: öppna Filter", "The filter does not read and is changed as text only: open Filter"));
    return;
  }
  groups = groups.length === 0 ? [{ facets: [made.facet] }] : groups.map((group) => ({ facets: [...group.facets, { ...made.facet }] }));
  renderFilter(current.key);
  if (made.facet.value?.str === "") {
    $(".sp-filter").hidden = false;
    fbOpen = new Set(groups.map((_, g) => g));
    builderChanged(groups);
    [...$(".sp-fb").querySelectorAll("input[data-value]")].find((input) => !input.value)?.focus();
    return;
  }
  $(".sp-filter-text").value = queryOf(groups);
  await applyFilter();
}
const filterButton = $(".sp-filter-open");
filterButton.addEventListener("dragover", (event) => {
  if ([...(event.dataTransfer?.types ?? [])].includes(DRAG_TYPE)) {
    event.preventDefault();
    event.stopPropagation();
    filterButton.classList.add("sp-drop-target");
  }
});
filterButton.addEventListener("dragleave", () => filterButton.classList.remove("sp-drop-target"));
filterButton.addEventListener("drop", (event) => {
  filterButton.classList.remove("sp-drop-target");
  let data = null;
  try {
    data = JSON.parse(event.dataTransfer.getData(DRAG_TYPE) || "null");
  } catch {
    // Not a property.
  }
  if (data?.key) {
    event.preventDefault();
    event.stopPropagation();
    void narrowFilter(data.key, data.value);
  }
});
$(".sp-filter-shut").addEventListener("click", () => {
  $(".sp-filter").hidden = true;
});
$(".sp-filter-apply").addEventListener("click", () => void applyFilter());
$(".sp-filter-clear").addEventListener("click", () => {
  $(".sp-filter-text").value = "";
  void applyFilter();
});
$(".sp-filter-text").addEventListener("keydown", (event) => {
  // Ctrl+Enter applies; Enter alone is a line, as a query can be long.
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    void applyFilter();
  }
});
/**
 * + Mall: the standard malls (standard-malls.js) to add as tabs - those
 * there already ticked -, a mall file to open, and the table as it is set up
 * kept as a mall of its own (user, 2026-12-02).
 */
function toggleMallMenu(anchor) {
  const open = $(".sp-mall-menu");
  if (open) {
    open.remove();
    return;
  }
  const menu = document.createElement("div");
  menu.className = "sp-mall-menu";
  const canSave = Boolean(current.key) && !current.check;
  const base = kept.baseMall;
  menu.innerHTML = `<button type="button" class="sp-mall-new" data-mall-new${base ? "" : " disabled"} title="${base
    ? escapeHtml(t(`En ny mall som börjar som grundmallen (från ${base.from}):\n${base.query}`, `A new template that starts as the base template (from ${base.from}):\n${base.query}`))
    : t("Spara en grundmall först: ställ upp en tabell och välj Spara tabellen som grundmall", "Save a base template first: set a table up and choose Save the table as the base template")}"><span class="sp-mall-tick">+</span>${t("Ny mall", "New template")}</button>
    <button type="button" data-mall-base${canSave ? "" : " disabled"} title="${t("Tabellen som den är uppställd - filtret, kolumnerna, grupperingen och formaten - blir det som Ny mall börjar från", "The table as it is set up - its filter, columns, grouping and formats - becomes what New template starts from")}"><span class="sp-mall-tick"></span>${base ? t(`Spara tabellen som grundmall (nu: ${escapeHtml(base.from)})`, `Save the table as the base template (now: ${escapeHtml(base.from)})`) : t("Spara tabellen som grundmall", "Save the table as the base template")}</button>
    <div class="sp-mall-menu-line"></div>`
    + `<div class="sp-mall-menu-head">${t("Standardmallar", "Standard templates")}</div>`
    + STANDARD_MALLS.map((mall) => {
      const there = Boolean(kept.malls[`${MALL}${mall.name}`]);
      return `<button type="button" data-standard="${escapeHtml(mall.name)}" title="${escapeHtml(mall.query)}"><span class="sp-mall-tick">${there ? "✓" : ""}</span>${escapeHtml(mall.name)}</button>`;
    }).join("")
    + `<div class="sp-mall-menu-line"></div>
      <button type="button" data-mall-file><span class="sp-mall-tick"></span>${t("Öppna mallfil… (.xlsx, .ito)", "Open template file… (.xlsx, .ito)")}</button>
      <button type="button" data-mall-save${canSave ? "" : " disabled"} title="${t("Tabellen som den är uppställd - filtret, kolumnerna som visas, grupperingen och formaten - sparas som en mall och en flik", "The table as it is set up - its filter, the columns shown, the grouping and the formats - kept as a template and a tab")}"><span class="sp-mall-tick"></span>${t("Spara tabellen som mall…", "Save the table as a template…")}</button>`;
  app.append(menu);
  const box = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, box.top - menu.offsetHeight - 4)}px`;
  const shut = (event) => {
    if (!menu.contains(event.target) && !anchor.contains(event.target)) {
      menu.remove();
      document.removeEventListener("pointerdown", shut, true);
    }
  };
  document.addEventListener("pointerdown", shut, true);
  menu.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (!button || button.disabled) {
      return;
    }
    menu.remove();
    document.removeEventListener("pointerdown", shut, true);
    if (button.dataset.standard) {
      void addStandardMall(button.dataset.standard);
    } else if (button.hasAttribute("data-mall-file")) {
      $(".sp-mall-file").click();
    } else if (button.hasAttribute("data-mall-save")) {
      void saveAsMall();
    } else if (button.hasAttribute("data-mall-new")) {
      newFromBase();
    } else if (button.hasAttribute("data-mall-base")) {
      void saveAsBase();
    }
  });
}

/** Modeller: shown with more than one model open, and how many of them are on. */
function refreshModelsButton() {
  const button = $(".sp-models-open");
  const models = viewer.getModels();
  const on = models.filter((m) => m.shown).length;
  button.hidden = models.length < 2;
  button.textContent = on === models.length ? t(`Modeller (${models.length})`, `Models (${models.length})`) : t(`Modeller (${on}/${models.length})`, `Models (${on}/${models.length})`);
  button.classList.toggle("sp-models-some", on < models.length);
  if (models.length < 2) {
    $(".sp-models-menu")?.remove();
  } else if ($(".sp-models-menu")) {
    drawModelsMenu($(".sp-models-menu"));
  }
}

/** A model can be removed from the menu where the page opens the models itself: not in the app, nor embedded. */
const removable = !webview && !embedded;
const TRASH_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v5M9.2 6.5v5"/></svg>`;

/**
 * Takes the model `id` out of the page (viewer.closeModel), and out of what is opened again next time; the last
 * IFC removed closes everything, as Stäng does.
 */
async function removeModel(id) {
  const key = localKeys.get(id);
  localKeys.delete(id);
  // Its conversion is let go of, unless the same file is open once more.
  if (key && ![...localKeys.values()].includes(key)) {
    keepLocalModels(localModels().filter((one) => one.key !== key));
    browserCache?.drop(key);
  }
  if (viewer.getModels().filter((m) => m.kind === "ifc").length <= 1) {
    receive({ type: "close" });
    return;
  }
  pick = null;
  await viewer.closeModel(id);
  refreshClasses();
  refreshModelsButton();
  describe();
}

/** The models menu's lines: one per model, ticked when it is on, and all of them on or off at once. */
function drawModelsMenu(menu) {
  const models = viewer.getModels();
  menu.innerHTML = `<div class="sp-mall-menu-head">${t("Modeller i 3D", "Models in 3D")}</div>`
    + models.map((m, i) => `<div class="sp-models-row"><label class="sp-models-line" title="${escapeHtml(m.name)}"><input type="checkbox" data-model="${i}"${m.shown ? " checked" : ""} /><span>${escapeHtml(m.name)}</span></label>`
      + (removable && m.kind === "ifc" ? `<button type="button" class="sp-models-remove" data-model-remove="${i}" title="${t("Ta bort modellen", "Remove the model")}" aria-label="${t("Ta bort modellen", "Remove the model")}">${TRASH_ICON}</button>` : "")
      + "</div>").join("")
    + `<div class="sp-mall-menu-line"></div>
      <div class="sp-models-all"><button type="button" data-models-all="1">${t("Alla på", "All on")}</button><button type="button" data-models-all="0">${t("Alla av", "All off")}</button></div>`;
}

/**
 * Modeller: a menu of the models open, each turned on and off in 3D with a
 * click, the menu left open to turn several (user, 2026-12-03).
 */
function toggleModelsMenu(anchor) {
  const open = $(".sp-models-menu");
  if (open) {
    open.remove();
    return;
  }
  const menu = document.createElement("div");
  menu.className = "sp-mall-menu sp-models-menu";
  drawModelsMenu(menu);
  app.append(menu);
  const box = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  const below = box.bottom + 4;
  menu.style.top = `${below + menu.offsetHeight < window.innerHeight - 8 ? below : Math.max(8, box.top - menu.offsetHeight - 4)}px`;
  const shut = (event) => {
    if (!menu.isConnected || (!menu.contains(event.target) && !anchor.contains(event.target))) {
      menu.remove();
      document.removeEventListener("pointerdown", shut, true);
    }
  };
  document.addEventListener("pointerdown", shut, true);
  menu.addEventListener("change", (event) => {
    const box = event.target instanceof HTMLInputElement ? event.target : null;
    const model = box?.dataset.model !== undefined ? viewer.getModels()[Number(box.dataset.model)] : null;
    if (model) {
      viewer.setModelVisible(model.id, box.checked);
      refreshModelsButton();
    }
  });
  menu.addEventListener("click", (event) => {
    const remove = event.target instanceof Element ? event.target.closest("[data-model-remove]") : null;
    if (remove) {
      const model = viewer.getModels()[Number(remove.dataset.modelRemove)];
      if (model) {
        busy(removeModel(model.id)).catch(report);
      }
      return;
    }
    const button = event.target instanceof Element ? event.target.closest("[data-models-all]") : null;
    if (button) {
      for (const m of viewer.getModels()) {
        viewer.setModelVisible(m.id, button.dataset.modelsAll === "1");
      }
      refreshModelsButton();
    }
  });
}
$(".sp-models-open").addEventListener("click", (event) => toggleModelsMenu(event.currentTarget));

/** A standard mall as a tab (again), and shown. */
async function addStandardMall(name) {
  const mall = STANDARD_MALLS.find((one) => one.name === name);
  if (!mall) {
    return;
  }
  const key = `${MALL}${mall.name}`;
  if (!kept.malls[key]) {
    kept.malls = { ...kept.malls, [key]: { ...structuredClone(mall), ...newMallDiscipline() } };
    save();
  }
  chooseTab(key);
}

/** The table as it is set up, as a mall (`{ query, columns }`): written as the export's mall is, and read back. */
async function mallOfTable(name) {
  const input = exportInput();
  const query = current.mall?.query ?? kept.filters?.[current.key] ?? null;
  const file = await buildExport("mall", { ...input, mall: query ? { query } : null });
  return readMall(file.bytes, `${name}.xlsx`, t);
}

/**
 * Grundmall (user, 2026-12-03): the table as it is set up kept as what every
 * new mall starts from - its query, the columns shown, the grouping and the
 * formats. One, replaced when saved again; kept with the rest.
 */
async function saveAsBase() {
  if (!current.key || current.check) {
    return;
  }
  if (kept.baseMall && !confirm(t(`Ersätt grundmallen (från ${kept.baseMall.from}) med tabellen som den är nu?`, `Replace the base template (from ${kept.baseMall.from}) with the table as it is now?`))) {
    return;
  }
  try {
    const mall = await mallOfTable(t("Grundmall", "Base template"));
    kept.baseMall = { query: mall.query, columns: mall.columns, from: current.name };
    save();
    say(t(`Grundmallen är sparad från ${current.name}: Ny mall börjar från den`, `The base template is saved from ${current.name}: New template starts from it`), mall.query);
  } catch (error) {
    say(t("Kunde inte spara grundmallen", "Could not save the base template"), String(error?.message ?? error));
    report(error);
  }
}

/** Ny mall: a mall of its own, named, that starts as the grundmall is - a tab, shown, to be changed from there. */
function newFromBase() {
  const base = kept.baseMall;
  if (!base) {
    return;
  }
  let n = 1;
  while (kept.malls[`${MALL}${t(`Ny mall ${n}`, `New template ${n}`)}`]) {
    n += 1;
  }
  const name = prompt(t("Den nya mallens namn:", "The new template's name:"), t(`Ny mall ${n}`, `New template ${n}`))?.trim();
  if (!name) {
    return;
  }
  const key = `${MALL}${name}`;
  if (kept.malls[key] && !confirm(t(`Det finns redan en mall ${name}. Ersätt den?`, `There is a template ${name} already. Replace it?`))) {
    return;
  }
  kept.malls = { ...kept.malls, [key]: { name, query: base.query, columns: structuredClone(base.columns), ...newMallDiscipline() } };
  delete kept.layouts[key];
  save();
  renderTabs();
  chooseTab(key);
  say(t(`Mallen ${name} är ny, från grundmallen: ändra filtret och kolumnerna`, `The template ${name} is new, from the base template: change its filter and columns`), base.query);
}

/**
 * The table as it is set up, kept as a mall and a tab of its own: written as
 * the export's mall is (mall.js buildExport) and read back (readMall), so the
 * mall is the same one an export would give - the query (the class's own
 * filter, or the mall's), the columns shown, the grouping and the formats.
 */
/** Spara mall (user, 2026-12-22): the open mall takes the table as it is set up now; its name and discipline stay. */
async function saveMall() {
  const key = current.key;
  const was = key ? kept.malls?.[key] : null;
  if (!was || current.check) {
    return;
  }
  try {
    const mall = await mallOfTable(was.name);
    kept.malls = { ...kept.malls, [key]: { ...was, query: mall.query, columns: mall.columns } };
    save();
    say(t(`Mallen ${was.name} är sparad`, `The template ${was.name} is saved`), mall.query);
  } catch (error) {
    say(t("Kunde inte spara mallen", "Could not save the template"), String(error?.message ?? error));
    report(error);
  }
}

async function saveAsMall() {
  if (!current.key || current.check) {
    return;
  }
  const suggested = current.mall ? `${current.mall.name} (kopia)` : current.name;
  const name = prompt(t("Mallens namn:", "The template's name:"), suggested)?.trim();
  if (!name) {
    return;
  }
  const key = `${MALL}${name}`;
  if (kept.malls[key] && !confirm(t(`Det finns redan en mall ${name}. Ersätt den?`, `There is a template ${name} already. Replace it?`))) {
    return;
  }
  try {
    const mall = await mallOfTable(name);
    kept.malls = { ...kept.malls, [key]: { name, query: mall.query, columns: mall.columns, ...newMallDiscipline() } };
    delete kept.layouts[key];
    save();
    renderTabs();
    chooseTab(key);
    say(t(`Mallen ${name} är sparad: den finns som flik och följer med nästa gång`, `The template ${name} is saved: it is a tab and is there next time`), mall.query);
  } catch (error) {
    say(t("Kunde inte spara mallen", "Could not save the template"), String(error?.message ?? error));
    report(error);
  }
}

$(".sp-tabs").addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest(".sp-tab-add")) {
    toggleMallMenu(target.closest(".sp-tab-add"));
    return;
  }
  const close = target?.closest("[data-tab-close]");
  if (close) {
    removeMall(close.dataset.tabClose);
    return;
  }
  const tab = target?.closest("[data-tab]");
  if (tab && !tab.classList.contains("sp-tab-on")) {
    chooseTab(tab.dataset.tab);
  }
});
// The discipline picker: the malls shown; "Ny disciplin…" asks for a code (A1, K1, E1…).
$(".sp-tabs").addEventListener("change", (event) => {
  const select = event.target instanceof HTMLSelectElement && event.target.classList.contains("sp-disc") ? event.target : null;
  if (!select) {
    return;
  }
  let code = select.value;
  if (code === "+") {
    code = (prompt(t("Disciplinkod (t.ex. A1, K1, E1):", "Discipline code (e.g. A1, K1, E1):"), "") ?? "").trim().toUpperCase();
    if (!code) {
      renderTabs();
      return;
    }
  }
  kept.discipline = code || null;
  save();
  renderTabs();
  say(code
    ? t(`Mallarna för ${code}. Nya mallar hör till ${code}. Högerklicka en flik för att byta dess disciplin.`, `The templates of ${code}. New templates belong to ${code}. Right-click a tab to change its discipline.`)
    : t("Alla mallar", "All templates"));
});
// A mall tab right-clicked: its discipline.
$(".sp-tabs").addEventListener("contextmenu", (event) => {
  const tab = event.target instanceof Element ? event.target.closest("[data-tab]") : null;
  const key = tab?.dataset.tab;
  if (!key || !kept.malls?.[key]) {
    return;
  }
  event.preventDefault();
  const mall = kept.malls[key];
  const answer = prompt(
    t(`Disciplin för mallen ${mall.name} (t.ex. A1, K1; tomt = ingen):`, `Discipline of the template ${mall.name} (e.g. A1, K1; empty = none):`),
    mall.discipline ?? kept.discipline ?? "");
  if (answer !== null) {
    setMallDiscipline(key, answer.trim().toUpperCase());
  }
});
// The mode switch: the model check, or back to the QTO tab last used (a class's, or a mall's still there).
$(".sp-modes").addEventListener("click", (event) => {
  const button = event.target instanceof Element ? event.target.closest(".sp-mode") : null;
  if (!button || button.classList.contains("sp-mode-on")) {
    return;
  }
  if (button.dataset.mode === "check") {
    chooseTab(CHECK);
    return;
  }
  const back = choices().some((c) => !c.check && c.key === kept.lastQto) ? kept.lastQto : "";
  chooseTab(back);
});
// A workbook dropped on the table is a mall opened.
const tablePane = $(".sp-table");
const carriesFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes("Files");
tablePane.addEventListener("dragover", (event) => {
  if (carriesFiles(event)) {
    event.preventDefault();
    tablePane.classList.add("sp-dropping");
  }
});
tablePane.addEventListener("dragleave", () => tablePane.classList.remove("sp-dropping"));
tablePane.addEventListener("drop", (event) => {
  tablePane.classList.remove("sp-dropping");
  const files = [...(event.dataTransfer?.files ?? [])].filter((f) => /\.(xlsx|ito)$/i.test(f.name));
  if (carriesFiles(event)) {
    event.preventDefault();
  }
  if (files.length > 0) {
    void busy(openMalls(files));
  }
});

// In a plain browser there is no app to open models: the page opens the person's own files, read in
// slices straight from disk (sources.js `{ file }`), each added to those already open. In the app the
// app does this (its Öppna IFC and its drop), so none of it is there.
let localOpened = 0;
function openIfcs(files) {
  const ifcs = [...files].filter((f) => /\.ifc$/i.test(f.name));
  const kept = localModels();
  for (const file of ifcs) {
    opening++;
    $(".sp-model-hint").hidden = true;
    // The same file (name, size, time) is the same conversion: read from the browser's cache, else made and kept there.
    const key = `local:${file.name}|${file.size}|${file.lastModified}`;
    if (!kept.some((one) => one.key === key)) {
      kept.push({ key, name: file.name });
    }
    const id = `local-${++localOpened}`;
    localKeys.set(id, key);
    viewer.open({ id, name: file.name, file, cacheKey: key }).catch(() => {
      // Already told: the viewer's "failed" event is posted above.
    });
  }
  keepLocalModels(kept);
  if (ifcs.length > 0) {
    refreshClasses();
    describe();
  }
  return ifcs.length;
}
if (!webview && !embedded) {
  $(".sp-ifc-open").addEventListener("click", () => $(".sp-ifc-file").click());
  $(".sp-ifc-file").addEventListener("change", (event) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    openIfcs(files);
  });
  $(".sp-ifc-close").addEventListener("click", () => {
    // Closed: not opened again, and the conversions let go of.
    for (const { key } of localModels()) {
      void browserCache.drop(key);
    }
    keepLocalModels([]);
    receive({ type: "close" });
  });
  // IFC files dropped anywhere on the page; a workbook on the table is still a mall (above).
  window.addEventListener("dragover", (event) => {
    if (carriesFiles(event)) {
      event.preventDefault();
    }
  });
  window.addEventListener("drop", (event) => {
    if (carriesFiles(event)) {
      event.preventDefault();
      openIfcs(event.dataTransfer?.files ?? []);
    }
  });
}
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
  // Another model: the sheet is fitted to what is open now.
  if (sheetInfo) {
    void busy(refit());
  }
});
viewer.on("failed", () => {
  opening = Math.max(0, opening - 1);
  refreshClasses();
});
// The Box on or off (the event also says every move of a side): the rooms it is around are drawn whole, or as before.
viewer.on("section-box", ({ on }) => {
  if (Boolean(on) !== boxed) {
    boxed = Boolean(on);
    busy(showModel()).catch(report);
  }
});
viewer.on("select", ({ item }) => {
  pickedItem = item ?? null;
  if (item && !current.byGuid.has(item.guid)) {
    // Not a row of the table (another class): its properties are still shown, to see what a class has.
    showProps(item.guid);
  }
  if (item) {
    pickOne(item.guid, "model");
  } else if (pick) {
    setPick(null, "model");
  }
});

// ------------------------------------------------------------- the splitters

const panes = [...app.querySelectorAll(".sp-pane")];
/**
 * The splitters of the take-off layout (sp-qto): the second lies between the model and the table under it and
 * sets the table's height; the first, between the sheet and the model, the sheet's share of the row. Kept as
 * `kept.qto` = { table: px, sheet: 0..1 }.
 */
function applyQtoSplit() {
  const { table: height, sheet: share } = kept.qto ?? {};
  if (Number.isFinite(height)) {
    app.style.setProperty("--sp-table-h", `${height}px`);
  }
  if (Number.isFinite(share)) {
    app.style.setProperty("--sp-sheet-fr", `${share}fr`);
    app.style.setProperty("--sp-model-fr", `${1 - share}fr`);
  }
}
function dragQtoSplit(split, event) {
  const vertical = split.dataset.split === "1";
  const box = app.getBoundingClientRect();
  const model = $(".sp-model").getBoundingClientRect();
  const sheetBox = $(".sp-sheet").getBoundingClientRect();
  split.setPointerCapture(event.pointerId);
  app.classList.add("sp-dragging", vertical ? "sp-dragging-v" : "sp-dragging-h");
  const MIN = 120;
  const move = (e) => {
    kept.qto = { ...(kept.qto ?? {}) };
    if (vertical) {
      kept.qto.table = Math.round(Math.max(MIN, Math.min(box.height - MIN, box.bottom - e.clientY)));
    } else {
      const total = sheetBox.width + model.width;
      kept.qto.sheet = Math.max(0.1, Math.min(0.9, (e.clientX - sheetBox.left) / total));
    }
    applyQtoSplit();
  };
  const up = () => {
    split.removeEventListener("pointermove", move);
    split.removeEventListener("pointerup", up);
    split.removeEventListener("pointercancel", up);
    app.classList.remove("sp-dragging", "sp-dragging-v", "sp-dragging-h");
    save();
  };
  split.addEventListener("pointermove", move);
  split.addEventListener("pointerup", up);
  split.addEventListener("pointercancel", up);
}

for (const split of app.querySelectorAll(".sp-split")) {
  split.addEventListener("pointerdown", (event) => {
    if (app.classList.contains("sp-qto")) {
      dragQtoSplit(split, event);
      return;
    }
    const index = Number(split.dataset.split);
    // The open views on either side: with the model's closed, the first splitter stands between the sheet and the table.
    const left = panes.slice(0, index + 1).reverse().find((pane) => !pane.hidden);
    const right = panes.slice(index + 1).find((pane) => !pane.hidden);
    if (!left || !right) {
      return;
    }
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
      // From a host page (`?embed`): a viewer source as it is, its conversion kept in the browser (browser-cache.js).
      viewer.open(message.source ? { id: message.id, name: message.name, ...message.source } : sourceOf(message, offered)).catch(() => {
        // Already told: the viewer's "failed" event is posted above.
      });
      break;
    case "close":
      offered.clear();
      opening = 0;
      reading++;
      pick = null;
      hidden = new Set();
      current = NOTHING();
      fits = [];
      foreign = new Set();
      placed = new Map();
      tags = new Map();
      tagsFor = null;
      busy(viewer.close().then(refreshClasses).then(describeSheet)).catch(report);
      break;
    // The project's global filter, and the answer to one saved for everyone (receiveProject).
    case "project":
      receiveProject(message);
      break;
    case "sheets":
      sheets = Array.isArray(message.sheets) ? message.sheets : [];
      // `current` null is a choice too: no sheet, the whole model.
      void busy(showSheet(message.current ?? null));
      break;
    case "panes":
      setPanes({ sheet: message.sheet !== false, model: message.model !== false, table: message.table !== false });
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
  viewer,
  sent,
  receive,
  sheet,
  table,
  page: () => ({
    sheetId, sheetInfo, class: current.key, rows: current.rows, listed: listed(), pick, checked: [...checked], hidden: [...hidden],
    fits, placed: [...placed.keys()], tags: [...tags.values()].reduce((sum, own) => sum + own.size, 0),
    foreign: [...foreign], shown, visible: layout(), boxed, boxRooms: [...boxRooms],
  }),
  /** Puts rows out or back, as the eye of a row or of a group does. */
  hide: (guids, off = true) => hideRows(guids, off),
  /** Lights one element of the table, as a click on its row does. */
  light: (guid) => pickOne(guid, "table"),
  /** An export as the file it would be: `{ name, bytes, type }`, without saving it. */
  export: (kind) => buildExport(kind, exportInput()),
  exportTable,
  /** Opens a mall from its bytes, as the person's file would be: `name` is the file's. */
  openMall: (bytes, name) => openMall(new File([bytes], name)),
  removeMall,
  /** Resolves once the page and the viewer have nothing left in flight, and a frame has been drawn after it. */
  idle: async () => {
    for (;;) {
      if (working.size > 0) {
        await Promise.allSettled([...working]);
      } else if (viewer.debug.busy) {
        await viewer.debug.settled();
      } else {
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)));
        if (working.size === 0 && !viewer.debug.busy) {
          return;
        }
      }
    }
  },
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
  // What was open from the disk last time: opened again from the browser's cache, without its IFC.
  if (asked.length === 0 && !embedded) {
    viewer.ready.then(async () => {
      const kept = [];
      for (const one of localModels()) {
        if (await browserCache.has(one.key)) {
          kept.push(one);
        }
      }
      keepLocalModels(kept);
      for (const { key, name } of kept) {
        opening++;
        $(".sp-model-hint").hidden = true;
        const id = `local-${++localOpened}`;
        localKeys.set(id, key);
        viewer.open({ id, name, cacheKey: key }).catch(() => {
          // The kept conversion would not load (the viewer dropped it): not opened again.
          keepLocalModels(localModels().filter((one) => one.key !== key));
        });
      }
      if (kept.length > 0) {
        refreshClasses();
        describe();
      }
    }).catch(report);
  }
  const pdfs = query.getAll("sheet");
  if (pdfs.length > 0) {
    receive({ type: "sheets", sheets: pdfs.map((url, i) => ({ id: String(i + 1), name: decodeURIComponent(url.split("/").pop()), url })), current: "1" });
  }
}

reportErrors();
describe();
refreshClasses();

viewer.ready.then(() => post({ type: "ready", format: FORMAT, protocol: PROTOCOL }));
