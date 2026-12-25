/**
 * Counts how Modellvisaren looks, from its source: the XAML pages, the web pages' stylesheets, and the markup and
 * styles in their scripts. Pure: `takeInventory({ path: text })` returns the count, the same for the same files.
 *
 * `kinds` holds every figure a budget can hold as `{ figure: { kind: [where] } }`. They count kinds, never instances,
 * so a change can always keep to them by using something that exists.
 */

import { canonical, coloursIn } from "./colour.mjs";
import { readCss, readJs, readXaml, splitTop, ts } from "./read.mjs";

/** A file longer than this is listed, as in the portal's inventory. */
const LONG_FILE = 500;
/** An element with no class that styles it: it looks as its container's rule says. */
const PLAIN = "(its container's)";
/** Classes that say an element is on: a state, not a look of its own. */
const STATE = new Set(["on", "tb-on"]);

/** What the count reads: the app's own source, no tests, build output, tools or packages. */
export const isCounted = (path) => /^viewer\/(viewer|sheet|drawing)\.css$|^viewer\/(index|sheet|drawing)\.html$|^viewer\/src\/.*\.js$|^app\/.*\.xaml$|^app\/(Views\/.*|MainWindow\.xaml|App\.xaml)\.cs$/.test(path) && !/\/(bin|obj|Assets)\//.test(path);
const areaOf = (path) => (path.startsWith("app/") ? "Shell (WinUI)" : /^viewer\/(src\/sheet\/|sheet\.)/.test(path) ? "Ritning" : /^viewer\/(src\/drawing|drawing\.)/.test(path) ? "DWG" : "3D viewer");
/** An area's parts in SURFACES. */
const CSS_AREA = { "Shell (WinUI)": "-", Ritning: "Ritning:", DWG: "DWG:", "3D viewer": "3D:" };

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
export const sorted = (map) => Object.fromEntries(Object.entries(map).sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1)));

