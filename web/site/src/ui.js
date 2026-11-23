/**
 * The few DOM helpers the pages share. No framework: what is drawn is small, and an
 * error on a phone then names a line written here.
 */

/**
 * An element: h("button", { class: "x", onclick }, "text", child). Attributes that are
 * functions become listeners; `null`, `false` and `undefined` leave an attribute out.
 */
export function h(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (value === null || value === undefined || value === false) {
      continue;
    }
    if (typeof value === "function") {
      element.addEventListener(name.replace(/^on/, ""), value);
    } else if (name === "class") {
      element.className = value;
    } else if (name === "dataset") {
      Object.assign(element.dataset, value);
    } else if (name in element && typeof element[name] !== "function" && name !== "style" && name !== "list") {
      element[name] = value;
    } else {
      element.setAttribute(name, value === true ? "" : String(value));
    }
  }
  append(element, children);
  return element;
}

function append(element, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    if (Array.isArray(child)) {
      append(element, child);
    } else {
      element.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
  }
}

/** Puts `children` in place of what `element` holds. */
export function fill(element, ...children) {
  element.replaceChildren();
  append(element, children);
  return element;
}

/** Line icons on a 24 grid, drawn in the text's colour (as the viewer's own, src/markup.js). */
export function icon(paths, size = 20) {
  const span = document.createElement("span");
  span.className = "icon";
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  return span;
}

export const ICONS = {
  models: `<path d="M12 3 3 7.5 12 12l9-4.5z"/><path d="M3 12l9 4.5 9-4.5"/><path d="M3 16.5 12 21l9-4.5"/>`,
  settings: `<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>`,
  close: `<path d="M6 6l12 12M18 6 6 18"/>`,
  back: `<path d="M15 5l-7 7 7 7"/>`,
  upload: `<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>`,
  download: `<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>`,
  trash: `<path d="M4 7h16M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13M9 7V4h6v3"/>`,
  device: `<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>`,
  more: `<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>`,
  check: `<path d="M5 12.5l4.5 4.5L19 7.5"/>`,
  warning: `<path d="M12 4 2.5 20h19z"/><path d="M12 10v4.5M12 17.5v.5"/>`,
};

/** Asks a yes/no question in the page's own dialog; resolves true for yes. */
export function confirmDialog({ title, text, yes, no, danger = false }) {
  return new Promise((resolve) => {
    const dialog = h("dialog", { class: "mv-dialog" },
      h("form", { method: "dialog" },
        h("h2", {}, title),
        text ? h("p", {}, text) : null,
        h("div", { class: "dialog-buttons" },
          h("button", { value: "no", type: "submit" }, no),
          h("button", { value: "yes", type: "submit", class: danger ? "danger" : "primary" }, yes))));
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "yes");
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** A short message at the foot of the page; `sticky` stays until closed. */
export function toast(text, { kind = "info", sticky = false, action = null } = {}) {
  let area = document.getElementById("toasts");
  if (!area) {
    area = h("div", { id: "toasts", role: "status", "aria-live": "polite" });
    document.body.append(area);
  }
  const close = () => item.remove();
  const item = h("div", { class: `toast ${kind}` },
    h("span", { class: "toast-text" }, text),
    action ? h("button", { type: "button", onclick: () => { close(); action.run(); } }, action.label) : null,
    h("button", { type: "button", class: "toast-close", "aria-label": "×", onclick: close }, icon(ICONS.close, 16)));
  area.append(item);
  if (!sticky) {
    setTimeout(close, kind === "error" ? 9000 : 4500);
  }
  return close;
}

/**
 * Offers a few actions in the page's own dialog: `options` are { value, label, danger? }.
 * Resolves to the chosen value, or null for Avbryt / a tap outside.
 */
export function chooseDialog({ title, text, options, cancel }) {
  return new Promise((resolve) => {
    const dialog = h("dialog", { class: "mv-dialog choose" },
      h("form", { method: "dialog" },
        h("h2", {}, title),
        text ? h("p", { class: "muted" }, text) : null,
        h("div", { class: "choose-buttons" },
          options.map((option) => h("button", { value: option.value, type: "submit", class: option.danger ? "danger" : "" }, option.label)),
          h("button", { value: "", type: "submit" }, cancel))));
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        dialog.close("");
      }
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue || null);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
