/**
 * The "i" on the rail and its panel, top left: while it is on, the picked
 * element's properties - what it is, its attributes, then each property set
 * folded, opened with a click. The same item the "select" event carries
 * (src/engine/props.js describe), so a host's own pane and this one agree.
 * Off by default; `info: "open"` starts it on (Modellvisaren's app, which has
 * no properties pane of its own), `info: false` leaves it out. A person's own
 * on or off (the i, the panel's ×) is remembered on the page's origin and wins
 * over the default at the next start.
 */

/** Where a person's last on or off is kept (localStorage, per origin). */
export const INFO_KEY = "mv-info";

/** The remembered on (true) or off (false), or null when none was chosen or storage is refused. */
export function rememberedInfo(storage = globalThis.localStorage) {
  try {
    const value = storage?.getItem(INFO_KEY);
    return value === "on" ? true : value === "off" ? false : null;
  } catch {
    return null;
  }
}

function remember(on, storage = globalThis.localStorage) {
  try {
    storage?.setItem(INFO_KEY, on ? "on" : "off");
  } catch {
    // Storage refused (a sandboxed frame, private mode): the choice lasts this page only.
  }
}

/**
 * The panel's sections for one item, in order: its attributes, its type's
 * attributes, then its property sets (instance before type, as describe sorts
 * them). Empty sections are left out. `key` stays the same across items, so a
 * set opened on one element is open on the next.
 */
export function infoSections(item, t) {
  if (!item) {
    return [];
  }
  const sections = [];
  // The GlobalId first: it is what is copied into a BCF or a search.
  const attributes = [
    ...(item.guid ? [{ name: "GlobalId", value: item.guid }] : []),
    ...(item.attributes ?? []).filter((a) => a.name !== "GlobalId"),
  ];
  if (attributes.length) {
    sections.push({ key: "attributes", title: t("Attribut", "Attributes"), rows: attributes, open: true });
  }
  if (item.typeAttributes?.length) {
    sections.push({ key: "type-attributes", title: t("Typens attribut", "Type attributes"), rows: item.typeAttributes, origin: "type" });
  }
  for (const group of item.groups ?? []) {
    if (!group.properties?.length) {
      continue;
    }
    sections.push({ key: `${group.origin}:${group.name}`, title: group.name, rows: group.properties, origin: group.origin });
  }
  return sections;
}

export function createInfoPanel({ $, t }) {
  const toggle = $("info-toggle");
  const panel = $("info");
  const title = $("info-title");
  const head = $("info-item");
  const body = $("info-body");
  toggle.title = t("Information: klicka på ett objekt för dess egenskaper", "Information: click an element for its properties");
  title.textContent = t("Egenskaper", "Properties");

  let on = false;
  /** No model in: the panel waits hidden, whether on or not (the rail is hidden too). */
  let parked = true;
  let item = null;
  /** Which sections are open, by key, carried from one item to the next. */
  const opened = new Map();

  function render() {
    head.replaceChildren();
    body.replaceChildren();
    if (!item) {
      const hint = document.createElement("div");
      hint.className = "mv-info-empty";
      hint.textContent = t("Klicka på ett objekt i modellen. Esc avmarkerar.", "Click an element in the model. Esc clears.");
      body.append(hint);
      return;
    }
    const name = document.createElement("div");
    name.className = "mv-info-name";
    name.textContent = item.name || item.category || t("(namnlöst)", "(unnamed)");
    head.append(name);
    const facts = [item.category, item.type, item.file].filter(Boolean);
    if (facts.length) {
      const sub = document.createElement("div");
      sub.className = "mv-info-sub";
      sub.textContent = facts.join(" · ");
      head.append(sub);
    }
    for (const section of infoSections(item, t)) {
      const details = document.createElement("details");
      details.className = "mv-info-set";
      details.open = opened.has(section.key) ? opened.get(section.key) : Boolean(section.open);
      details.addEventListener("toggle", () => opened.set(section.key, details.open));
      const summary = document.createElement("summary");
      const label = document.createElement("span");
      label.textContent = section.title;
      summary.append(label);
      if (section.origin === "type") {
        const tag = document.createElement("span");
        tag.className = "mv-info-tag";
        tag.textContent = t("typ", "type");
        summary.append(tag);
      }
      const count = document.createElement("span");
      count.className = "mv-info-count";
      count.textContent = String(section.rows.length);
      summary.append(count);
      const table = document.createElement("dl");
      for (const row of section.rows) {
        const dt = document.createElement("dt");
        dt.textContent = row.name;
        const dd = document.createElement("dd");
        dd.textContent = row.value === "" || row.value === null || row.value === undefined ? "-" : String(row.value);
        if (row.number) {
          dd.classList.add("mv-info-number");
        }
        table.append(dt, dd);
      }
      details.append(summary, table);
      body.append(details);
    }
  }

  function setOn(value) {
    on = Boolean(value);
    toggle.classList.toggle("on", on);
    toggle.setAttribute("aria-pressed", String(on));
    panel.hidden = !on || parked;
    if (on) {
      render();
    }
  }
  /** A person's own choice: kept for the next start. */
  function choose(value) {
    setOn(value);
    remember(on);
  }
  toggle.addEventListener("click", () => choose(!on));
  $("info-close").addEventListener("click", () => choose(false));
  $("info-close").title = t("Stäng", "Close");

  return {
    /** The "select" event's item (or null): shown at once while on, kept for when it is turned on. */
    show(next) {
      item = next ?? null;
      if (on) {
        render();
      }
    },
    setOn,
    get on() {
      return on;
    },
    /** No model any more: nothing kept, the panel hidden until one is in (on or off stays as it was). */
    park() {
      item = null;
      parked = true;
      setOn(on);
    },
    /** A model is in: the panel shows again if the i is on. */
    unpark() {
      parked = false;
      setOn(on);
    },
    /** A host that does not want it at all. */
    disable() {
      setOn(false);
      toggle.hidden = true;
    },
  };
}
