/**
 * The properties of the element picked, as Solibri's Info panel beside its
 * take-off: every attribute and property of the one element, set by set, to
 * scroll through, search, and drag onto the table, where it becomes a column.
 * A double-click does the same as a
 * drag to the end of the header.
 *
 * It is drawn from the element's row as the table has it (rows.js): the same
 * column keys, so what is dragged is exactly a column of the table, BIP's
 * categories (bip.js) included. A property the table has no column for (the
 * element is of another class than the table's) is shown, but says so.
 */

import { formatCell } from "./rows.js";
import { DRAG_TYPE } from "./table.js";

const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/**
 * `container` gets the panel. `t(sv, en)` translates; `onAdd(key)` is a
 * property double-clicked: show it as a column.
 * Returns `{ show({ title, subtitle, columns, values, shown, known }), clear(), refresh({ shown, known }) }`.
 */
export function createPropsPanel(container, { t, onAdd = () => {} }) {
  const root = document.createElement("div");
  root.className = "pp-root";
  root.innerHTML = `
    <div class="sp-bar pp-bar">
      <strong class="pp-head">${t("Egenskaper", "Properties")}</strong>
      <span class="pp-head-name"></span>
      <span class="sp-grow"></span>
      <input type="search" class="pp-search" placeholder="${t("Sök egenskap…", "Find property…")}" />
      <button type="button" class="pp-min" title="${t("Minimera", "Minimise")}" aria-label="${t("Minimera", "Minimise")}">–</button>
      <button type="button" class="pp-close" title="${t("Stäng", "Close")}" aria-label="${t("Stäng", "Close")}">×</button>
    </div>
    <div class="pp-title"></div>
    <div class="pp-list"></div>
    <div class="pp-empty">${t("Klicka på ett objekt i 3D eller i tabellen. Dra sedan en egenskap härifrån till tabellen för att göra den till en kolumn. Ikonen i en kolumns rubrik grupperar på den.", "Click an element in 3D or in the table. Then drag a property from here onto the table to make it a column. The icon in a column's header groups by it.")}</div>`;
  container.append(root);
  const $ = (selector) => root.querySelector(selector);
  const list = $(".pp-list");
  const search = $(".pp-search");

  let data = null;
  /** The sets folded shut, by name: kept from element to element, as Solibri does. */
  const shut = new Set();

  /** Folds the panel down to its bar (sp-props-min on the container), or opens it again. */
  const setMinimised = (minimised) => {
    container.classList.toggle("sp-props-min", minimised);
    $(".pp-min").textContent = minimised ? "▢" : "–";
    $(".pp-min").title = minimised ? t("Visa", "Show") : t("Minimera", "Minimise");
  };
  $(".pp-min").addEventListener("click", () => setMinimised(!container.classList.contains("sp-props-min")));
  $(".pp-close").addEventListener("click", () => {
    container.hidden = true;
  });
  // A click anywhere on the bar but its search field and buttons folds the panel too.
  $(".pp-bar").addEventListener("click", (event) => {
    if (!(event.target instanceof Element) || !event.target.closest("input, button")) {
      setMinimised(!container.classList.contains("sp-props-min"));
    }
  });

  function render() {
    // The panel shows only while an element is picked; its bar names the element, minimised or not.
    container.hidden = data === null;
    $(".pp-head-name").textContent = data ? `· ${data.title}` : "";
    $(".pp-empty").hidden = data !== null;
    $(".pp-title").hidden = data === null;
    list.hidden = data === null;
    if (!data) {
      list.innerHTML = "";
      return;
    }
    $(".pp-title").innerHTML = `<div class="pp-name">${escapeHtml(data.title)}</div><div class="pp-sub">${escapeHtml(data.subtitle ?? "")}</div>`;
    const wanted = search.value.trim().toLowerCase();
    // The sets in the order the table ranks its columns: BIP first, then bipkoder.se, BaseQuantities, Material.
    const sets = new Map();
    for (const column of data.columns) {
      const value = data.values[column.key];
      if (value === undefined || value === null || value === "" || column.kind === "count") {
        continue;
      }
      if (wanted && !`${column.group} ${column.name} ${formatCell(value)}`.toLowerCase().includes(wanted)) {
        continue;
      }
      if (!sets.has(column.group)) {
        sets.set(column.group, []);
      }
      sets.get(column.group).push({ column, value });
    }
    if (sets.size === 0) {
      list.innerHTML = `<div class="pp-none">${wanted ? t("Ingen egenskap matchar.", "No property matches.") : t("Inga egenskaper.", "No properties.")}</div>`;
      return;
    }
    list.innerHTML = [...sets].map(([group, props]) => {
      const open = wanted !== "" || !shut.has(group);
      return `<div class="pp-set${open ? "" : " pp-shut"}">
        <button type="button" class="pp-set-head" data-set="${escapeHtml(group)}"><span class="pp-chevron">${open ? "▾" : "▸"}</span>${escapeHtml(group)} <span class="pp-count">${props.length}</span></button>
        ${open ? props.map(({ column, value }) => {
          const state = data.shown.has(column.key) ? " pp-shown" : data.known.has(column.key) ? "" : " pp-unknown";
          const tip = data.known.has(column.key)
            ? t("Dra till tabellen för en kolumn. Dubbelklicka för att lägga den sist.", "Drag onto the table for a column. Double-click to add it last.")
            : t("Tabellen har ingen sådan kolumn: välj en klass i listan som har den, eller Hela byggnaden.", "The table has no such column: choose a class in the list that has it, or the whole building.");
          return `<div class="pp-prop${state}" draggable="true" data-key="${escapeHtml(column.key)}" title="${escapeHtml(tip)}">
            <span class="pp-grip">⠿</span><span class="pp-key">${escapeHtml(column.name)}</span><span class="pp-value" title="${escapeHtml(formatCell(value))}">${escapeHtml(formatCell(value))}</span>
          </div>`;
        }).join("") : ""}
      </div>`;
    }).join("");
  }

  list.addEventListener("click", (event) => {
    const head = event.target instanceof Element ? event.target.closest("[data-set]") : null;
    if (head) {
      const name = head.dataset.set;
      if (shut.has(name)) {
        shut.delete(name);
      } else {
        shut.add(name);
      }
      render();
    }
  });
  list.addEventListener("dblclick", (event) => {
    const prop = event.target instanceof Element ? event.target.closest("[data-key]") : null;
    if (prop) {
      onAdd(prop.dataset.key);
    }
  });
  // The same drag as the table's own column list (table.js): `{ key, from }` as DRAG_TYPE.
  list.addEventListener("dragstart", (event) => {
    const prop = event.target instanceof Element ? event.target.closest("[data-key]") : null;
    if (prop && event.dataTransfer) {
      // The value shown goes along: a filter it is dropped on takes it as the condition's value.
      const value = data?.values[prop.dataset.key];
      event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ key: prop.dataset.key, from: "props", value: value === undefined || value === null ? undefined : value }));
      event.dataTransfer.setData("text/plain", prop.querySelector(".pp-key")?.textContent ?? "");
      event.dataTransfer.effectAllowed = "copy";
    }
  });
  search.addEventListener("input", render);

  render();
  return {
    show(next) {
      data = { ...next, shown: next.shown ?? new Set(), known: next.known ?? new Set() };
      render();
    },
    clear() {
      data = null;
      render();
    },
    /** The table changed its columns: what is shown, and what it has at all, is marked again. */
    refresh({ shown, known }) {
      if (data) {
        data.shown = shown;
        data.known = known;
        render();
      }
    },
  };
}
