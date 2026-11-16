/**
 * The element table: the rows of one IFC class, grouped, summed, sorted and
 * searched (rows.js does the arithmetic), with an eye and a checkmark per row.
 *
 * Drawn by hand, like the filter panel, and only the rows in view: a class can
 * hold tens of thousands of elements, and the table must not care. Every row
 * is the same height, so which rows are in view is a division.
 *
 * The table owns how it is arranged (columns shown, grouping, sorting, search,
 * which groups are open). The host owns what is lit, checked and hidden, and
 * is told what the person does: `onPick`, `onCheck`, `onHide`, `onLayout`.
 */

import {
  distinctOf, filterRows, formatCell, groupPath, groupRows, mergedList, numericColumns, rowsInOrder, sortRows, summedColumns,
  sumsOf,
} from "./rows.js";
import { FORMAT_PRESETS, formatterOf, formattersOf } from "./format.js";

const ROW = 28;
/** Values a merged row's cell lists before it says how many more there are; all of them are in its hover. */
const MERGED_SHOWN = 4;
const WIDTH = 150;
const FIRST_WIDTH = 250;
const PIN_WIDTH = 68;
/** Rows drawn beyond the view, each way, so a scroll step shows no gap. */
const OVERSCAN = 8;

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/**
 * The colours the groups are drawn in, in the model, when *Färga* is on: one
 * each, in the table's order, again from the first when there are more groups.
 * None is near the amber of what is lit or the green of what is checked
 * (sheet-page.js LIT and CHECKED), which are drawn over them.
 */
export const GROUP_COLOURS = [
  "#4e79a7", "#e15759", "#76b7b2", "#b07aa1", "#9c755f", "#ff9da7", "#17becf", "#d62728",
  "#9467bd", "#e377c2", "#1f3b73", "#bcbd22", "#8c564b", "#aec7e8", "#ff9896", "#c5b0d5",
  "#7f7f7f", "#9edae5", "#843c39", "#7b4173", "#5254a3", "#bd9e39", "#ad494a", "#6b6ecf",
];

/**
 * The innermost groups of `groups` (rows.js groupRows), in the order the table
 * lists them, each with its colour: `[{ key, guids, colour }]`. The innermost
 * are what a row of a take-off is - one of every combination of the columns
 * grouped on - so each gets its own colour, as Solibri gives each row one.
 */
export function groupColours(groups) {
  const out = [];
  const walk = (list) => {
    for (const g of list) {
      if (g.groups.length > 0) {
        walk(g.groups);
      } else {
        out.push({ key: g.key, guids: g.guids, colour: GROUP_COLOURS[out.length % GROUP_COLOURS.length] });
      }
    }
  };
  walk(groups);
  return out;
}

/** What a dragged column carries: `{ key, from }`, from "head" (a header) or "list" (the properties). */
export const DRAG_TYPE = "application/x-mv-column";

/**
 * `columns` in the person's `order` (keys): those it names first, as it names
 * them, then the others as they came. Pure, for test/table.test.mjs.
 */
export function inOrder(columns, order) {
  if (order.length === 0) {
    return columns;
  }
  const rank = new Map(order.map((key, i) => [key, i]));
  return columns
    .map((c, i) => ({ c, i, r: rank.has(c.key) ? rank.get(c.key) : order.length + i }))
    .sort((a, b) => a.r - b.r)
    .map(({ c }) => c);
}

/** The formats that can be read, by key; one that cannot (a scale by no number) shows the values as they are. */
function safeFormatters(formats) {
  const out = new Map();
  for (const [key, text] of Object.entries(formats)) {
    try {
      for (const [k, made] of formattersOf({ [key]: text })) {
        out.set(k, made);
      }
    } catch {
      // Said on the field (formatHint); the export says it too.
    }
  }
  return out;
}

/**
 * How the table's lines are laid out, from the columns shown and which of them
 * are summed: `{ widths, labelSpan, sumInLabel }`.
 *
 * The label of a group's row, and of the total's, reaches up to the first
 * summed column, so the sums stay in their columns: across `labelSpan`
 * columns. When the very FIRST column is the summed one there is nothing
 * before it to reach across, and the label stood where its sum was to stand:
 * a table of quantities alone, grouped on a column that is not shown, had no
 * area on any group's row (seen in 1.0.42, the set-up a mall is made from).
 * Then the two share the first column's cell, the label to the left and the
 * sum at its right end, where that column's numbers stand (`sumInLabel`), and
 * the column is a column's width wider, so the label keeps the room it has
 * everywhere else.
 *
 * `room`: the width the table has (its scrolling view, without a scroll bar).
 * Where the columns and the pinned eye and checkbox do not reach across it,
 * the columns are widened, each by its share of what is left, to its right
 * edge (user, 2026-11-11: "the table fill out the entire side"). Where they
 * reach past it they keep their widths, and the table scrolls sideways.
 */
export function lineLayout(columns, summed, room = 0) {
  const firstSum = columns.findIndex((c) => summed.has(c.key));
  const sumInLabel = firstSum === 0;
  const widths = columns.map((c, i) => (i === 0 ? FIRST_WIDTH + (sumInLabel ? WIDTH : 0) : WIDTH));
  const used = widths.reduce((sum, w) => sum + w, 0);
  const spare = Math.floor(room) - PIN_WIDTH - used;
  if (spare > 0 && used > 0) {
    // In whole pixels, each in proportion to its width; what the rounding leaves goes to the last.
    let given = 0;
    for (let i = 0; i < widths.length; i++) {
      const more = i === widths.length - 1 ? spare - given : Math.floor((spare * widths[i]) / used);
      widths[i] += more;
      given += more;
    }
  }
  return {
    widths,
    labelSpan: Math.max(1, firstSum < 0 ? columns.length : firstSum),
    sumInLabel,
  };
}

