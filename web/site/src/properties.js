/**
 * A picked element's properties (the viewer's `select` item, viewer/lib/index.d.ts Item),
 * laid out as the Windows app's pane does it (app/Views/ModelPage.xaml.cs, ShowItem):
 * the name as the title; class, type and - with several models open - the file under it;
 * then Attribut with the GlobalId first, then each property and quantity set, the type's
 * marked "typ", the first ones open.
 */

import { t } from "./i18n.js";
import { h, fill, icon, ICONS } from "./ui.js";

/** The layout of an item, without the DOM: what the pane shows and in which order. */
export function sections(item, { several = false } = {}) {
  const title = item.name || item.category;
  const subtitle = [item.category, item.type ?? "", several ? item.file ?? "" : ""].filter((part) => part).join("  ·  ");
  const attributes = [["GlobalId", item.guid ?? ""]]
    .concat((item.attributes ?? []).filter((a) => a.name !== "GlobalId").map((a) => [a.name, a.value ?? ""]))
    .filter(([, value]) => value !== "");
  const groups = [{ title: t("Attribut", "Attributes"), badge: null, rows: attributes }];
  for (const group of item.groups ?? []) {
    groups.push({
      title: group.name,
      badge: group.origin === "type" ? t("typ", "type") : null,
      rows: (group.properties ?? []).map((p) => [p.name, p.value ?? ""]),
    });
  }
  // The Windows pane opens the attributes and the first two sets.
  return { title, subtitle, groups: groups.map((group, index) => ({ ...group, expanded: index < 3 })) };
}

/** Draws `item` into `pane`; `onClose` is the close button's. */
export function renderProperties(pane, item, { several, onClose }) {
  const layout = sections(item, { several });
  fill(pane,
    h("div", { class: "properties-grip", "aria-hidden": "true" }),
    h("div", { class: "properties-head" },
      h("div", { class: "properties-titles" },
        h("h2", { class: "properties-title" }, layout.title),
        layout.subtitle ? h("p", { class: "properties-subtitle" }, layout.subtitle) : null),
      h("button", { type: "button", class: "icon-button", "aria-label": t("Stäng", "Close"), onclick: onClose }, icon(ICONS.close))),
    h("div", { class: "properties-body" },
      layout.groups.map((group) => h("details", { class: "property-group", open: group.expanded },
        h("summary", {},
          h("span", { class: "group-title" }, group.title),
          h("span", { class: "group-count" }, group.badge ? `${group.badge} · ${group.rows.length}` : `${group.rows.length}`)),
        h("dl", { class: "property-rows" },
          group.rows.map(([name, value]) => [h("dt", {}, name), h("dd", {}, value === "" ? "—" : value)]))))));
}
