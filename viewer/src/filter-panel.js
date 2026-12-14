/**
 * The filter panel behind the gear, top right of the view: IFC classes on and
 * off, and one class (or every class on screen) narrowed down to the elements
 * whose property - an attribute, or a property in a property or quantity set,
 * the element's own or its type's - takes the values ticked.
 *
 * It decides what is HIDDEN and nothing else; src/viewer.js puts that on screen,
 * together with the spaces setting (`hiddenIn`). The arithmetic is
 * src/filter.js.
 *
 * Properties are read only when asked for: choosing a class in "Egenskap"
 * reads its elements' sets (in batches, with a count in the panel), and keeps
 * them until the view is emptied. A big model's every element is never read
 * up front.
 */

import { IFC2X3, IFC4, IFC4X3 } from "./engine/schema.js";
import { MISSING, flatten, keeps, properties, values } from "./filter.js";

/**
 * A class's name as the schema writes it (IfcWall), from fragments' upper-case
 * one (IFCWALL). web-ifc is in the bundle already, through components.
 */
export const SCHEMA_NAMES = new Map([IFC2X3, IFC4, IFC4X3].flatMap((schema) => Object.keys(schema ?? {}))
  .map((name) => [name.toUpperCase(), name]));

/** Items per getItemsData call: big enough to be quick, small enough to show progress. */
const BATCH = 500;
/** Values listed for one property at most; the commonest first. */
const MAX_VALUES = 500;
/** The scope "every class on screen". */
const ALL = "*";

/**
 * `$(name)` finds one of the panel's elements in the viewer's markup
 * (src/markup.js, `data-mv="name"`). `models` is the viewer's Map of the models
 * on screen, each entry
 * `{ model, name, classes }` with `classes` from filter.drawnClasses.
 * `changed()` is called whenever what is hidden changes. `offByDefault(classKey)`
 * says a class starts off by the app's own settings (IfcSpace while Visa rum is
 * off): its row is shown unticked, and ticking it draws the class all the same
 * (user, 2026-12-14: a locked row could not be ticked at all).
 */