const EYE = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8Z" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8Z" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M2.5 13.5 13.5 2.5" stroke="currentColor" stroke-width="1.4"/></svg>';
/** Group on this column (the header's icon): rows with the same value merge into one. */
const GROUP_ICON = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M2 3h12M2 8h12M2 13h12" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M5 5.5 8 3l3 2.5M5 10.5 8 13l3-2.5" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>';
/** Hide this column (the header's cross, on hover); Ctrl+Z brings it back. */
const CROSS = '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>';
/** A summed column (a quantity): its header and its merged rows' sums carry it. */
const SUM_MARK = "Σ";
/** How many column changes Ctrl+Z can take back. */
const UNDO_DEPTH = 50;
const GEAR ='<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M9.1 1l.4 1.9c.4.1.8.3 1.200.5l1.600-1 1.300 1.300-1 1.600c.2.4.4.8.5 1.200l1.900.4v1.900l-1.900.4c-.1.4-.3.8-.5 1.200l1 1.600-1.300 1.300-1.600-1c-.4.2-.8.4-1.200.5L9.100 15H7l-.5-1.900c-.4-.1-.8-.3-1.200-.5l-1.600 1-1.300-1.300 1-1.600c-.2-.4-.4-.8-.5-1.200L1 9.100V7l1.900-.5c.1-.4.3-.8.5-1.200l-1-1.600 1.300-1.300 1.600 1c.4-.2.8-.4 1.200-.5L7 1h2.100ZM8 5.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5Z"/></svg>';

/**
 * Puts a table in `container`, which it fills.
 *
 * options: `t(sv, en)` for its texts, the callbacks above, and `toolbar`: an
 * element of the host's to put the table's own controls in (Färga, the search,
 * the gear), so the table needs no bar of its own; without one it has a bar.
 *
 * GROUPING IS A TAKE-OFF, as in Solibri (user, 2026-11-16): the icon in a
 * column's header groups on it, and the rows with the same value - the same
 * combination, grouped on several - merge into one. In that row a summed
 * column (a quantity) shows its sum and any other column every value its
 * elements have, in one cell: the rules the export writes a grouped table by
 * (ifccsv.js designOf: SUM and CONCAT). A merged row folds out to its elements.
 */
