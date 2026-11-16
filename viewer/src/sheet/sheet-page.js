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
 */

import { FORMAT, createViewer } from "../viewer.js";
import { PROTOCOL } from "../protocol.js";
import { createAppCache, listen, post, reportErrors, saveFile, sent, sourceOf, webview } from "../host.js";
import { classKey } from "../filter.js";
import { hasSubclasses } from "../engine/schema.js";
import { buildExport, readMall, tableFromMall } from "./mall.js";
import { buildTable, tableBuilder, wholeLayout } from "./rows.js";
import { classesOf, contextOf, readQuery, selectRows, unreadOf } from "./selector.js";
import { boxOutline, fitModels, footprint, foreignModels, heightBand, inView, plan } from "./fit.js";
import { createSheetView } from "./sheet-view.js";
import { createTable } from "./table.js";
import { createPropsPanel } from "./props-panel.js";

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
const STATE_KEY = "modellvisaren.sheet.state";

const app = document.getElementById("app");
app.dataset.theme = query.get("theme") === "light" ? "light" : "dark";
// In a plain browser the page is a take-off as Solibri lays one out: the model with the picked element's
// properties beside it, the table under both (sheet.css .sp-qto). In the app the views stand side by side,
// as the app's own pane buttons expect; `?layout=app` gives a browser that layout too (the canary checks it there).
const takeOff = !webview && query.get("layout") !== "app";
app.classList.toggle("sp-qto", takeOff);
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
    <div class="sp-hint sp-model-hint">${webview
      ? t("Öppna en IFC-modell.", "Open an IFC model.")
      : t("Öppna en eller flera IFC-modeller med Öppna IFC…, eller dra hit filerna.", "Open one or more IFC models with Open IFC…, or drag the files here.")}</div>
  </section>
  ${takeOff ? `<section class="sp-props"></section>` : ""}
  <div class="sp-split" data-split="1"></div>
  <section class="sp-pane sp-table" style="flex-grow:40">
    <div class="sp-bar">
      ${webview ? "" : `<button type="button" class="sp-ifc-open" title="${t("Öppna en eller flera IFC-filer. De läggs till de som redan är öppna; filerna kan också dras hit.", "Open one or more IFC files. They are added to those already open; the files can be dragged here too.")}">${t("Öppna IFC…", "Open IFC…")}</button>
      <input type="file" class="sp-ifc-file" accept=".ifc" multiple hidden />
      <button type="button" class="sp-ifc-close" title="${t("Stäng alla modeller", "Close every model")}" disabled>${t("Stäng", "Close")}</button>`}
      <select class="sp-class" title="${t("IFC-klass", "IFC class")}"></select>
      <label class="sp-only"><input type="checkbox" class="sp-only-box" checked /> <span class="sp-only-text"></span></label>
      <span class="sp-count"></span>
      <span class="sp-grow"></span>
      <span class="sp-table-tools"></span>
      <span class="sp-saved" hidden><span class="sp-saved-text"></span><button type="button" class="sp-reveal" hidden>${t("Visa i mappen", "Show in folder")}</button></span>
      <span class="sp-mall-note" hidden></span>
      <span class="sp-note" hidden></span>
      <button type="button" class="sp-mall-remove" hidden title="${t("Ta bort mallen ur listan", "Remove the template from the list")}">${t("Ta bort mall", "Remove template")}</button>
      <button type="button" class="sp-mall-open" title="${t("Öppna en mall (Template *.xlsx, eller en tabell som exporterats härifrån): tabellen ställs upp som den säger - frågan, kolumnerna, grupperingen och formaten - och följer med när den exporteras. Den finns kvar i listan för nästa modell.", "Open a template (Template *.xlsx, or a table exported from here): the table is set up as it says - the query, the columns, the grouping and the formats - and they go with it when it is exported. It stays in the list for the next model.")}">${t("Mall…", "Template…")}</button>
      <input type="file" class="sp-mall-file" accept=".xlsx" hidden />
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
    <div class="sp-bar sp-pickbar" hidden>
      <span class="sp-pick"></span>
      <span class="sp-grow"></span>
      <button type="button" class="sp-clear">${t("Rensa", "Clear")}</button>
    </div>
    <div class="sp-fill" id="table"></div>
  </section>`;
const $ = (selector) => app.querySelector(selector);

// ------------------------------------------------------------------- state

/**
 * What is kept between sessions: by the app (a `state` message), or by
 * localStorage in the bench. `malls`: the malls opened in the table, by their
 * key in the list (MALL + name), each as readMall gave it - kept, so that one
 * set up once is there for every model after.
 */
let kept = { class: null, onlySheet: true, checked: [], layouts: {}, split: null, malls: {} };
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
  kept = { ...kept, ...value, layouts: { ...(value.layouts ?? {}) }, malls: { ...(value.malls ?? {}) } };
  checked = new Set(Array.isArray(kept.checked) ? kept.checked : []);
  $(".sp-only-box").checked = kept.onlySheet !== false;
  applyQtoSplit();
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
    const own = buildTable([pickedItem], { classes: classNames });
    if (!row || own.columns.length > columns.length) {
      columns = own.columns;
      row = own.rows[0];
    }
  }
  if (!row) {
    props.clear();
    return;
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
const NOTHING = () => ({ key: null, name: "", unit: "", count: 0, classes: null, rows: [], byGuid: new Map(), mall: null });
let current = NOTHING();
let reading = 0;
/** What is lit: `{ column, value, guids, guid }`, or null. */
let pick = null;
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
  return [...whole, ...classes, ...malls];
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
    + classes.filter((c) => !c.mall).map(option).join("")
    + (malls.length > 0 ? `<optgroup label="${t("Mallar", "Templates")}">${malls.map(option).join("")}</optgroup>` : "");
  select.disabled = classes.length === 0;
  $(".sp-model-hint").hidden = viewer.getModels().length > 0 || opening > 0;
  if ($(".sp-ifc-close")) {
    $(".sp-ifc-close").disabled = viewer.getModels().length === 0 && opening === 0;
  }
  const found = classes.find((c) => c.key === wanted) ?? classes[0];
  select.value = found ? found.key : "";
  if (found && (found.key !== current.key || found.count !== current.count)) {
    void readClass(found);
  } else if (!found && current.key) {
    current = NOTHING();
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
  // Of several classes: the whole building, or what a mall's query asks for. Every row then says its class.
  const several = whole || Boolean(mall);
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
  save();
  pick = null;
  $(".sp-saved").hidden = true;
  showMallNote(null);
  $(".sp-count").textContent = t("läser …", "reading …");
  const classNames = new Map(viewer.getClasses().map((c) => [c.key, c.name]));
  const builder = tableBuilder({ classes: several ? classNames : null });
  let before = 0;
  for (const one of several ? found.classes : [found]) {
    const items = await viewer.readClass(one.key, {
      progress: (done) => {
        if (mine === reading) {
          $(".sp-count").textContent = t(`läser ${before + done} av ${found.count}`, `reading ${before + done} of ${found.count}`);
        }
      },
    });
    if (mine !== reading) {
      return;
    }
    builder.add(items);
    before += one.count;
  }
  let built = builder.table();
  let layout = kept.layouts[found.key] ?? (whole ? wholeLayout(built.columns, built.rows) : undefined);
  if (mall) {
    // The rows the mall's query selects, and its columns, types and formats over them (selector.js, mall.js).
    try {
      const ctx = contextOf(built.columns, { classNames });
      const rows = selectRows(readQuery(mall.query), built.rows, ctx);
      const set = tableFromMall(mall, { columns: built.columns, rows }, ctx);
      built = { columns: set.columns, rows };
      layout = kept.layouts[found.key] ?? set.layout;
      showMallNote(set.missing);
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
  const guids = current.key ? listed().filter((row) => !hidden.has(row.guid)).map((row) => row.guid) : null;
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
  viewer.setBoxTarget(pick ? pick.guids : null).catch(report);
  if (model && boxed) {
    showModel().catch(report);
  }
  const mine = [...current.byGuid.keys()];
  const litOnly = mine.filter((guid) => lit.has(guid));
  const done = mine.filter((guid) => checked.has(guid) && !lit.has(guid));
  // The later a colour stands, the more it counts (model.paint): the groups' first, so what is lit or checked shows over them.
  viewer.setGuidColours([
    ...groupColours,
    ...(done.length > 0 ? [{ guids: done, colour: CHECKED }] : []),
    ...(litOnly.length > 0 ? [{ guids: litOnly, colour: LIT }] : []),
  ]).catch(report);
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
async function openMall(file) {
  try {
    const mall = await readMall(new Uint8Array(await file.arrayBuffer()), file.name, t);
    const parsed = readQuery(mall.query);
    const unread = unreadOf(parsed);
    if (unread.length > 0) {
      throw new Error(t(
        `Mallens fråga ber om det tabellen inte har att gå på (${unread.join("; ")}): material, klassificering, plats, grupp och förälder jämförs inte här. Frågan: ${mall.query}`,
        `The template's query asks for what the table has nothing to go on for (${unread.join("; ")}): material, classification, location, group and parent are not compared here. The query: ${mall.query}`,
      ));
    }
    const key = `${MALL}${mall.name}`;
    kept.malls = { ...kept.malls, [key]: { name: mall.name, query: mall.query, columns: mall.columns } };
    delete kept.layouts[key];
    kept.class = key;
    save();
    hidden = new Set();
    const found = choices().find((c) => c.key === key);
    say(found
      ? t(`Mallen ${mall.name} är öppnad${parsed.swapped ? " (dess enkla citattecken lästa som dubbla)" : ""}`, `The template ${mall.name} is open${parsed.swapped ? " (its single quotes read as double ones)" : ""}`)
      : t(`Mallen ${mall.name} är sparad i listan: öppna en modell.`, `The template ${mall.name} is kept in the list: open a model.`), mall.query);
    refreshClasses();
    if (found) {
      $(".sp-class").value = key;
      await readClass(found);
      say(t(`Mallen ${mall.name}: ${current.rows.length} element`, `The template ${mall.name}: ${current.rows.length} elements`), mall.query);
    }
  } catch (error) {
    say(t("Kunde inte läsa mallen", "Could not read the template"), String(error?.message ?? error));
    report(error);
  }
}

