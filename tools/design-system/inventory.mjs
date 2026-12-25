/**
 * Counts how Modellvisaren looks, from its own files: the XAML pages, the web pages' stylesheets and the styles
 * set from JavaScript, and what looks.mjs measured. Writes docs/design-system/inventory.json (every value with
 * its places) and the tables of docs/design-system/INVENTORY.md, between their `<!-- count:... -->` marks;
 * the text around the tables is written by hand and left alone.
 *
 *   node tools/design-system/looks.mjs        measure the controls again (Edge, about 10 s)
 *   node tools/design-system/inventory.mjs    count and write
 *   node tools/design-system/inventory.mjs --check    write nothing, fail when the files do not match the count
 *
 * Plain node, no packages.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { canonical, coloursIn, contrast, over, parseColour } from "./colour.mjs";
import { readCss, readJs, readXaml, splitTop } from "./read.mjs";

const root = new URL("../../", import.meta.url);
const file = (path) => fileURLToPath(new URL(path, root));
const read = (path) => readFileSync(file(path), "utf8").replace(/\r\n/g, "\n");
const list = (folder, ending) => readdirSync(file(folder), { recursive: true }).map((name) => `${folder}/${String(name).replaceAll("\\", "/")}`)
  .filter((name) => name.endsWith(ending)).sort();

// ------------------------------------------------------------------ what is a surface

/** The part of the page a CSS rule is for: the first pattern its selector fits. */
const SURFACES = {
  "viewer/viewer.css": [
    ["3D: scrollbars", /scrollbar|^\.mv-root \*/], ["3D: right-click menu", /mv-menu/], ["3D: progress", /mv-progress/],
    ["3D: measured length", /mv-measure/], ["3D: info panel", /mv-info/], ["3D: layers panel", /mv-cloud/],
    ["3D: rail", /mv-rail/], ["3D: section tool", /mv-tool/], ["3D: filter panel", /mv-panel|mv-filter/], ["3D: frame", /./],
  ],
  "viewer/sheet.css": [
    ["Ritning: sheet view", /\.sv-/], ["Ritning: properties", /\.pp-|sp-props/], ["Ritning: Mät yta", /sp-measure|sp-popout-toggle|sp-model-actions/],
    ["Ritning: template tabs", /sp-tab(?!le)/], ["Ritning: template menu", /sp-mall-menu|sp-mall-tick/], ["Ritning: Modellkontroll", /sp-check|sp-rule/],
    ["Ritning: filter builder", /sp-filter|sp-fb|sp-global/], ["Ritning: dialogs", /tb-dialog|sp-lookup/], ["Ritning: column menu", /tb-menu/],
    ["Ritning: columns panel", /tb-columns|tb-format(?!-mark)|tb-grip/], ["Ritning: table", /\.tb-/], ["Ritning: frame and bars", /./],
  ],
  "viewer/drawing.css": [["DWG: moon button", /dw-theme/], ["DWG: layers panel", /dw-layer|dw-search|dw-drawing/], ["DWG: frame", /./]],
};
const COLOUR_PROPERTY = /^(color|background|background-color|border.*|outline.*|fill|stroke|box-shadow|accent-color|scrollbar-color|caret-color)$/;
/** Variables that hold no colour. */
const NOT_A_COLOUR = /-(radius|shadow|font|h|fr)$/;
const places = (map, key, where) => {
  (map[key] ??= []).push(where);
};
const sorted = (map) => Object.fromEntries(Object.entries(map).sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1)));

// ------------------------------------------------------------------ the stylesheets

const variables = {};
const uses = {};
const surfaces = {};
const scales = { "font size": {}, "font weight": {}, "font family": {}, radius: {}, shadow: {}, "z-index": {}, spacing: {}, "height": {}, "border": {}, transition: {} };
const fixedColours = {};
const important = [];

const surface = (name) => (surfaces[name] ??= {
  rules: 0, variableColours: 0, fixedColours: 0, sizes: new Set(), radii: new Set(), shadows: new Set(), spacing: new Set(), heights: new Set(), z: new Set(),
  hover: 0, focus: 0, disabled: 0,
});