export function createTable(container, {
  t, onPick = () => {}, onCheck = () => {}, onHide = () => {}, onLayout = () => {}, onColours = () => {}, onMissing = () => {},
  toolbar = null,
}) {
  const root = document.createElement("div");
  root.className = "tb-root";
  root.innerHTML = `
    <div class="tb-bar">
      <span class="tb-tools">
        <button type="button" class="tb-colour" title="${t("Färga varje ihopslagen rad i modellen", "Colour every merged row in the model")}">${t("Färga", "Colour")}</button>
        <input type="search" class="tb-search" placeholder="${t("Sök…", "Search…")}" />
        <button type="button" class="tb-gear" title="${t("Kolumner", "Columns")}">${GEAR}</button>
      </span>
    </div>
    <div class="tb-main">
      <div class="tb-columns" hidden>
        <div class="tb-columns-bar">
          <input type="search" class="tb-columns-search" placeholder="${t("Filtrera kolumner…", "Filter columns…")}" />
          <button type="button" class="tb-columns-all">${t("Visa alla", "Show all")}</button>
          <button type="button" class="tb-columns-none">${t("Dölj alla", "Hide all")}</button>
        </div>
        <div class="tb-columns-tip">${t(
          "Dra en egenskap till tabellens rubrik för att lägga den där. Ikonen i en rubrik grupperar på kolumnen. Dra en rubrik hit för att dölja den.",
          "Drag a property onto the table's header to put it there. The icon in a header groups by the column. Drag a header here to hide it.",
        )}</div>
        <div class="tb-columns-list"></div>
        <datalist class="tb-format-presets">${FORMAT_PRESETS.map((p) => `<option value="${escape(p.text)}">${escape(t(p.sv, p.en))}</option>`).join("")}</datalist>
      </div>
      <div class="tb-scroll" tabindex="0">
        <div class="tb-head"></div>
        <div class="tb-total"></div>
        <div class="tb-body"><div class="tb-window"></div></div>
        <div class="tb-empty" hidden></div>
      </div>
    </div>`;
  container.append(root);
  const $ = (selector) => root.querySelector(selector);
  // The controls into the host's bar, where it has one: the table is then the header and the rows alone.
  const tools = $(".tb-tools");
  if (toolbar) {
    toolbar.append(tools);
    $(".tb-bar").remove();
  }
  const find = (selector) => root.querySelector(selector) ?? tools.querySelector(selector);
  // The presets' list is named for the fields that offer it: an id of its own, as two tables can be on a page.
  const presetsId = `tb-format-presets-${Math.random().toString(36).slice(2)}`;
  $(".tb-format-presets").id = presetsId;
  const scroll = $(".tb-scroll");
  const head = $(".tb-head");
  const total = $(".tb-total");
  const body = $(".tb-body");
  const windowEl = $(".tb-window");
  const empty = $(".tb-empty");
  const columnsPanel = $(".tb-columns");
  const columnsList = $(".tb-columns-list");
  const columnsSearch = $(".tb-columns-search");

  // What the host gives.
  let allColumns = [];
  let rows = [];
  let unit = "";
  let emptyText = "";
  let lit = new Set();
  let checked = new Set();
  let hidden = new Set();
  let selected = null;

  // How the person has arranged it.
  let hiddenColumns = new Set();
  /**
   * The order the person has put the columns in, by key (dragged, `place`).
   * Empty: the columns stand as the host gave them. A column it does not name
   * (one shown after the order was made) comes after those it does.
   */
  let order = [];
  let groupBy = [];
  /** *Färga*: every innermost group in a colour of its own, in the model and beside its label. */
  let colouring = false;
  /** The groups' colours by group key, while colouring; and what the host was last told, so it is told only of a change. */
  let colourOf = new Map();
  let toldColours = "";
  let sort = null;
  let query = "";
  let expanded = new Set();
  /**
   * A column's format (format.js; row 6 of the mall), by its key: the cells
   * are shown through it and written out through it. Sorting, grouping and the
   * search stay on the values themselves.
   */
  let formats = {};
  /** What a mall said each of its columns is to a group, by key (ifccsv.js designOf), and its count's heading. */
  let types = {};
  let countName = "";
  let formatters = new Map();

  // What follows from the two.
  let columns = [];
  let summed = new Set();
  let numeric = new Set();
  let shown = [];
  let groups = [];
  let list = [];
  let totals = {};
  let widths = [];
  let labelSpan = 1;
  let sumInLabel = false;
  /** A merged row's cells as drawn, by group key then column key: worked out once, as the row comes into view. */
  let mergedCells = new Map();
  /** The row a Shift+click on a checkbox ranges from. */
  let checkAnchor = null;

  const columnLabel = (c) => `${c.group} · ${c.name}`;

  /** A value as its column shows it: through the column's format, where it has one. */
  function shownValue(key, value) {
    const made = formatters.get(key);
    if (!made || value === undefined || value === null || value === "") {
      return formatCell(value);
    }
    const out = made.apply(value);
    return typeof out === "number" ? formatCell(out) : String(out);
  }

  /**
   * What a merged row (a group) shows in the column `key`: its sum where the
   * column is summed, else every value its elements have, each once - the
   * first few, and how many more (all of them in its hover).
   */
  function mergedCell(group, key) {
    let mine = mergedCells.get(group.key);
    if (!mine) {
      mine = new Map();
      mergedCells.set(group.key, mine);
    }
    if (mine.has(key)) {
      return mine.get(key);
    }
    let out;
    if (summed.has(key)) {
      const text = shownValue(key, group.sums[key]);
      out = { text, title: text };
    } else {
      const values = distinctOf(group.rows, key).map((v) => shownValue(key, v));
      const text = values.length <= MERGED_SHOWN ? values.join(", ")
        : `${values.slice(0, MERGED_SHOWN).join(", ")} ${t(`+${values.length - MERGED_SHOWN} till`, `+${values.length - MERGED_SHOWN} more`)}`;
      out = { text, title: values.join("\n") };
    }
    mine.set(key, out);
    return out;
  }

  function derive() {
    columns = inOrder(allColumns.filter((c) => !hiddenColumns.has(c.key)), order);
    groupBy = groupBy.filter((key) => allColumns.some((c) => c.key === key));
    if (sort && !allColumns.some((c) => c.key === sort.column)) {
      sort = null;
    }
    summed = summedColumns(columns, rows);
    numeric = numericColumns(columns, rows);
    shown = sortRows(filterRows(rows, columns, query), sort);
    groups = groupRows(shown, groupBy, summed, sort);
    list = groupBy.length > 0 ? mergedList(groups, expanded, sort, summed) : shown.map((row) => ({ kind: "row", row, depth: 0 }));
    mergedCells = new Map();
    totals = sumsOf(shown, summed);
    laidFor = scroll.clientWidth;
    ({ widths, labelSpan, sumInLabel } = lineLayout(columns, summed, laidFor));
    tellColours();
  }

  /**
   * The groups' colours to the host (`onColours`), when they changed: the
   * innermost groups of what is shown, or null when *Färga* is off or the
   * table is not grouped.
   */
  function tellColours() {
    const coloured = colouring && groupBy.length > 0 ? groupColours(groups) : [];
    colourOf = new Map(coloured.map((g) => [g.key, g.colour]));
    const said = coloured.map((g) => `${g.key}\u0001${g.guids.length}\u0001${g.guids[0] ?? ""}`).join("\u0002") + query;
    if (said !== toldColours) {
      toldColours = said;
      onColours(coloured.length > 0 ? coloured.map(({ guids, colour }) => ({ guids, colour })) : null);
    }
  }
  /** The width the columns were last laid out for (`lineLayout`'s `room`). */
  let laidFor = 0;

  const lineWidth = () => widths.reduce((sum, w) => sum + w, 0) + PIN_WIDTH;

  function cell(html, width, cls = "", title = "") {
    return `<div class="tb-cell ${cls}" style="width:${width}px"${title ? ` title="${escape(title)}"` : ""}>${html}</div>`;
  }

  function pin(guids, key) {
    const all = guids.length > 0 && guids.every((g) => checked.has(g));
    const some = !all && guids.some((g) => checked.has(g));
    const off = guids.length > 0 && guids.every((g) => hidden.has(g));
    return `<div class="tb-pin" style="width:${PIN_WIDTH}px">
      <button type="button" class="tb-eye${off ? " tb-off" : ""}" data-eye="${escape(key)}" title="${off ? t("Visa på ritningen och i modellen", "Show on the sheet and in the model") : t("Dölj på ritningen och i modellen", "Hide on the sheet and in the model")}">${off ? EYE_OFF : EYE}</button>
      <input type="checkbox" data-check="${escape(key)}"${all ? " checked" : ""}${some ? ' data-some="1"' : ""} />
    </div>`;
  }

  function sumCells(sums, from) {
    return columns.slice(from).map((c, i) =>
      cell(summed.has(c.key) ? escape(shownValue(c.key, sums[c.key])) : "", widths[from + i], "tb-number")).join("");
  }

  /**
   * The first cell of a group's row and of the total's: its label, across the
   * columns before the first summed one - and, where the first column is the
   * summed one, that column's sum at the cell's right end (`lineLayout`).
   */
  function labelCell(label, sums, cls, title = "") {
    const width = widths.slice(0, labelSpan).reduce((sum, w) => sum + w, 0);
    if (!sumInLabel) {
      return cell(label, width, cls, title);
    }
    return cell(
      `<span class="tb-label-text">${label}</span><span class="tb-label-sum">${escape(shownValue(columns[0].key, sums[columns[0].key]))}</span>`,
      width, `${cls} tb-with-sum`, title,
    );
  }

  function renderHead() {
    head.style.width = `${lineWidth()}px`;
    head.innerHTML = columns.map((c, i) => {
      const arrow = sort?.column === c.key ? (sort.desc ? " ▼" : " ▲") : "";
      const format = formats[c.key] ? `<span class="tb-format-mark" aria-hidden="true">ƒ</span>` : "";
      const at = groupBy.indexOf(c.key);
      // A summed column's Σ is drawn by the style (.tb-summed-head), so the header's name stays its name.
      const sumTitle = summed.has(c.key) ? `\n${SUM_MARK} ${t("Mängd: summeras i ihopslagna rader och i totalen", "Quantity: summed in merged rows and in the total")}` : "";
      // In the header's top right corner, small: the grouping, always seen and always in the corner, and - on
      // hover, to its left, so the icon does not move - the cross.
      const tools = `<span class="tb-th-tools">`
        + (columns.length > 1 ? `<button type="button" class="tb-hide-column" data-hide-key="${escape(c.key)}" draggable="false" title="${t("Dölj kolumnen (Ctrl+Z ångrar)", "Hide the column (Ctrl+Z undoes)")}">${CROSS}</button>` : "")
        + `<button type="button" class="tb-group-toggle${at >= 0 ? " tb-on" : ""}" data-group-key="${escape(c.key)}" draggable="false" title="${at >= 0
          ? t("Grupperad: klicka för att sluta gruppera på kolumnen", "Grouped: click to stop grouping by the column")
          : t("Gruppera: slå ihop raderna som har samma värde i kolumnen", "Group: merge the rows with the same value in the column")}">${GROUP_ICON}${at >= 0 && groupBy.length > 1 ? `<span class="tb-group-at">${at + 1}</span>` : ""}</button>`
        + `</span>`;
      return cell(
        `${tools}<span class="tb-group-name">${escape(c.group)}</span><span class="tb-column-name">${format}${escape(c.name)}${arrow}</span>`,
        widths[i], `tb-th${numeric.has(c.key) ? " tb-number" : ""}${at >= 0 ? " tb-grouped" : ""}${summed.has(c.key) ? " tb-summed-head" : ""}`,
        (formats[c.key] ? `${columnLabel(c)}\n${t("Format", "Format")}: ${formats[c.key]}` : columnLabel(c)) + sumTitle,
      ).replace('class="tb-cell', `data-sort="${escape(c.key)}" draggable="true" class="tb-cell`);
    }).join("") + `<div class="tb-pin tb-th" style="width:${PIN_WIDTH}px">
      <button type="button" class="tb-eye${hidden.size > 0 ? " tb-off" : ""}" data-eye-all title="${t("Visa alla igen", "Show all again")}">${hidden.size > 0 ? EYE_OFF : EYE}</button>
      <span class="tb-tick">✓</span></div>`;

    const done = shown.filter((r) => checked.has(r.guid)).length;
    total.style.width = `${lineWidth()}px`;
    total.innerHTML = labelCell(`${t("Totalt", "Total")} · ${shown.length} ${escape(unit)}`, totals, "tb-total-label")
      + sumCells(totals, labelSpan)
      + `<div class="tb-pin" style="width:${PIN_WIDTH}px"><span class="tb-count">${done}/${shown.length}</span></div>`;
  }

  function renderWindow() {
    const top = Math.max(0, scroll.scrollTop - body.offsetTop);
    const first = Math.max(0, Math.floor(top / ROW) - OVERSCAN);
    const last = Math.min(list.length, Math.ceil((top + scroll.clientHeight) / ROW) + OVERSCAN);
    let html = "";
    for (let i = first; i < last; i++) {
      const entry = list[i];
      if (entry.kind === "group") {
        const g = entry.group;
        const open = expanded.has(g.key);
        const allLit = g.guids.length > 0 && g.guids.every((guid) => lit.has(guid));
        const swatch = colourOf.has(g.key) ? `<span class="tb-swatch" style="background:${colourOf.get(g.key)}"></span>` : "";
        const lead = `<span class="tb-chevron" title="${t("Visa elementen", "Show the elements")}">${open ? "⌄" : "›"}</span>${swatch}`;
        // What the row is a merge of, the values grouped on: also when a column grouped on is not shown.
        const label = groupBy.map((k) => formatCell(g.rows[0]?.values[k]) || t("(saknas)", "(none)")).join(" + ");
        html += `<div class="tb-row tb-group tb-merged${allLit ? " tb-lit" : ""}" data-group="${escape(g.key)}" data-label="${escape(label)}">`
          + columns.map((c, k) => {
            const { text, title } = mergedCell(g, c.key);
            const count = `<span class="tb-n" title="${t("Element i raden", "Elements in the row")}">${g.guids.length}</span>`;
            const sum = summed.has(c.key) ? `<span class="tb-sum-mark" aria-hidden="true">${SUM_MARK}</span>` : "";
            const inner = `${k === 0 ? lead + count : ""}${sum}<span class="tb-merged-text">${escape(text)}</span>`;
            return cell(inner, widths[k], `${numeric.has(c.key) ? "tb-number" : ""}${k === 0 ? " tb-first" : ""}${summed.has(c.key) ? " tb-summed" : ""}`,
              summed.has(c.key) ? `${t("Summa", "Sum")}: ${title}` : title)
              .replace('style="', `data-column="${k}" style="`);
          }).join("")
          + pin(g.guids, `g:${g.key}`)
          + "</div>";
      } else {
        const r = entry.row;
        const classes = `tb-row${lit.has(r.guid) ? " tb-lit" : ""}${r.guid === selected ? " tb-selected" : ""}${hidden.has(r.guid) ? " tb-hidden" : ""}`;
        html += `<div class="${classes}" data-guid="${escape(r.guid)}">`
          + columns.map((c, k) => {
            const text = shownValue(c.key, r.values[c.key]);
            const html = escape(text);
            return cell(html, widths[k], numeric.has(c.key) ? "tb-number" : "", text)
              .replace('style="', `data-column="${k}" style="${k === 0 ? `padding-left:${8 + entry.depth * 16}px;` : ""}`);
          }).join("")
          + pin([r.guid], `r:${r.guid}`)
          + "</div>";
      }
    }
    windowEl.style.transform = `translateY(${first * ROW}px)`;
    windowEl.innerHTML = html;
    for (const box of windowEl.querySelectorAll("input[data-some]")) {
      box.indeterminate = true;
    }
  }

  /** Färga can colour only merged rows: there are some while the table is grouped. */
  function renderBar() {
    const colourButton = find(".tb-colour");
    colourButton.disabled = groupBy.length === 0;
    colourButton.classList.toggle("tb-on", colouring && groupBy.length > 0);
  }

  /** How a format is read, for its field's hover: the pipeline's scale, IfcCSV's language, or a text the value goes into. */
  function formatHint(text) {
    let made;
    try {
      made = formatterOf(text);
    } catch (error) {
      return { bad: true, title: String(error?.message ?? error) };
    }
    if (!made) {
      return { bad: false, title: t("Format (rad 6 i mallen), med {{value}} där värdet står: scale({{value}}, 0.001, 2), upper({{value}}) …",
        "Format (row 6 of the template), with {{value}} where the value goes: scale({{value}}, 0.001, 2), upper({{value}}) …") };
    }
    return {
      bad: false,
      title: made.kind === "scale" ? t("Pipelinens scale: talet gånger faktorn, avrundat", "The pipeline's scale: the number times the factor, rounded")
        : made.kind === "ifccsv" ? t("IfcOpenShells formatspråk (IfcCSV)", "IfcOpenShell's format language (IfcCSV)")
          : t("Text: värdet sätts in där {{value}} står", "Text: the value is put where {{value}} stands"),
    };
  }

  /**
   * The properties as a tree, a set at a time, in the order the host gave the
   * columns (rows.js: the attributes, then Pset BIP, bipkoder.se,
   * BaseQuantities and Material, then the other sets). Each property is dragged
   * by its grip onto the header; its checkbox shows or hides
   * it where it stands.
   */
  function renderColumns() {
    const words = columnsSearch.value.toLowerCase().split(/\s+/).filter(Boolean);
    const found = allColumns.filter((c) => words.every((w) => columnLabel(c).toLowerCase().includes(w)));
    const sizes = new Map();
    for (const c of found) {
      sizes.set(c.group, (sizes.get(c.group) ?? 0) + 1);
    }
    let set = null;
    columnsList.innerHTML = found
      .map((c) => {
        const format = formats[c.key] ?? "";
        const hint = formatHint(format);
        const heading = c.group === set ? "" : `<div class="tb-columns-set">${escape(c.group)}<span class="tb-muted"> · ${sizes.get(c.group)}</span></div>`;
        set = c.group;
        return `${heading}<div class="tb-columns-item${hiddenColumns.has(c.key) ? "" : " tb-shown"}">`
          + `<span class="tb-grip" draggable="true" data-drag-key="${escape(c.key)}" title="${t("Dra till rubriken", "Drag onto the header")}">⠿</span>`
          + `<label><input type="checkbox" data-column-key="${escape(c.key)}"${hiddenColumns.has(c.key) ? "" : " checked"} /> ${escape(c.name)}</label>`
          + `<input type="text" class="tb-format${hint.bad ? " tb-bad" : ""}" data-format-key="${escape(c.key)}" list="${presetsId}" spellcheck="false" placeholder="ƒ" value="${escape(format)}" title="${escape(hint.title)}" /></div>`;
      })
      .join("");
  }

  /**
   * Shows the column `key` and puts it before the column `before` (a key, or
   * null for last): a property dropped on the header, or a header dragged to
   * another place. The order is then the one on screen, so it stays put when
   * other columns are shown or hidden.
   */
  function place(key, before) {
    // A property of an element the table has no column for (dragged from the properties panel): nothing to show.
    if (key === before || !allColumns.some((c) => c.key === key)) {
      return false;
    }
    remember();
    hiddenColumns = new Set(hiddenColumns);
    hiddenColumns.delete(key);
    const keys = inOrder(allColumns.filter((c) => !hiddenColumns.has(c.key)), order).map((c) => c.key).filter((k) => k !== key);
    const at = before === null ? -1 : keys.indexOf(before);
    keys.splice(at < 0 ? keys.length : at, 0, key);
    order = keys;
    layoutChanged();
    render();
    if (!columnsPanel.hidden) {
      renderColumns();
    }
    return true;
  }

  /**
   * Groups on `key` too (innermost), or no longer: a click on the icon in its
   * header. Grouped on several, a row is one combination of their values.
   */
  function toggleGroup(key) {
    if (!allColumns.some((c) => c.key === key)) {
      return;
    }
    groupBy = groupBy.includes(key) ? groupBy.filter((k) => k !== key) : [...groupBy, key];
    // Merged rows start folded: they are the take-off.
    expanded = new Set();
    layoutChanged();
    render();
  }

  /**
   * Hides `key`: its header's cross, or the header dragged back to the
   * properties. The last column shown stays: a table with none says nothing.
   */
  function hideColumn(key) {
    if (columns.length <= 1 || hiddenColumns.has(key)) {
      return;
    }
    remember();
    hiddenColumns = new Set([...hiddenColumns, key]);
    layoutChanged();
    render();
    if (!columnsPanel.hidden) {
      renderColumns();
    }
  }

  /**
   * Ctrl+Z: the columns shown, and their order, as they were before the last
   * change to them (hidden, shown, moved). Only the columns: a sort or a
   * grouping is undone by clicking it again. Forgotten with a new table.
   */
  let undoStack = [];
  function remember() {
    undoStack.push({ hiddenColumns: new Set(hiddenColumns), order: [...order] });
    if (undoStack.length > UNDO_DEPTH) {
      undoStack.shift();
    }
  }
  function undo() {
    const last = undoStack.pop();
    if (!last) {
      return false;
    }
    hiddenColumns = last.hiddenColumns;
    order = last.order;
    layoutChanged();
    render();
    if (!columnsPanel.hidden) {
      renderColumns();
    }
    return true;
  }

  /** Everything drawn again from the state. */
  function render() {
    derive();
    renderBar();
    renderHead();
    body.style.height = `${list.length * ROW}px`;
    body.style.width = `${lineWidth()}px`;
    empty.hidden = list.length > 0;
    empty.textContent = rows.length === 0 ? emptyText : t("Inga rader matchar sökningen.", "No rows match the search.");
    renderWindow();
  }

  // `chosen`: the columns shown only when chosen (`opt`: GlobalId, Antal) that are. Apart from the hidden ones,
  // so that a layout kept before there were such columns, or one that never met them, leaves them out.
  const layoutChanged = () => onLayout({
    hiddenColumns: [...hiddenColumns].filter((key) => !allColumns.find((c) => c.key === key)?.opt),
    chosen: allColumns.filter((c) => c.opt && !hiddenColumns.has(c.key)).map((c) => c.key),
    order: [...order],
    groupBy: [...groupBy],
    colour: colouring,
    sort,
    formats: { ...formats },
    types: { ...types },
    countName,
  });

  /** The elements a pinned control stands for: one row's, or a group's. */
  function guidsOf(key) {
    if (key.startsWith("r:")) {
      return [key.slice(2)];
    }
    const wanted = key.slice(2);
    const find = (gs) => {
      for (const g of gs) {
        if (g.key === wanted) {
          return g.guids;
        }
        const below = find(g.groups);
        if (below) {
          return below;
        }
      }
      return null;
    };
    return find(groups) ?? [];
  }

  const keyOfEntry = (entry) => (entry.kind === "group" ? `g:${entry.group.key}` : `r:${entry.row.guid}`);

  // ------------------------------------------------------------------- input

  scroll.addEventListener("scroll", renderWindow, { passive: true });
  // Another size: more rows to draw, and - another width - the columns laid out across it again. Only the
  // widths: the rows, their order and groups are as they were.
  new ResizeObserver(() => {
    if (scroll.clientWidth !== laidFor) {
      laidFor = scroll.clientWidth;
      ({ widths, labelSpan, sumInLabel } = lineLayout(columns, summed, laidFor));
      renderHead();
      body.style.width = `${lineWidth()}px`;
    }
    renderWindow();
  }).observe(scroll);

  windowEl.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) {
      return;
    }
    const eye = target.closest("[data-eye]");
    if (eye) {
      const guids = guidsOf(eye.dataset.eye);
      onHide(guids, !guids.every((g) => hidden.has(g)));
      return;
    }
    const check = target.closest("[data-check]");
    if (check) {
      const key = check.dataset.check;
      let keys = [key];
      if (event.shiftKey && checkAnchor) {
        const order = list.map(keyOfEntry);
        const from = order.indexOf(checkAnchor);
        const to = order.indexOf(key);
        if (from >= 0 && to >= 0) {
          keys = order.slice(Math.min(from, to), Math.max(from, to) + 1);
        }
      }
      checkAnchor = key;
      onCheck([...new Set(keys.flatMap(guidsOf))], check.checked);
      return;
    }
    const groupRow = target.closest("[data-group]");
    if (groupRow) {
      const key = groupRow.dataset.group;
      if (target.closest(".tb-chevron") || event.detail === 2) {
        expanded = new Set(expanded);
        if (expanded.has(key)) {
          expanded.delete(key);
        } else {
          expanded.add(key);
        }
        render();
        return;
      }
      // A click on a merged row lights its elements; its chevron, or a double-click, folds them out.
      const guids = guidsOf(`g:${key}`);
      const group = list.find((e) => e.kind === "group" && e.group.key === key)?.group;
      const grouped = groupBy.map((k) => allColumns.find((c) => c.key === k)).filter(Boolean);
      onPick({
        column: grouped.map((c) => c.name).join(" + "),
        value: grouped.map((c) => formatCell(group?.rows[0]?.values[c.key])).join(" + "),
        guids,
        guid: null,
      });
      return;
    }
    const row = target.closest("[data-guid]");
    const cellEl = target.closest("[data-column]");
    if (row) {
      const guid = row.dataset.guid;
      const found = rows.find((r) => r.guid === guid);
      if (!found) {
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        const next = new Set(lit);
        if (next.has(guid)) {
          next.delete(guid);
        } else {
          next.add(guid);
        }
        onPick(next.size > 0 ? { column: "", value: "", guids: [...next], guid } : null);
        return;
      }
      const column = cellEl ? columns[Number(cellEl.dataset.column)] : null;
      if (!column || event.altKey) {
        onPick({ column: "", value: "", guids: [guid], guid });
        return;
      }
      // Every row with the same value in the clicked column.
      const value = formatCell(found.values[column.key]);
      const guids = rows.filter((r) => formatCell(r.values[column.key]) === value).map((r) => r.guid);
      onPick({ column: columnLabel(column), value, guids, guid });
    }
  });

  head.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("[data-eye-all]")) {
      onHide([...hidden], false);
      return;
    }
    const toggle = target?.closest("[data-group-key]");
    if (toggle) {
      toggleGroup(toggle.dataset.groupKey);
      return;
    }
    const cross = target?.closest("[data-hide-key]");
    if (cross) {
      hideColumn(cross.dataset.hideKey);
      return;
    }
    const th = target?.closest("[data-sort]");
    if (th) {
      const key = th.dataset.sort;
      sort = sort?.column !== key ? { column: key, desc: false } : !sort.desc ? { column: key, desc: true } : null;
      layoutChanged();
      render();
    }
  });

  find(".tb-colour").addEventListener("click", () => {
    colouring = !colouring;
    layoutChanged();
    render();
  });
  find(".tb-search").addEventListener("input", (event) => {
    query = event.target.value;
    scroll.scrollTop = 0;
    render();
  });
  find(".tb-gear").addEventListener("click", () => {
    columnsPanel.hidden = !columnsPanel.hidden;
    if (!columnsPanel.hidden) {
      renderColumns();
      columnsSearch.focus();
    }
  });
  columnsSearch.addEventListener("input", renderColumns);
  columnsList.addEventListener("change", (event) => {
    if (event.target.dataset.formatKey !== undefined) {
      const key = event.target.dataset.formatKey;
      const text = event.target.value.trim();
      formats = { ...formats };
      if (text) {
        formats[key] = text;
      } else {
        delete formats[key];
      }
      formatters = safeFormatters(formats);
      layoutChanged();
      renderColumns();
      render();
      return;
    }
    const key = event.target.dataset.columnKey;
    if (key === undefined) {
      return;
    }
    remember();
    hiddenColumns = new Set(hiddenColumns);
    if (event.target.checked) {
      hiddenColumns.delete(key);
    } else {
      hiddenColumns.add(key);
    }
    layoutChanged();
    render();
  });
  $(".tb-columns-all").addEventListener("click", () => {
    // Every column of the model's. The two that are shown only when chosen (GlobalId, Antal) stay as they are.
    remember();
    hiddenColumns = new Set(allColumns.filter((c) => c.opt && hiddenColumns.has(c.key)).map((c) => c.key));
    layoutChanged();
    renderColumns();
    render();
  });
  $(".tb-columns-none").addEventListener("click", () => {
    // The first column stays: a table with no column says nothing.
    remember();
    hiddenColumns = new Set(allColumns.slice(1).map((c) => c.key));
    layoutChanged();
    renderColumns();
    render();
  });
  // ------------------------------------------------------------ drag and drop
  //
  // As in Solibri's take-off: a property is dragged from the list onto the header, where it is put (or onto the
  // rows: last); a header is dragged along the header to move it, or back to the list to hide it. Grouping is
  // the icon in the header. HTML drag and drop, so it works the same in the app's WebView2 and in a browser.
  // While dragging, the data cannot be read (only its type), so what may drop where is said by the type.

  /** What is being dragged, as `{ key, from }`, read at the drop. */
  const dragged = (event) => {
    try {
      const data = JSON.parse(event.dataTransfer.getData(DRAG_TYPE) || "null");
      return data && typeof data.key === "string" ? data : null;
    } catch {
      return null;
    }
  };
  const isColumnDrag = (event) => [...(event.dataTransfer?.types ?? [])].includes(DRAG_TYPE);
  const startDrag = (event, key, from) => {
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ key, from }));
    event.dataTransfer.effectAllowed = "copyMove";
    root.classList.add("tb-dragging");
  };
  root.addEventListener("dragend", () => {
    root.classList.remove("tb-dragging");
    clearMarks();
  });

  columnsList.addEventListener("dragstart", (event) => {
    const grip = event.target instanceof Element ? event.target.closest("[data-drag-key]") : null;
    if (grip) {
      startDrag(event, grip.dataset.dragKey, "list");
    }
  });
  head.addEventListener("dragstart", (event) => {
    const th = event.target instanceof Element ? event.target.closest("[data-sort]") : null;
    if (th) {
      startDrag(event, th.dataset.sort, "head");
    }
  });

  /** Where on the header a drop lands: before the header under the pointer, or after it past its middle. */
  function dropSpot(event) {
    const th = event.target instanceof Element ? event.target.closest("[data-sort]") : null;
    if (!th) {
      return { th: null, before: null };
    }
    const box = th.getBoundingClientRect();
    if (event.clientX < box.left + box.width / 2) {
      return { th, before: th.dataset.sort, side: "before" };
    }
    const next = columns[columns.findIndex((c) => c.key === th.dataset.sort) + 1];
    return { th, before: next ? next.key : null, side: "after" };
  }
  function clearMarks() {
    for (const marked of root.querySelectorAll(".tb-drop-before, .tb-drop-after, .tb-drop-here")) {
      marked.classList.remove("tb-drop-before", "tb-drop-after", "tb-drop-here");
    }
  }

  head.addEventListener("dragover", (event) => {
    if (!isColumnDrag(event)) {
      return;
    }
    event.preventDefault();
    clearMarks();
    const { th, side } = dropSpot(event);
    th?.classList.add(side === "before" ? "tb-drop-before" : "tb-drop-after");
  });
  head.addEventListener("drop", (event) => {
    const data = dragged(event);
    if (!data) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    clearMarks();
    const { th, before } = dropSpot(event);
    // Past the last header: last.
    if (!place(data.key, th ? before : null)) {
      onMissing(data.key);
    }
  });

  // Anywhere on the rows: the column goes last, as onto the end of the header.
  scroll.addEventListener("dragover", (event) => {
    if (isColumnDrag(event) && !head.contains(event.target)) {
      event.preventDefault();
      scroll.classList.add("tb-drop-here");
    }
  });
  scroll.addEventListener("dragleave", (event) => {
    if (!scroll.contains(event.relatedTarget)) {
      scroll.classList.remove("tb-drop-here");
    }
  });
  scroll.addEventListener("drop", (event) => {
    const data = dragged(event);
    scroll.classList.remove("tb-drop-here");
    if (data && !head.contains(event.target)) {
      event.preventDefault();
      clearMarks();
      if (!place(data.key, null)) {
        onMissing(data.key);
      }
    }
  });

  columnsPanel.addEventListener("dragover", (event) => {
    if (isColumnDrag(event)) {
      event.preventDefault();
      columnsPanel.classList.add("tb-drop-here");
    }
  });
  columnsPanel.addEventListener("dragleave", (event) => {
    if (!columnsPanel.contains(event.relatedTarget)) {
      columnsPanel.classList.remove("tb-drop-here");
    }
  });
  columnsPanel.addEventListener("drop", (event) => {
    const data = dragged(event);
    columnsPanel.classList.remove("tb-drop-here");
    if (data) {
      event.preventDefault();
      event.stopPropagation();
      if (data.from === "head") {
        hideColumn(data.key);
      }
    }
  });

  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !columnsPanel.hidden) {
      columnsPanel.hidden = true;
      event.stopPropagation();
    }
  });

  // Ctrl+Z anywhere on the page, as the cross that hid a column is gone from under the pointer and the focus
  // with it - but not in a text field, whose own Ctrl+Z takes back what was typed.
  const onUndoKey = (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "z") {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('textarea, select, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="button"])')) {
      return;
    }
    if (root.isConnected && undo()) {
      event.preventDefault();
    }
  };
  document.addEventListener("keydown", onUndoKey);

  return {
    /**
     * A new table: its columns and rows (rows.js `buildTable`), what one row is
     * called in the counts (`unit`), and how the person last arranged this
     * class (`layout`, what `onLayout` was given), if they did.
     */
    setData({ columns: nextColumns, rows: nextRows, unit: nextUnit = "", layout = null, emptyText: nextEmpty = "" }) {
      allColumns = nextColumns;
      rows = nextRows;
      unit = nextUnit;
      emptyText = nextEmpty;
      const known = new Set(nextColumns.map((c) => c.key));
      const chosen = new Set(layout?.chosen ?? []);
      hiddenColumns = new Set([
        ...(layout?.hiddenColumns ?? []).filter((key) => known.has(key)),
        ...nextColumns.filter((c) => c.opt && !chosen.has(c.key)).map((c) => c.key),
      ]);
      order = (Array.isArray(layout?.order) ? layout.order : []).filter((key) => known.has(key));
      groupBy = (layout?.groupBy ?? []).filter((key) => known.has(key));
      colouring = layout?.colour === true;
      sort = layout?.sort && known.has(layout.sort.column) ? layout.sort : null;
      const keep = (map) => Object.fromEntries(Object.entries(map ?? {}).filter(([key, value]) => known.has(key) && typeof value === "string"));
      formats = keep(layout?.formats);
      types = keep(layout?.types);
      countName = typeof layout?.countName === "string" ? layout.countName : "";
      formatters = safeFormatters(formats);
      undoStack = [];
      expanded = new Set();
      query = "";
      find(".tb-search").value = "";
      scroll.scrollTop = 0;
      columnsPanel.hidden = true;
      render();
    },
    /** Shows the column `key` last (a property double-clicked in the properties panel); false when the table has none. */
    addColumn(key) {
      return place(key, null) !== false;
    },
    /** The keys of the columns on screen, and of the columns the table has at all. */
    get shownKeys() {
      derive();
      return new Set(columns.map((c) => c.key));
    },
    get knownKeys() {
      return new Set(allColumns.map((c) => c.key));
    },
    /** The same columns with other rows (the sheet's only, or all of them). */
    setRows(nextRows, nextEmpty = emptyText) {
      rows = nextRows;
      emptyText = nextEmpty;
      render();
    },
    /** What is lit, checked and hidden, by GlobalId, and the one row that is selected. */
    setStates(state) {
      lit = state.lit ?? lit;
      checked = state.checked ?? checked;
      hidden = state.hidden ?? hidden;
      selected = state.selected === undefined ? selected : state.selected;
      renderHead();
      renderWindow();
    },
    /** Opens the groups around the row `guid` and scrolls it into view. */
    reveal(guid) {
      derive();
      const path = groupPath(groups, guid);
      if (path.some((key) => !expanded.has(key))) {
        expanded = new Set([...expanded, ...path]);
        render();
      }
      const at = list.findIndex((entry) => entry.kind === "row" && entry.row.guid === guid);
      if (at < 0) {
        return false;
      }
      const top = body.offsetTop + at * ROW;
      const headHeight = body.offsetTop;
      if (top < scroll.scrollTop + headHeight || top + ROW > scroll.scrollTop + scroll.clientHeight) {
        scroll.scrollTop = Math.max(0, top - scroll.clientHeight / 2);
      }
      renderWindow();
      return true;
    },
    /** The rows as they are shown now (searched and sorted), for the host's counts. */
    get shown() {
      return shown;
    },
    get columnCount() {
      return columns.length;
    },
    /** Every column there is, shown or not - but for those shown only when chosen (`opt`), which count when they are. */
    get columnTotal() {
      return allColumns.filter((c) => !c.opt || !hiddenColumns.has(c.key)).length;
    },
    /**
     * The table as it is arranged now, for whoever writes it out: the columns
     * shown, the rows listed in their order (searched, sorted, group by group),
     * and the sorting, grouping and search that made them so.
     */
    get arrangement() {
      derive();
      return {
        columns: [...columns],
        rows: rowsInOrder(shown, groups),
        sort,
        // The columns the table is grouped on, outermost first: one of them can be hidden and still group.
        groupColumns: groupBy.map((key) => allColumns.find((c) => c.key === key)).filter(Boolean),
        query,
        of: rows.length,
        // Row 6 of the mall, and what a mall the table was set up from said of its columns.
        formats: { ...formats },
        types: { ...types },
        countName,
      };
    },
    destroy() {
      document.removeEventListener("keydown", onUndoKey);
      root.remove();
    },
  };
}