/** Takes the mall on screen out of the list, and how it was arranged with it. */
function removeMall() {
  if (!current.mall) {
    return;
  }
  delete kept.malls[current.key];
  delete kept.layouts[current.key];
  kept.malls = { ...kept.malls };
  kept.class = null;
  reading++;
  current = NOTHING();
  hidden = new Set();
  showMallNote(null);
  save();
  refreshClasses();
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
  count.textContent = current.key
    ? t(`${rows.length} av ${current.rows.length} ${current.unit} · ${columns} kolumner`,
      `${rows.length} of ${current.rows.length} ${current.unit} · ${columns} columns`)
    : "";
  $(".sp-export").disabled = !current.key;
  $(".sp-mall-remove").hidden = !current.mall;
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
    applyRows().then(() => (pick ? viewer.frameGuids(pick.guids) : null)).catch(report);
  }
}

/**
 * Lights `next` in all three views and brings it into view in the two the
 * person did not just click in (`from`: "table", "sheet" or "model").
 */
function setPick(next, from) {
  pick = next && next.guids.length > 0 ? next : null;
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
    viewer.frameGuids(pick.guids).catch(report);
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
    void readClass(found);
  } else {
    reading++;
    current = NOTHING();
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
$(".sp-export").addEventListener("change", (event) => {
  // A menu, not a choice: it shows "Exportera…" again at once.
  const kind = event.target.value;
  event.target.value = "";
  if (kind) {
    void exportTable(kind);
  }
});
$(".sp-reveal").addEventListener("click", () => post({ type: "reveal" }));
$(".sp-mall-open").addEventListener("click", () => $(".sp-mall-file").click());
$(".sp-mall-file").addEventListener("change", (event) => {
  const [file] = event.target.files ?? [];
  event.target.value = "";
  if (file) {
    void openMall(file);
  }
});
$(".sp-mall-remove").addEventListener("click", removeMall);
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
  const file = [...(event.dataTransfer?.files ?? [])].find((f) => /\.xlsx$/i.test(f.name));
  if (carriesFiles(event)) {
    event.preventDefault();
  }
  if (file) {
    void openMall(file);
  }
});