export function takeInventory(all) {
  const files = Object.fromEntries(Object.entries(all).filter(([path]) => isCounted(path)).sort(([a], [b]) => (a < b ? -1 : 1)));
  const own = (ending) => Object.keys(files).filter((path) => path.endsWith(ending));
  const lines = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, text.replace(/\n$/, "").split("\n").length]));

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
    for (const rule of readCss(files[path] ?? "")) {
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
  for (const path of own(".js")) {
    const { code, strings, line } = readJs(files[path]);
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
  for (const path of own(".xaml")) {
    const { attributes, text } = readXaml(files[path]);
    const page = (xaml[path] = { theme: {}, styles: {}, fixedColours: [], fontSize: {}, radius: {}, spacing: {}, glyphs: {}, tags: {} });
    for (const m of text.matchAll(/<(?:\w+:)?(Button|ToggleButton|ToggleSwitch|ComboBox|RadioButtons|CheckBox|TextBox|ProgressBar|ProgressRing|SettingsCard|Expander|NavigationViewItem|FontIcon|ScrollViewer|Border|HyperlinkButton|InfoBar)[\s>]/g)) {
      page.tags[m[1]] = (page.tags[m[1]] ?? 0) + 1;
    }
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
  for (const path of own(".cs")) {
    files[path].split("\n").forEach((text, i) => {
      if (/Resources\["\w+Brush"\]|Colors\.(?!Transparent)\w+|Color\.FromArgb/.test(text)) {
        codeBrushes.push(`${path}:${i + 1}`);
      }
    });
  }

  const pages = Object.entries(xaml);

  // ------------------------------------------------------------------ hand-made elements

  /** The classes that decide how what they sit on looks at rest. */
  const LOOK = /^(color|background|background-color|border.*|box-shadow|font|font-size|font-weight|height|min-height|padding.*)$/;
  const styled = new Set();
  const inCss = Object.create(null);
  for (const [path] of Object.entries(SURFACES)) {
    for (const rule of readCss(files[path] ?? "")) {
      for (const one of splitTop(rule.selector, ",")) {
        for (const m of one.matchAll(/\.([a-zA-Z][\w-]*)/g)) {
          places(inCss, m[1], `${path}:${rule.line}`);
        }
        const last = one.trim().split(/[\s>+~]+/).at(-1);
        if (!/:(hover|focus|active|disabled)/.test(last) && rule.declarations.some((d) => LOOK.test(d.property))) {
          for (const m of last.replace(/:not\([^)]*\)/g, "").matchAll(/\.([a-zA-Z][\w-]*)/g)) {
            styled.add(m[1]);
          }
        }
      }
    }
  }
  const elements = Object.create(null);
  const written = Object.create(null);
  const mentioned = new Set();
  /** Classes a script looks up: they need no style. */
  const hooks = new Set();
  const natives = {};
  const functions = Object.create(null);
  const TAG = /<(button|input|select|textarea|table|dialog)\b([^>]*)/g;
  const element = (tag, classes, type, where) => {
    const look = classes.filter((c) => styled.has(c) && !STATE.has(c)).sort().join(" ") || PLAIN;
    (elements[tag] ??= []).push({ look, type: tag === "input" ? type || "text" : undefined, where, area: areaOf(where) });
  };
  const markup = (text, at, path) => {
    for (const m of text.matchAll(TAG)) {
      const classes = (/class="([^"]*)"/.exec(m[2])?.[1] ?? "").replace(/\$\{\}/g, " ").split(/\s+/).filter(Boolean);
      element(m[1], classes, /type="([^"]*)"/.exec(m[2])?.[1], `${path}:${at + text.slice(0, m.index).split("\n").length - 1}`);
    }
    for (const m of text.matchAll(/class="([^"]*)"/g)) {
      // A name glued to a value is not a whole name.
      for (const name of m[1].split(/\s+/).filter((c) => /^[\w-]+$/.test(c))) {
        places(written, name, `${path}:${at}`);
      }
    }
  };
  for (const path of own(".html")) {
    markup(files[path].replace(/<!--[\s\S]*?-->/g, ""), 1, path);
    for (const m of files[path].matchAll(/[\w-]+/g)) {
      mentioned.add(m[0]);
    }
  }
  const normal = (text) => text.replace(/\s+/g, " ").trim();
  for (const path of own(".js")) {
    const { templates, strings, tree, line } = readJs(files[path]);
    for (const { text, line: at } of templates) {
      markup(text, at, path);
    }
    for (const { text } of strings) {
      for (const m of text.matchAll(/[a-zA-Z][\w-]*/g)) {
        mentioned.add(m[0]);
      }
      for (const m of text.matchAll(/\.([a-zA-Z][\w-]*)/g)) {
        hooks.add(m[1]);
      }
    }
    // An element made in code: its class and type are set on the variable it is kept in, in the same function.
    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        const name = node.expression.getText();
        if (/(^|\.)createElement$/.test(name) && /^"(button|input|select|textarea|table|dialog)"$/.test(node.arguments[0]?.getText() ?? "")) {
          const kept = ts.isVariableDeclaration(node.parent) ? node.parent.name.getText() : null;
          let scope = node;
          while (scope.parent && !ts.isFunctionLike(scope)) {
            scope = scope.parent;
          }
          const set = (property) => (kept ? new RegExp(`\\b${kept}\\.${property} = ["\`]([^"\`$]*)`).exec(scope.getText())?.[1] : undefined);
          element(node.arguments[0].text, (set("className") ?? "").split(/\s+/).filter(Boolean), set("type"), `${path}:${line(node.getStart())}`);
        } else if (/^(window\.)?(alert|confirm|prompt)$/.test(name)) {
          places(natives, name.replace("window.", ""), `${path}:${line(node.getStart())}`);
        } else if (/\.classList\.(add|toggle)$/.test(name) && ts.isStringLiteral(node.arguments[0])) {
          places(written, node.arguments[0].text, `${path}:${line(node.getStart())}`);
        }
      } else if (ts.isBinaryExpression(node) && /\.className$/.test(node.left.getText()) && ts.isStringLiteral(node.right)) {
        for (const name of node.right.text.split(/\s+/).filter(Boolean)) {
          places(written, name, `${path}:${line(node.getStart())}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
    for (const statement of tree.statements) {
      const found = ts.isFunctionDeclaration(statement) ? [[statement.name.text, statement]]
        : ts.isVariableStatement(statement) ? statement.declarationList.declarations.filter((d) => d.initializer && ts.isArrowFunction(d.initializer)).map((d) => [d.name.getText(), d.initializer]) : [];
      for (const [name, node] of found) {
        (functions[name] ??= []).push({ where: `${path}:${line(statement.getStart())}`, body: normal(node.getText().replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "")).replace(/^(export )?function \w+/, "") });
      }
    }
  }
  const looksOf = (tag, test = () => true) => {
    const map = {};
    for (const e of (elements[tag] ?? []).filter(test)) {
      places(map, e.look, e.where);
    }
    return map;
  };
  const isField = (e) => !["checkbox", "radio", "range", "file", "color"].includes(e.type);

  // ------------------------------------------------------------------ versions of one thing

  const versions = { menu: {}, close: {}, surface: {}, focus: {}, on: {} };
  const said = (rule) => rule.declarations.map((d) => `${d.property}: ${d.value}`).sort().join("; ");
  for (const path of Object.keys(SURFACES)) {
    for (const rule of readCss(files[path] ?? "")) {
      const at = `${path}:${rule.line}`;
      for (const one of splitTop(rule.selector, ",").map((x) => x.trim())) {
        const last = one.split(/[\s>+~]+/).at(-1);
        const menu = /^\.([\w-]+-menu)$/.exec(last)?.[1];
        if (menu && rule.declarations.some((d) => d.property === "box-shadow")) {
          places(versions.menu, menu, at);
        }
        const close = /^\.([\w-]+-(?:close|shut|remove))$/.exec(last)?.[1];
        if (close && rule.declarations.some((d) => LOOK.test(d.property))) {
          places(versions.close, close, at);
        }
      }
      const has = (property, value) => rule.declarations.some((d) => property.test(d.property) && value.test(d.value));
      if (has(/^background$/, /--_mv-surface|--sp-solid|--dw-panel/) && has(/^box-shadow$/, /./)) {
        places(versions.surface, rule.selector, at);
      }
      if (/:focus/.test(rule.selector)) {
        places(versions.focus, said(rule), at);
      }
      if (/\.on$|\.tb-on$|\.sp-tab-on$|\[aria-pressed="true"\]$/.test(splitTop(rule.selector, ",").at(-1).trim())) {
        places(versions.on, said(rule), at);
      }
    }
  }

  // ------------------------------------------------------------------ tokens said twice, loose ends, twins

  const roles = {};
  for (const name of Object.keys(variables)) {
    const m = /^--(?:_mv|sp|dw)-(.+)$/.exec(name);
    if (m) {
      places(roles, m[1], name);
    }
  }
  const tokenValues = new Set(Object.values(variables).flat().map((v) => canonical(/^var\(--[\w-]+, (.*)\)$/.exec(v.value)?.[1] ?? v.value)));
  const pick = (map, test) => Object.fromEntries(Object.entries(map).filter(([k, v]) => test(k, v)));
  const several = pick(functions, (_, at) => new Set(at.map((x) => x.where.split(":")[0])).size > 1);
  const kindsOf = {
    "looks.button": looksOf("button"),
    "looks.field": { ...looksOf("input", isField), ...looksOf("textarea") },
    "looks.select": looksOf("select"),
    "versions.menu": versions.menu,
    "versions.close": versions.close,
    "versions.floating": versions.surface,
    "versions.focus": versions.focus,
    "versions.on": versions.on,
    "versions.nativeDialog": natives,
    "colours.stylesheet": fixedColours,
    "colours.equalToAToken": pick(fixedColours, (k) => tokenValues.has(k)),
    "colours.script": Object.values(scripts).flatMap((s) => s.colours).reduce((map, c) => (places(map, c.value, c.where), map), {}),
    "colours.xaml": pages.reduce((map, [path, p]) => (p.fixedColours.forEach((w) => places(map, w, path)), map), {}),
    "tokens.saidTwice": pick(roles, (_, names) => names.length > 1),
    "tokens.unused": Object.fromEntries(Object.keys(variables).filter((v) => !uses[v]).map((v) => [v, variables[v].map((x) => x.where)])),
    ...Object.fromEntries(Object.entries(scales).map(([name, map]) => [`scale.${name.replace(/[ -](\w)/g, (_, c) => c.toUpperCase())}`, map])),
    "css.important": important.reduce((map, w) => (places(map, w, w), map), {}),
    "css.unusedClass": pick(inCss, (c) => !mentioned.has(c)),
    "css.classWithoutStyle": pick(written, (c) => !inCss[c] && !hooks.has(c)),
    "twins.function": Object.fromEntries(Object.entries(several).map(([k, at]) => [k, at.map((x) => x.where)])),
    "twins.body": Object.fromEntries(Object.entries(several).filter(([, at]) => new Set(at.map((x) => x.body)).size < at.length).map(([k, at]) => [k, at.map((x) => x.where)])),
    "files.long": Object.fromEntries(Object.entries(lines).filter(([, n]) => n > LONG_FILE).map(([p, n]) => [p, [String(n)]])),
  };
  const figures = Object.fromEntries(Object.entries(kindsOf).map(([k, map]) => [k, Object.keys(map).length]).sort());

  // ------------------------------------------------------------------ by area

  const areas = {};
  for (const [path, n] of Object.entries(lines)) {
    const area = (areas[areaOf(path)] ??= { files: 0, lines: 0, cssLines: 0 });
    area.files++;
    area.lines += n;
    area.cssLines += path.endsWith(".css") ? n : 0;
  }
  for (const [name, area] of Object.entries(areas)) {
    const parts = Object.entries(surfaces).filter(([part]) => part.startsWith(CSS_AREA[name]));
    const total = (key) => parts.reduce((n, [, s]) => n + s[key], 0);
    const mine = (tag, test = () => true) => (elements[tag] ?? []).filter((e) => e.area === name && test(e));
    const code = Object.entries(scripts).filter(([path]) => areaOf(path) === name).map(([, s]) => s);
    Object.assign(area, {
      coloursByVariable: total("variableColours"), coloursInCss: total("fixedColours"), coloursInScript: code.reduce((n, s) => n + s.colours.length, 0),
      inlineStyles: code.reduce((n, s) => n + s.inline.length, 0),
      button: mine("button").length, buttonLooks: new Set(mine("button").map((e) => e.look)).size,
      field: mine("input", isField).length + mine("textarea").length, checkbox: mine("input", (e) => !isField(e)).length, select: mine("select").length,
    });
  }

  return {
    figures, kinds: sortKinds(kindsOf), areas, surfaces, scales, fixedColours, variables, uses, scripts, xaml, codeBrushes, icons, glyphs, glyphNames, elements, natives, written, lines,
    skipped: Object.keys(all).filter((p) => !files[p]).length,
  };
}

/** Kinds by name, so the file only changes where the source did. */
const sortKinds = (kinds) => Object.fromEntries(Object.entries(kinds).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, map]) => [k, Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : 1)))]));

/** Tables are drawn from sets; a file holds lists. */
export const plain = (value) => JSON.parse(JSON.stringify(value, (_, v) => (v instanceof Set ? [...v] : v)));