for (const [path, kinds] of Object.entries(SURFACES)) {
  for (const rule of readCss(read(path))) {
    const name = kinds.find(([, pattern]) => pattern.test(rule.selector))[0];
    const s = surface(name);
    s.rules++;
    s.hover += /:hover/.test(rule.selector) ? 1 : 0;
    s.focus += /:focus/.test(rule.selector) ? 1 : 0;
    s.disabled += /:disabled/.test(rule.selector.replace(/:not\(:disabled\)/g, "")) ? 1 : 0;
    for (const { property, value, line } of rule.declarations) {
      const where = `${path}:${line}`;
      const written = value.replace(/\s*!important$/, "");
      if (written !== value) {
        important.push(where);
      }
      const reads = [...written.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]);
      for (const variable of reads) {
        places(uses, variable, where);
      }
      if (property.startsWith("--")) {
        places(variables, property, { where, selector: rule.selector, value: written });
        // A variable set beside the rules that use it (an axis' colour) is a colour written out all the same.
        continue;
      }
      if (COLOUR_PROPERTY.test(property)) {
        s.variableColours += reads.filter((v) => !NOT_A_COLOUR.test(v)).length;
        for (const colour of coloursIn(written)) {
          s.fixedColours++;
          places(fixedColours, canonical(colour), where);
        }
      }
      const add = (scale, v, set) => {
        places(scales[scale], v, where);
        set?.add(v);
      };
      if (property === "font") {
        const m = /^(?:(\d{3}) )?([\d.]+px)(?:\/([\d.]+))? ?(.*)$/.exec(written);
        if (m) {
          add("font size", m[2], s.sizes);
          if (m[1]) {
            add("font weight", m[1]);
          }
          add("font family", m[4]);
        }
      } else if (property === "font-size") {
        add("font size", written, s.sizes);
      } else if (property === "font-weight") {
        add("font weight", written);
      } else if (property === "font-family") {
        add("font family", written);
      } else if (property === "border-radius") {
        add("radius", written, s.radii);
      } else if (property === "box-shadow" && written !== "none") {
        add("shadow", written, s.shadows);
      } else if (property === "z-index") {
        add("z-index", written, s.z);
      } else if (/^(padding|margin|gap)/.test(property)) {
        for (const v of splitTop(written, " ").filter((x) => /^-?[\d.]+px$/.test(x))) {
          add("spacing", v.replace("-", ""), s.spacing);
        }
      } else if (/^(min-)?height$/.test(property) && /^\d+px$/.test(written) && parseFloat(written) >= 14 && parseFloat(written) <= 60) {
        add("height", written, s.heights);
      } else if (/^border(-\w+)?$/.test(property) && /px/.test(written)) {
        add("border", written.replace(/var\([^)]*\)|#[0-9a-f]+/gi, "colour"));
      } else if (property === "transition" || property === "animation") {
        add("transition", written);
      }
    }
  }
}

// ------------------------------------------------------------------ the scripts