// In a plain browser there is no app to open models: the page opens the person's own files, read in
// slices straight from disk (sources.js `{ file }`), each added to those already open. In the app the
// app does this (its Öppna IFC and its drop), so none of it is there.
let localOpened = 0;
function openIfcs(files) {
  const ifcs = [...files].filter((f) => /\.ifc$/i.test(f.name));
  for (const file of ifcs) {
    opening++;
    $(".sp-model-hint").hidden = true;
    viewer.open({ id: `local-${++localOpened}`, name: file.name, file }).catch(() => {
      // Already told: the viewer's "failed" event is posted above.
    });
  }
  if (ifcs.length > 0) {
    refreshClasses();
    describe();
  }
  return ifcs.length;
}
if (!webview) {
  $(".sp-ifc-open").addEventListener("click", () => $(".sp-ifc-file").click());
  $(".sp-ifc-file").addEventListener("change", (event) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    openIfcs(files);
  });
  $(".sp-ifc-close").addEventListener("click", () => receive({ type: "close" }));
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
    void refit();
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
    showModel().catch(report);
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
      current = NOTHING();
      fits = [];
      foreign = new Set();
      placed = new Map();
      tags = new Map();
      tagsFor = null;
      viewer.close().then(refreshClasses).then(describeSheet).catch(report);
      break;
    case "sheets":
      sheets = Array.isArray(message.sheets) ? message.sheets : [];
      // `current` null is a choice too: no sheet, the whole model.
      void showSheet(message.current ?? null);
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