export function createFilterPanel({ $, models, t, changed: hiddenChanged, offByDefault = () => false }) {
  const toggle = $("filter-toggle");
  const panel = $("filter");
  const classList = $("filter-classes");
  const scopeSelect = $("filter-scope");
  const keySelect = $("filter-key");
  const status = $("filter-status");
  const valueList = $("filter-values");

  /** Class keys switched off. */
  const off = new Set();
  /** Class keys ticked on that are off by default. */
  const forced = new Set();
  /** Whether a class is switched off: by the user, or by default and not ticked. */
  const isOff = (k) => off.has(k) || (offByDefault(k) && !forced.has(k));
  /** The property filter: the class it applies to (or ALL), the key, the values kept. */
  let scope = "";
  let key = "";
  let chosen = new Set();
  /** Per model: localId -> flattened row, for the elements read so far. */
  const rows = new Map();
  /** Bumped by every scope change and by clear(), so a read that is overtaken stops. */
  let reading = 0;

  toggle.title = t("Filter: IFC-klasser och egenskaper", "Filter: IFC classes and properties");
  $("filter-title").textContent = t("Filter", "Filter");
  $("filter-classes-title").textContent = t("IFC-klasser", "IFC classes");
  $("filter-property-title").textContent = t("Egenskap", "Property");
  const reset = $("filter-reset");
  reset.textContent = t("Återställ", "Reset");
  reset.title = t("Visa allt igen", "Show everything again");
  const allOn = $("filter-all");
  const allOff = $("filter-none");
  allOn.textContent = t("Alla", "All");
  allOff.textContent = t("Inga", "None");

  const number = (n) => n.toLocaleString(t("sv-SE", "en-GB"));

  /** Every class on screen across the models: key -> { name, count }, by name. */
  function classes() {
    const found = new Map();
    for (const { classes: of } of models.values()) {
      for (const [k, { name, ids, count }] of of ?? []) {
        const known = found.get(k);
        // `count` where a class has more than fragments drew (IfcAnnotation, viewer.js).
        found.set(k, { name: known?.name ?? SCHEMA_NAMES.get(k) ?? name, count: (known?.count ?? 0) + (count ?? ids.length) });
      }
    }
    return new Map([...found].sort((a, b) => a[1].name.localeCompare(b[1].name)));
  }

  /** Whether the property filter narrows anything. */
  const active = () => Boolean(scope && key && chosen.size > 0);

  /** What is hidden has changed: the gear says whether a filter is on, and the view follows. */
  function changed() {
    toggle.classList.toggle("mv-filtering", off.size > 0 || active());
    hiddenChanged();
  }

  // ---------------------------------------------------------------- drawing

  function drawClasses() {
    classList.replaceChildren();
    for (const [k, { name, count }] of classes()) {
      const row = document.createElement("label");
      row.className = "mv-filter-row";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = !isOff(k);
      if (offByDefault(k)) {
        row.title = t("Rum döljs som standard: bocka för för att visa dem, eller slå på Visa rum (IfcSpace) under Inställningar",
          "Spaces are hidden by default: tick to show them, or turn on Show spaces (IfcSpace) in Settings");
      }
      box.addEventListener("change", () => {
        if (box.checked) {
          off.delete(k);
          forced.add(k);
        } else {
          off.add(k);
          forced.delete(k);
        }
        drawScopes();
        changed();
      });
      const label = document.createElement("span");
      label.className = "mv-filter-name";
      label.textContent = name;
      label.title = row.title || name;
      const tally = document.createElement("span");
      tally.className = "mv-filter-count";
      tally.textContent = number(count);
      row.append(box, label, tally);
      classList.append(row);
    }
  }

  function option(value, text, parent = scopeSelect) {
    const element = document.createElement("option");
    element.value = value;
    element.textContent = text;
    parent.append(element);
    return element;
  }

  /** The scope list: the classes that are on, and "all of them". */
  function drawScopes() {
    scopeSelect.replaceChildren();
    option("", t("Välj klass …", "Choose a class …"));
    const on = [...classes()].filter(([k]) => !isOff(k));
    if (on.length > 1) {
      option(ALL, t("Alla synliga klasser", "Every visible class"));
    }
    for (const [k, { name, count }] of on) {
      option(k, `${name} (${number(count)})`);
    }
    if (scope && scope !== ALL && isOff(scope)) {
      // The class the filter was on has just been switched off: the filter goes.
      setScope("");
      return;
    }
    scopeSelect.value = scope;
  }

  /** The elements in scope, per model: [[entry, ids]]. */
  function inScope() {
    const found = [];
    for (const entry of models.values()) {
      const ids = [];
      for (const [k, { ids: of }] of entry.classes ?? []) {
        if (scope === ALL ? !isOff(k) : k === scope) {
          for (const id of of) {
            ids.push(id);
          }
        }
      }
      found.push([entry, ids]);
    }
    return found;
  }

  function* scopedRows() {
    for (const [entry, ids] of inScope()) {
      const of = rows.get(entry.model.modelId);
      for (const id of ids) {
        yield of?.get(id) ?? new Map();
      }
    }
  }

  function drawKeys() {
    keySelect.replaceChildren();
    const found = scope ? properties(scopedRows()) : [];
    keySelect.disabled = found.length === 0;
    option("", scope ? t("Välj egenskap …", "Choose a property …") : "", keySelect);
    let group = null;
    let parent = keySelect;
    for (const { key: k, group: g, name, count } of found) {
      if (g !== group) {
        group = g;
        parent = document.createElement("optgroup");
        parent.label = g || t("Attribut", "Attributes");
        keySelect.append(parent);
      }
      option(k, `${name} (${number(count)})`, parent);
    }
    keySelect.value = found.some((p) => p.key === key) ? key : "";
  }

  function drawValues() {
    valueList.replaceChildren();
    if (!scope || !key) {
      return;
    }
    const found = values(scopedRows(), key);
    for (const { value, count } of found.slice(0, MAX_VALUES)) {
      const row = document.createElement("label");
      row.className = "mv-filter-row";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = chosen.has(value);
      box.addEventListener("change", () => {
        if (box.checked) {
          chosen.add(value);
        } else {
          chosen.delete(value);
        }
        changed();
      });
      const label = document.createElement("span");
      label.className = "mv-filter-name";
      if (value === MISSING) {
        label.classList.add("mv-filter-missing");
        label.textContent = t("(saknas)", "(not set)");
      } else {
        label.textContent = value === "" ? t("(tom)", "(empty)") : value;
      }
      label.title = label.textContent;
      const tally = document.createElement("span");
      tally.className = "mv-filter-count";
      tally.textContent = number(count);
      row.append(box, label, tally);
      valueList.append(row);
    }
    status.textContent = found.length > MAX_VALUES
      ? t(`Visar de ${MAX_VALUES} vanligaste av ${number(found.length)} värden.`,
        `Showing the ${MAX_VALUES} commonest of ${number(found.length)} values.`)
      : t("Bocka för de värden som ska visas.", "Tick the values to show.");
  }

  // ---------------------------------------------------------------- reading

  /** Reads the sets of every element in scope that has not been read yet. */
  async function read(mine) {
    const todo = inScope()
      .map(([entry, ids]) => {
        const of = rows.get(entry.model.modelId) ?? new Map();
        rows.set(entry.model.modelId, of);
        return [entry, of, ids.filter((id) => !of.has(id))];
      })
      .filter(([, , ids]) => ids.length > 0);
    const total = todo.reduce((sum, [, , ids]) => sum + ids.length, 0);
    let done = 0;
    for (const [entry, of, ids] of todo) {
      for (let at = 0; at < ids.length; at += BATCH) {
        if (mine !== reading || !models.has(entry.model.modelId)) {
          return false;
        }
        status.textContent = t(
          `Läser egenskaper … ${number(done)} av ${number(total)}`,
          `Reading properties … ${number(done)} of ${number(total)}`);
        const batch = ids.slice(at, at + BATCH);
        const items = await entry.model.items(batch);
        batch.forEach((id, i) => of.set(id, flatten(items[i])));
        done += batch.length;
      }
    }
    return mine === reading;
  }

  async function setScope(next) {
    const mine = ++reading;
    const wasActive = active();
    scope = next;
    key = "";
    chosen = new Set();
    scopeSelect.value = scope;
    keySelect.replaceChildren();
    keySelect.disabled = true;
    valueList.replaceChildren();
    status.textContent = "";
    if (wasActive) {
      changed();
    }
    if (!scope) {
      return;
    }
    scopeSelect.disabled = true;
    try {
      if (!(await read(mine))) {
        return;
      }
      drawKeys();
      status.textContent = keySelect.disabled ? t("Inga egenskaper.", "No properties.") : "";
    } catch (error) {
      status.textContent = String(error?.message ?? error);
    } finally {
      if (mine === reading) {
        scopeSelect.disabled = false;
      }
    }
  }

  scopeSelect.addEventListener("change", () => setScope(scopeSelect.value));
  keySelect.addEventListener("change", () => {
    const wasActive = active();
    key = keySelect.value;
    chosen = new Set();
    drawValues();
    if (wasActive) {
      changed();
    }
  });
  allOn.addEventListener("click", () => {
    off.clear();
    for (const k of classes().keys()) {
      if (offByDefault(k)) {
        forced.add(k);
      }
    }
    drawClasses();
    drawScopes();
    changed();
  });
  allOff.addEventListener("click", () => {
    for (const k of classes().keys()) {
      off.add(k);
    }
    forced.clear();
    drawClasses();
    drawScopes();
    changed();
  });
  reset.addEventListener("click", () => {
    off.clear();
    forced.clear();
    drawClasses();
    drawScopes();
    setScope("");
    changed();
  });

  function open(on) {
    panel.hidden = !on;
    toggle.classList.toggle("on", on);
  }
  toggle.addEventListener("click", () => open(panel.hidden));

  return {
    /** Whether a class is switched on (not whether a property filter narrows it). */
    shows(k) {
      return !isOff(k);
    },
    /**
     * The ids to hide in one model entry, a host's rule given as `hideClass`
     * (a class key that is hidden whatever the panel says). A Set.
     */
    hiddenIn(entry, hideClass = () => false) {
      const hidden = new Set();
      const of = rows.get(entry.model.modelId);
      for (const [k, { ids }] of entry.classes ?? []) {
        if (isOff(k) || hideClass(k)) {
          for (const id of ids) {
            hidden.add(id);
          }
        } else if (active() && (scope === ALL || scope === k)) {
          for (const id of ids) {
            if (!keeps(of?.get(id), key, chosen)) {
              hidden.add(id);
            }
          }
        }
      }
      return hidden;
    },
    /** A model came or went: the lists are drawn again, the choices kept. */
    refresh() {
      toggle.hidden = models.size === 0;
      drawClasses();
      drawScopes();
      if (scope) {
        // A new model's elements of the class have not been read yet.
        const was = { key, chosen };
        setScope(scope).then(() => {
          key = was.key;
          chosen = was.chosen;
          drawKeys();
          drawValues();
          changed();
        });
      }
    },
    /** A setting changed what `offByDefault` says: the class rows and the scopes are drawn again. */
    redraw() {
      drawClasses();
      drawScopes();
    },
    /** The view was emptied: every choice and every row read goes. */
    clear() {
      reading++;
      off.clear();
      forced.clear();
      scope = "";
      key = "";
      chosen = new Set();
      rows.clear();
      classList.replaceChildren();
      scopeSelect.replaceChildren();
      keySelect.replaceChildren();
      valueList.replaceChildren();
      status.textContent = "";
      scopeSelect.disabled = false;
      open(false);
      toggle.classList.remove("mv-filtering");
      toggle.hidden = true;
    },
    get open() { return !panel.hidden; },
    close: () => open(false),
    /** For the bench. */
    state: () => ({ off: [...off], scope, key, chosen: [...chosen], read: [...rows.values()].reduce((n, m) => n + m.size, 0) }),
    choose: { scope: setScope, key: (k) => { keySelect.value = k; keySelect.dispatchEvent(new Event("change")); } },
  };
}