const scripts = {};
const icons = [];
/** Characters used as icons, by what they are. */
const GLYPHS = { "×": "close", "✕": "close", "&#x2715;": "close", "⠿": "drag grip", "✓": "done", "✗": "failed", "▾": "open", "▸": "closed", "⌄": "open", "›": "closed", "▼": "sorted", "▲": "sorted", "ƒ": "format", "Σ": "sum", "⇄": "classified", "↑": "move", "↓": "move" };
const glyphs = {};
for (const path of list("viewer/src", ".js")) {
  const { code, strings, line } = readJs(read(path));
  const found = { colours: [], reads: [], inline: [] };
  for (const { text, line: at } of strings) {
    // In a page's markup a colour stands in an attribute; elsewhere the whole string is one, or a CSS value in it.
    for (const colour of coloursIn(text).filter((c) => c.startsWith("#") || /\(/.test(c))) {
      if (!/^#?\w+:$|querySelector/.test(text)) {
        found.colours.push({ value: canonical(colour), where: `${path}:${at}` });
      }
    }
    for (const m of text.matchAll(/--_?(?:mv|sp|dw)-[\w-]+/g)) {
      found.reads.push(m[0]);
      places(uses, m[0], `${path}:${at}`);
    }
    for (const m of text.matchAll(/style="/g)) {
      found.inline.push(`${path}:${at}`);
    }
    for (const m of text.matchAll(/<svg viewBox="([^"]+)" width="(\d+)"[^>]*>(?:<path fill="currentColor")?/g)) {
      const stroke = [...new Set([...text.matchAll(/stroke-width="([\d.]+)"/g)].map((x) => x[1]))];
      icons.push({ where: `${path}:${at}`, grid: m[1], size: Number(m[2]), stroke: stroke.length > 0 ? stroke.join("/") : "filled" });
    }
    for (const [glyph, means] of Object.entries(GLYPHS)) {
      if (text.includes(glyph) && text.length < 4000 && /<|^.{1,3}$|^ .$/.test(text)) {
        places(glyphs, `${glyph} ${means}`, `${path}:${at}`);
      }
    }
  }
  for (const m of code.matchAll(/(?:Color|Light|setClearColor)\([^)\n]*?(0x[0-9a-fA-F]{6})(?:[^)\n]*?(0x[0-9a-fA-F]{6}))?|color: (0x[0-9a-fA-F]{6})/g)) {
    for (const hex of m.slice(1).filter(Boolean)) {
      found.colours.push({ value: `#${hex.slice(2).toLowerCase()}`, where: `${path}:${line(m.index)}` });
    }
  }
  for (const m of code.matchAll(/\.style\.(\w+)\s*=(?!=)|\.style\.setProperty\(|\.style\.cssText/g)) {
    found.inline.push(`${path}:${line(m.index)}`);
  }
  if (found.colours.length + found.reads.length + found.inline.length > 0) {
    scripts[path] = found;
  }
}

// ------------------------------------------------------------------ the XAML

const xaml = {};
const glyphNames = {};
for (const path of [...list("app", ".xaml")].filter((p) => !/\/(bin|obj)\//.test(p))) {
  const { attributes } = readXaml(read(path));
  const page = (xaml[path] = { theme: {}, styles: {}, fixedColours: [], fontSize: {}, radius: {}, spacing: {}, glyphs: {} });
  for (const { name, value, line } of attributes) {
    const where = `${path}:${line}`;
    const theme = /^\{ThemeResource (\w+)\}$/.exec(value)?.[1];
    const style = /^\{StaticResource (\w+)\}$/.exec(value)?.[1];
    if (theme) {
      places(page.theme, theme, where);
    } else if (style) {
      places(page.styles, style, where);
    } else if (/(Background|Foreground|BorderBrush|Color|Fill)$/.test(name) && value !== "Transparent") {
      page.fixedColours.push(where);
    } else if (/FontSize$/.test(name)) {
      places(page.fontSize, value, where);
    } else if (/CornerRadius$/.test(name)) {
      places(page.radius, value, where);
    } else if (/^(Padding|Margin|Spacing|RowSpacing|ColumnSpacing)$/.test(name)) {
      for (const v of value.split(",")) {
        places(page.spacing, v, where);
      }
    } else if (name === "Glyph") {
      places(page.glyphs, value, where);
      places(glyphNames, value, where);
    }
  }
}
const codeBrushes = [];
for (const path of list("app", ".cs").filter((p) => !/\/(bin|obj)\//.test(p))) {
  read(path).split("\n").forEach((text, i) => {
    if (/Resources\["\w+Brush"\]|Colors\.(?!Transparent)\w+|Color\.FromArgb/.test(text)) {
      codeBrushes.push(`${path}:${i + 1}`);
    }
  });
}

// ------------------------------------------------------------------ the measured controls

const looks = JSON.parse(read("docs/design-system/looks.json"));
const measured = Object.entries(looks.pages).flatMap(([page, items]) => Object.entries(items).map(([label, item]) => ({ page, label, ...item })));
const state = (item, theme, name) => ({ ...item[theme].rest, ...(item[theme].states ?? item[theme])[name] });
/** What a person sees of a control at rest: not its width, which the text gives. */
const lookOf = (item, theme = "dark") => {
  const r = item[theme].rest;
  return [`${Math.round(r.height)} high`, `padding ${r.padding}`, r.font, `radius ${r.radius}`, r.border, r.background, r.colour, r.shadow, r.opacity].join("; ");
};
const kinds = {};
for (const item of measured) {
  (kinds[item.kind] ??= []).push(item);
}

// ------------------------------------------------------------------ tables

const table = (head, rows) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n");
const top = (map, n = 12) => {
  const entries = Object.entries(sorted(map));
  return entries.slice(0, n).map(([value, at]) => `\`${value}\` ${at.length}`).join(", ") + (entries.length > n ? `, and ${entries.length - n} more` : "");
};
const sum = (values) => values.reduce((a, b) => a + b, 0);
const size = (value) => parseFloat(value);
const inOrder = (set) => [...set].sort((a, b) => size(a) - size(b)).join(", ") || "-";
const blocks = {};

const own = Object.entries(surfaces);
blocks.surfaces = table(
  ["Part", "Rules", "Colours by variable", "Colours written out", "Font sizes", "Corners", "Shadows", "Spacings", "Heights", "z-index", "Hover / focus / disabled rules"],
  [...own.map(([name, s]) => [name, s.rules, s.variableColours, s.fixedColours, inOrder(s.sizes), inOrder(s.radii).replaceAll("var(--_mv-radius)", "8px (var)"), s.shadows.size, s.spacing.size, inOrder(s.heights), inOrder(s.z), `${s.hover} / ${s.focus} / ${s.disabled}`]),
    ["**All**", sum(own.map(([, s]) => s.rules)), sum(own.map(([, s]) => s.variableColours)), sum(own.map(([, s]) => s.fixedColours)),
      `${Object.keys(scales["font size"]).length} different`, `${Object.keys(scales.radius).length} different`, `${Object.keys(scales.shadow).length} different`, `${Object.keys(scales.spacing).length} different`,
      `${Object.keys(scales.height).length} different`, `${Object.keys(scales["z-index"]).length} different`, `${sum(own.map(([, s]) => s.hover))} / ${sum(own.map(([, s]) => s.focus))} / ${sum(own.map(([, s]) => s.disabled))}`]],
);

const pages = Object.entries(xaml);
blocks.xaml = table(
  ["XAML file", "Theme colours", "Colours written out", "Named styles", "Font sizes", "Corners", "Spacings"],
  pages.map(([path, p]) => [path.replace("app/", ""), sum(Object.values(p.theme).map((x) => x.length)), p.fixedColours.length, Object.keys(p.styles).join(", ") || "-", inOrder(new Set(Object.keys(p.fontSize))), inOrder(new Set(Object.keys(p.radius))), inOrder(new Set(Object.keys(p.spacing)))]),
);

blocks.scripts = table(
  ["Script", "Colours written out", "Which", "Viewer variables read", "Styles set on elements"],
  Object.entries(scripts).map(([path, s]) => [path.replace("viewer/src/", ""), s.colours.length, [...new Set(s.colours.map((c) => c.value))].slice(0, 8).map((c) => `\`${c}\``).join(" ") + (new Set(s.colours.map((c) => c.value)).size > 8 ? " ..." : "") || "-", s.reads.length, s.inline.length]),
);

blocks.scales = table(["Scale", "Different values", "Most used"], Object.entries(scales).map(([name, map]) => [name, Object.keys(map).length, top(map, name === "font family" || name === "shadow" ? 9 : 14)]));
blocks.fixed = table(["Colour", "Times", "Where"], Object.entries(sorted(fixedColours)).map(([value, at]) => [`\`${value}\``, at.length, at.slice(0, 4).map((w) => w.replace("viewer/", "")).join(", ") + (at.length > 4 ? " ..." : "")]));

// The same role in the three sets of variables.
const ROLES = [
  ["text", "text", "text", "text"], ["muted text", "muted", "muted", "muted"], ["surface", "surface", "solid", "panel"], ["border", "border", "border", "line"],
  ["hover", "hover", "hover", null], ["accent", "accent", "accent", null], ["text on accent", "on-accent", null, null], ["selection", "selection", null, "selection"],
  ["shadow", "shadow", null, null], ["corner", "radius", null, null], ["scrollbar", "scroll", null, null], ["behind the page", null, "paper", "bg"],
];
const valueOf = (variable, theme) => {
  const all = variables[variable] ?? [];
  const light = all.find((v) => v.selector.includes('"light"'));
  const dark = all.find((v) => !v.selector.includes('"light"'));
  const value = (theme === "light" ? light ?? dark : dark)?.value ?? "-";
  return /^var\(--[\w-]+, (.*)\)$/.exec(value)?.[1] ?? value;
};
blocks.roles = table(
  ["Role", "3D viewer `--mv-*`", "Ritning `--sp-*`", "DWG `--dw-*`", "Same?"],
  ROLES.map(([role, mv, sp, dw]) => {
    const cells = [mv && `--_mv-${mv}`, sp && `--sp-${sp}`, dw && `--dw-${dw}`].map((v) => (v ? [valueOf(v, "dark"), valueOf(v, "light")] : null));
    const given = cells.filter(Boolean).map((c) => c.map(canonical).join());
    return [role, ...cells.map((c) => (c ? (c[0] === c[1] ? `\`${c[0]}\`` : `\`${c[0]}\` / \`${c[1]}\``) : "none")), given.length < 2 ? "only here" : new Set(given).size === 1 ? "yes" : "**no**"];
  }),
);

const defined = Object.keys(variables);
/** A private copy reads the public name; a host's name counts as used through it. */
const unused = defined.filter((v) => !uses[v]);
const undefinedReads = Object.keys(uses).filter((v) => !variables[v] && !/^--mv-/.test(v));
const hostNames = Object.keys(uses).filter((v) => /^--mv-/.test(v) && !variables[v]);
blocks.variables = table(["Variables", "Count", "Names"], [
  ["A host can set (`--mv-*`)", hostNames.length, hostNames.map((v) => `\`${v}\``).join(" ")],
  ["The viewer's private copies (`--_mv-*`)", defined.filter((v) => v.startsWith("--_mv-")).length, "one for each of the above"],
  ["Set inside the viewer", defined.filter((v) => v.startsWith("--mv-")).length, defined.filter((v) => v.startsWith("--mv-")).map((v) => `\`${v}\``).join(" ")],
  ["Ritning (`--sp-*`)", defined.filter((v) => v.startsWith("--sp-")).length, defined.filter((v) => v.startsWith("--sp-")).map((v) => `\`${v}\` ${uses[v]?.length ?? 0}`).join(", ")],
  ["DWG (`--dw-*`)", defined.filter((v) => v.startsWith("--dw-")).length, defined.filter((v) => v.startsWith("--dw-")).map((v) => `\`${v}\` ${uses[v]?.length ?? 0}`).join(", ")],
  ["Defined, never read", unused.length, unused.map((v) => `\`${v}\``).join(" ") || "-"],
  ["Read, never defined in the CSS (set from JavaScript)", undefinedReads.length, undefinedReads.map((v) => `\`${v}\``).join(" ") || "-"],
]);

blocks.kinds = table(
  ["Kind", "Measured", "Different looks (dark)", "Heights", "Font sizes", "Corners"],
  Object.entries(kinds).filter(([kind]) => kind !== "text").map(([kind, items]) => [
    kind, items.length, new Set(items.map((i) => lookOf(i))).size,
    kind === "panel" || kind === "menu" || kind === "dialog" || kind === "empty" ? "-" : inOrder(new Set(items.map((i) => `${Math.round(i.dark.rest.height)}`))),
    inOrder(new Set(items.map((i) => i.dark.rest.font.split(" ")[0]))), inOrder(new Set(items.map((i) => i.dark.rest.radius))),
  ]),
);

const short = (text) => canonical(text.trim());
blocks.looks = table(
  ["Kind", "Control", "Page", "Size", "Font", "Corner", "Border", "Ground", "Text"],
  measured.filter((i) => !["text", "list row", "slider", "checkbox"].includes(i.kind)).sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0)).map((i) => {
    const r = i.dark.rest;
    const border = /^([\d.]+px) (\w+) (.+)$/.exec(r.border);
    const still = ["panel", "menu", "dialog", "empty", "error", "loading"].includes(i.kind);
    return [i.kind, i.label, i.page, still ? "-" : `${Math.round(r.width)} x ${Math.round(r.height)}`, r.font, r.radius, !border || r.border.includes("|") ? "some sides" : border[2] === "none" ? "none" : `${border[2]} ${short(border[3])}`, short(r.background), short(r.colour)];
  }),
);

const says = (item, name) => {
  const s = item.dark[name];
  return s === undefined ? "n/a" : Object.keys(s).some((k) => !["contrast", "width", "height"].includes(k)) ? "yes" : "**none**";
};
/** Pressed is measured with the pointer over it, so it is a look of its own only when it differs from hover. */
const pressed = (i) => (i.dark.pressed === undefined ? "n/a" : JSON.stringify(i.dark.pressed) === JSON.stringify(i.dark.hover) ? "as hover" : "yes");
const focus = (i) => {
  const o = i.dark.focus?.outline;
  if (i.dark.focus === undefined) {
    return "n/a";
  }
  return o === undefined ? (i.dark.focus.background ? "background only" : "**none**") : / auto /.test(o) ? "browser's own" : `accent ring ${o.split(" ")[0]}`;
};
const stateRows = Object.entries(kinds).filter(([, items]) => items.some((i) => i.dark.hover)).map(([kind, items]) => {
  const tally = (f) => {
    const n = {};
    for (const i of items) {
      n[f(i)] = (n[f(i)] ?? 0) + 1;
    }
    delete n["n/a"];
    return Object.entries(n).map(([k, v]) => `${k} ${v}`).join(", ") || "-";
  };
  return [kind, items.length, tally((i) => says(i, "hover")), tally(pressed), tally(focus), tally((i) => says(i, "on")), tally((i) => says(i, "disabled"))];
});
blocks.states = table(["Kind", "Measured", "Hover", "Pressed", "Keyboard focus", "On", "Disabled"], stateRows);

const ICON = new Set(["icon button", "close button"]);
const weak = [];
for (const item of measured) {
  // The 3D viewer's texts are the same on both pages; what the Ritning page changes is told once.
  for (const name of ["rest", "hover", "on"]) {
    const values = ["dark", "light"].map((theme) => (item[theme][name] ? state(item, theme, name).contrast : undefined));
    const needs = ICON.has(item.kind) || (item.kind === "toggle" && /Rail|Moon/.test(item.label)) ? 3 : 4.5;
    if (values.some((v) => v !== undefined && v < needs)) {
      weak.push({ item, name, values, needs });
    }
  }
}
const mark = (v, needs) => (v === undefined ? "-" : v < needs ? `**${v.toFixed(2)}**` : v.toFixed(2));
blocks.contrast = table(["Control", "Page", "State", "Dark", "Light", "Needs"], weak.map(({ item, name, values, needs }) => [item.label, item.page, name, mark(values[0], needs), mark(values[1], needs), needs]));

// Floating panels are see-through: the text's ground depends on the model behind it.
const ground = (theme) => (theme === "light" ? "light" : "dark");
const behindRows = [["3D panel text", "--_mv-text", "--_mv-surface"], ["3D panel muted text", "--_mv-muted", "--_mv-surface"], ["3D text on accent", "--_mv-on-accent", "--_mv-accent"], ["DWG panel muted text", "--dw-muted", "--dw-panel"]].map(([name, ink, on]) => [
  name, ...["dark", "light"].flatMap((theme) => {
    const surfaceColour = parseColour(valueOf(on, theme));
    const text = parseColour(valueOf(ink, theme));
    return [looks.behind[ground(theme)], [255, 255, 255, 1], [0, 0, 0, 1]].map((b) => {
      const under = over(surfaceColour, b);
      return mark(contrast(over(text, under), under), 4.5);
    });
  }),
]);
blocks.behind = table(["Text", "Dark: over the app", "over white", "over black", "Light: over the app", "over white", "over black"], behindRows);

// What a field's edge is against its own ground and what is around it: 3 is asked for a control's outline.
const edges = measured.filter((i) => ["field", "select", "button", "toggle"].includes(i.kind) && /^[\d.]+px solid/.test(i.dark.rest.border)).map((i) => ["dark", "light"].map((theme) => {
  const line = parseColour(i[theme].rest.border.replace(/^[\d.]+px \w+ /, ""));
  return line[3] === 0 ? null : contrast(over(line, looks.behind[theme]), looks.behind[theme]);
}));
const edgeRange = (n) => {
  const v = edges.map((e) => e[n]).filter((x) => x !== null).sort((a, b) => a - b);
  return `${v[0].toFixed(2)} to ${v.at(-1).toFixed(2)} (middle ${v[v.length >> 1].toFixed(2)})`;
};
blocks.edges = table(["Outline of buttons, selects and fields against the page", "Dark", "Light", "Needs"], [[`${edges.length} controls with a solid border`, edgeRange(0), edgeRange(1), "3, where the outline is all that shows the control"]]);

const small = measured.filter((i) => i.dark.hover && !["list row", "slider"].includes(i.kind) && Math.min(i.dark.rest.width, i.dark.rest.height) < 24);
blocks.targets = table(["Control", "Page", "Size"], small.map((i) => [i.label, i.page, `${Math.round(i.dark.rest.width)} x ${Math.round(i.dark.rest.height)}`]).sort((a, b) => parseFloat(a[2].split("x ")[1]) - parseFloat(b[2].split("x ")[1])));

// The viewer in the app's two tabs.
const inTabs = Object.entries(looks.pages["3D viewer (Modell)"]).map(([label, a]) => {
  const b = looks.pages["3D viewer (Ritning)"][label];
  const differs = ["height", "padding", "font", "radius", "border", "background"].filter((k) => a.dark.rest[k] !== b.dark.rest[k]);
  return { label, kind: a.kind, a: a.dark.rest, b: b.dark.rest, differs };
}).filter((x) => x.differs.length > 0 && !["panel", "text", "slider", "checkbox"].includes(x.kind));
blocks.tabs = table(["3D viewer's control", "In Modell", "In Ritning"], inTabs.map((x) => {
  const tell = (r) => x.differs.map((k) => (k === "border" ? `border ${/none/.test(r[k]) ? "none" : short(r[k].replace(/^[\d.]+px \w+ /, ""))}` : k === "background" ? `ground ${short(r[k])}` : k === "radius" ? `corner ${r[k]}` : k === "font" ? r[k].replace(/ 400$/, "") : `${k} ${r[k]}`)).join(", ");
  return [x.label, tell(x.a), tell(x.b)];
}));

blocks.icons = table(["Icons", "Count", "Which"], [
  ["Drawn (SVG), by grid / size / line", icons.length, Object.entries(icons.reduce((n, i) => ({ ...n, [`${i.grid.replace("0 0 ", "").replace(" ", "x")} / ${i.size} / ${i.stroke}`]: (n[`${i.grid.replace("0 0 ", "").replace(" ", "x")} / ${i.size} / ${i.stroke}`] ?? 0) + 1 }), {})).map(([k, v]) => `${k}: ${v}`).join("; ")],
  ["Characters used as icons", Object.keys(glyphs).length, Object.entries(glyphs).map(([k, at]) => `${k.replace("&#x2715;", "✕ (as a code)")} ${at.length}`).join(", ")],
  ["Windows' icon font (XAML)", Object.keys(glyphNames).length, Object.entries(sorted(glyphNames)).map(([k, at]) => `${k.replace("&#x", "").replace(";", "")} ${at.length}`).join(", ")],
]);

const buttons = ["button", "icon button", "close button", "toggle"].flatMap((k) => kinds[k]);
const scriptColours = Object.values(scripts).flatMap((s) => s.colours);
const figures = {
  "colours.fixed.css": sum(Object.values(fixedColours).map((x) => x.length)),
  "colours.fixed.css.different": Object.keys(fixedColours).length,
  "colours.fixed.js": scriptColours.length,
  "colours.fixed.js.different": new Set(scriptColours.map((c) => c.value)).size,
  "colours.fixed.xaml": sum(pages.map(([, p]) => p.fixedColours.length)),
  "colours.byVariable.css": sum(own.map(([, s]) => s.variableColours)),
  "looks.button": new Set(buttons.map((i) => lookOf(i))).size,
  "looks.field": new Set([...kinds.field, ...kinds.select].map((i) => lookOf(i))).size,
  "looks.menu": new Set(kinds.menu.map((i) => lookOf(i).replace(/^\d+ high; /, ""))).size,
  "looks.panel": new Set(kinds.panel.map((i) => lookOf(i).replace(/^\d+ high; /, ""))).size,
  "scale.fontSize": Object.keys(scales["font size"]).length,
  "scale.radius": Object.keys(scales.radius).length,
  "scale.shadow": Object.keys(scales.shadow).length,
  "scale.spacing": Object.keys(scales.spacing).length,
  "scale.height": Object.keys(scales.height).length,
  "scale.zIndex": Object.keys(scales["z-index"]).length,
  "css.important": important.length,
  "targets.under24": small.length,
  "contrast.weak": weak.length,
  "variables.defined": defined.length,
  "variables.unused": unused.length,
};
blocks.figures = table(["Figure", "Now"], Object.entries(figures).map(([k, v]) => [`\`${k}\``, v]));

// ------------------------------------------------------------------ written, or checked

const plain = (value) => JSON.parse(JSON.stringify(value, (_, v) => (v instanceof Set ? [...v] : v)));
const json = `${JSON.stringify(plain({
  figures, surfaces, scales: Object.fromEntries(Object.entries(scales).map(([k, v]) => [k, sorted(v)])), fixedColours: sorted(fixedColours), variables, uses: sorted(uses), important, scripts, xaml, codeBrushes, icons, glyphs,
}), null, 1)}\n`;
const document = "docs/design-system/INVENTORY.md";
let text = existsSync(file(document)) ? read(document) : Object.keys(blocks).map((name) => `<!-- count:${name} -->\n<!-- /count -->\n`).join("\n");
const placed = new Set();
text = text.replace(/(<!-- count:([\w-]+) -->\n)[\s\S]*?(<!-- \/count -->)/g, (_, open, name, close) => {
  if (!blocks[name]) {
    throw new Error(`${document}: no table called ${name}. There are: ${Object.keys(blocks).join(", ")}`);
  }
  placed.add(name);
  return `${open}\n${blocks[name]}\n\n${close}`;
});
const missing = Object.keys(blocks).filter((name) => !placed.has(name));
if (missing.length > 0) {
  console.log(`Not in ${document}: ${missing.join(", ")}`);
}
if (process.argv.includes("--check")) {
  const same = read(document) === text && existsSync(file("docs/design-system/inventory.json")) && read("docs/design-system/inventory.json") === json;
  console.log(same ? "The inventory matches the code." : "The inventory does not match the code: run node tools/design-system/inventory.mjs");
  process.exitCode = same ? 0 : 1;
} else {
  writeFileSync(file(document), text);
  writeFileSync(file("docs/design-system/inventory.json"), json);
  console.log(`${document} and inventory.json written: ${Object.entries(figures).map(([k, v]) => `${k} ${v}`).join(", ")}`);
}
