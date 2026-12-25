/**
 * INVENTORY.md from the count (count.mjs) and the measured controls (looks.json, by looks.mjs). Every line of it is
 * made here; what the numbers mean is written by hand in FINDINGS.md.
 */

import { canonical, contrast, over, parseColour } from "./colour.mjs";
import { sorted } from "./count.mjs";

/** What each figure counts, and what to do instead of raising it; a group's name covers its figures. */
const MEANS = {
  "looks.button": ["looks of a hand-made button", "use a class already on a button"],
  "looks.field": ["looks of a text field", "use a class already on a field"],
  "looks.select": ["looks of a select", "leave it to the container's rule"],
  "versions.menu": ["menus with their own styles", "use a menu that exists"],
  "versions.close": ["close buttons with their own styles", "use one that exists"],
  "versions.floating": ["boxes with a ground and a shadow of their own", "use one that exists"],
  "versions.focus": ["ways keyboard focus is shown", "leave out `:focus`, or use the ring"],
  "versions.on": ["ways a button shows it is on", "use one that exists"],
  "versions.nativeDialog": ["`alert`, `confirm`, `prompt`", "use the page's dialog"],
  "colours.stylesheet": ["colours written out in CSS", "read a variable"],
  "colours.equalToAToken": ["... that a variable already has", "read that variable"],
  "colours.script": ["colours written out in scripts", "read a variable, or use one that exists"],
  "colours.xaml": ["colours written out in XAML", "use a theme resource"],
  "tokens.saidTwice": ["roles with a variable in more than one set", "read the one that exists"],
  "tokens.unused": ["variables nothing reads", "remove it"],
  scale: ["different values written out", "use a value already in use"],
  "css.important": ["`!important`", "do without"],
  "css.unusedClass": ["styled classes nothing writes", "remove the rule"],
  "css.classWithoutStyle": ["written classes nothing knows", "remove the class"],
  "twins.function": ["function names in several files", "import the one that exists"],
  "twins.body": ["the same function written again", "import the one that exists"],
  "files.long": ["files over 500 lines", "put new code in a file of its own"],
};

export function report(inventory, looks) {
  const { figures, kinds, areas, surfaces, scales, fixedColours, variables, uses, scripts, xaml, icons, glyphs, glyphNames, elements, lines } = inventory;
  const own = Object.entries(surfaces);
  const pages = Object.entries(xaml);

  // ------------------------------------------------------------------ the measured controls

  const measured = Object.entries(looks.pages).flatMap(([page, items]) => Object.entries(items).map(([label, item]) => ({ page, label, ...item })));
  const state = (item, theme, name) => ({ ...item[theme].rest, ...(item[theme].states ?? item[theme])[name] });
  /** What a person sees of a control at rest: not its width, which the text gives. */
  const lookOf = (item, theme = "dark") => {
    const r = item[theme].rest;
    return [`${Math.round(r.height)} high`, `padding ${r.padding}`, r.font, `radius ${r.radius}`, r.border, r.background, r.colour, r.shadow, r.opacity].join("; ");
  };
  const byKind = {};
  for (const item of measured) {
    (byKind[item.kind] ??= []).push(item);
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

  blocks.surfaces = table(
    ["Part", "Rules", "Colours by variable", "Colours written out", "Font sizes", "Corners", "Shadows", "Spacings", "Heights", "z-index", "Hover / focus / disabled rules"],
    [...own.map(([name, s]) => [name, s.rules, s.variableColours, s.fixedColours, inOrder(s.sizes), inOrder(s.radii).replaceAll("var(--_mv-radius)", "8px (var)"), s.shadows.size, s.spacing.size, inOrder(s.heights), inOrder(s.z), `${s.hover} / ${s.focus} / ${s.disabled}`]),
      ["**All**", sum(own.map(([, s]) => s.rules)), sum(own.map(([, s]) => s.variableColours)), sum(own.map(([, s]) => s.fixedColours)),
        `${Object.keys(scales["font size"]).length} different`, `${Object.keys(scales.radius).length} different`, `${Object.keys(scales.shadow).length} different`, `${Object.keys(scales.spacing).length} different`,
        `${Object.keys(scales.height).length} different`, `${Object.keys(scales["z-index"]).length} different`, `${sum(own.map(([, s]) => s.hover))} / ${sum(own.map(([, s]) => s.focus))} / ${sum(own.map(([, s]) => s.disabled))}`]],
  );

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
    Object.entries(byKind).filter(([kind]) => kind !== "text").map(([kind, items]) => [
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
  const stateRows = Object.entries(byKind).filter(([, items]) => items.some((i) => i.dark.hover)).map(([kind, items]) => {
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

  const measuredFigures = {
    "measured.looks.button": new Set(["button", "icon button", "close button", "toggle"].flatMap((k) => byKind[k]).map((i) => lookOf(i))).size,
    "measured.looks.field": new Set([...byKind.field, ...byKind.select].map((i) => lookOf(i))).size,
    "measured.weakContrast": weak.length,
    "measured.under24px": small.length,
    "measured.differsBetweenTabs": inTabs.length,
  };

  // ------------------------------------------------------------------ the new tables

  const all = Object.values(areas);
  const total = (key) => sum(all.map((a) => a[key]));
  const AREA = [["files", "files"], ["lines", "lines"], ["cssLines", "CSS lines"], ["coloursByVariable", "colours by variable"], ["coloursInCss", "written in CSS"], ["coloursInScript", "written in script"],
    ["inlineStyles", "styles set from script"], ["button", "`<button>`"], ["buttonLooks", "button looks"], ["field", "text fields"], ["checkbox", "checkbox, slider, file"], ["select", "`<select>`"]];
  const areaTable = table(["Area", ...AREA.map(([, head]) => head)], [...Object.entries(areas).map(([name, a]) => [name, ...AREA.map(([key]) => a[key])]), ["**all**", ...AREA.map(([key]) => (key === "buttonLooks" ? figures["looks.button"] : total(key)))]]);
  const short3 = (at) => at.slice(0, 3).map((w) => w.replace(/^viewer\/(src\/)?/, "")).join(", ") + (at.length > 3 ? ` and ${at.length - 3} more` : "");
  const kindList = (figure) => Object.entries(kinds[figure]).map(([k, at]) => `- \`${k}\` ${at.length > 1 ? `${at.length} ` : ""}(${short3(at)})`).join("\n") || "- none";
  const names = (figure) => Object.entries(kinds[figure]).map(([k, at]) => `\`${k}\`${at.length > 1 ? ` ${at.length}` : ""}`).join(", ") || "none";
  const elementRows = Object.entries({ button: "looks.button", "text field": "looks.field", select: "looks.select" }).map(([name, figure]) => {
    const map = kinds[figure];
    return [name, sum(Object.values(map).map((x) => x.length)), Object.keys(map).length, top(map, 40)];
  });
  const xamlTags = {};
  for (const [path, page] of Object.entries(xaml)) {
    for (const [tag, n] of Object.entries(page.tags)) {
      (xamlTags[tag] ??= []).push(`${path.replace(/^app\/(Views\/)?/, "").replace(".xaml", "")} ${n}`);
    }
  }
  const writtenCss = sum(Object.values(fixedColours).map((x) => x.length));
  const inScript = sum(Object.values(kinds["colours.script"]).map((x) => x.length));

  return `# Frontend inventory

Generated by \`node tools/design-system/inventory.mjs\`. Do not edit by hand; run it again. The same figures, with every
place, are in \`inventory.json\`. What the numbers mean, and the ten worst, is in [FINDINGS.md](FINDINGS.md). How
things are counted, and what the count cannot see, is at the end.

## Totals

${table(["What", "Count"], [
    ["Source files / lines", `${total("files")} / ${total("lines")}`],
    ["Colours read through a variable, in the stylesheets", total("coloursByVariable")],
    ["Colours written out in the stylesheets", `${writtenCss} times, ${figures["colours.stylesheet"]} different`],
    ["... of the different ones, equal to a variable's value", figures["colours.equalToAToken"]],
    ["Colours written out in scripts (3D, sheet, groups)", `${inScript} times, ${figures["colours.script"]} different`],
    ["Colours written out in XAML", figures["colours.xaml"]],
    ["Variables defined", `${defined.length} names, ${sum(Object.values(variables).map((x) => x.length))} values, in 3 sets`],
    ["Hand-made `<button>`", `${total("button")}, ${figures["looks.button"]} looks in the source, ${measuredFigures["measured.looks.button"]} on screen among ${["button", "icon button", "close button", "toggle"].flatMap((k) => byKind[k]).length} measured`],
    ["Shared parts (a button, a menu, a dialog used by more than one page)", "0 on the web pages; the shell uses WinUI's"],
  ])}

## By area

${areaTable}

"Ritning" is \`src/sheet/\` and \`sheet.css\`; "DWG" is \`drawing*\`; the rest of \`viewer/\` is "3D viewer". The shell's colours all come from Windows.

## Figures a budget could hold

Kinds of things, never instances: a change can always keep to them by reusing something that exists.

${table(["Figure", "Now", "What it counts", "How a change keeps to it"], Object.entries(figures).map(([k, v]) => [`\`${k}\``, v, ...(MEANS[k] ?? MEANS[k.split(".")[0]])]))}

Measured in a browser, so they are for before and after, not for a check in every build:

${table(["Figure", "Now"], Object.entries(measuredFigures).map(([k, v]) => [`\`${k}\``, v]))}

## The stylesheets, part by part

${blocks.surfaces}

## Colours

### Written out in the stylesheets

${blocks.fixed}

### In scripts

${blocks.scripts}

## Variables

${blocks.variables}

A number after a name is how many times it is read.

### One role, three names

${blocks.roles}

Dark / light.

## Scales

${blocks.scales}

## Hand-made elements

A look is the set of classes on the element that decide its colour, border, font, height or padding.
"(its container's)" has none: a rule such as \`.sp-root button\` or \`.mv-tool button\` gives it one.

${table(["Element", "Uses", "Looks", "Which"], elementRows)}

- **Input types:** ${Object.entries((elements.input ?? []).reduce((n, e) => ({ ...n, [e.type]: (n[e.type] ?? 0) + 1 }), {})).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `\`${k}\` ${v}`).join(", ")}.

## Versions of one thing

**Menus**

${kindList("versions.menu")}

**Close buttons with a style of their own**

${kindList("versions.close")}

**Floating boxes** (a panel's ground and a shadow)

${kindList("versions.floating")}

**Keyboard focus**

${kindList("versions.focus")}

**"On"**

${kindList("versions.on")}

**The browser's own message boxes**

${kindList("versions.nativeDialog")}

## The shell (XAML)

${blocks.xaml}

${table(["WinUI part", "Where"], Object.entries(xamlTags).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, at]) => [`\`${k}\``, at.join(", ")]))}

## Measured in the browser

118 controls in Edge with the real stylesheets, dark and light, in every state (\`looks.mjs\`, \`looks.json\`).

### Looks

${blocks.kinds}

### The 3D viewer in two tabs

${blocks.tabs}

### States

${blocks.states}

### Contrast below what is needed

${blocks.contrast}

Text needs 4.5, an icon 3. Bold is below.

${blocks.behind}

${blocks.edges}

### Smaller than 24 px

${blocks.targets}

### Every control, dark

${blocks.looks}

## Icons

${blocks.icons}

## Loose ends

- **Classes the stylesheets style and no script or page writes** (${figures["css.unusedClass"]}): ${names("css.unusedClass")}.
- **Classes written that no stylesheet and no script knows** (${figures["css.classWithoutStyle"]}): ${names("css.classWithoutStyle")}.

## Twins

- **Functions of one name in several files** (${figures["twins.function"]}): ${names("twins.function")}.
- **The same body written again** (${figures["twins.body"]}): ${Object.entries(kinds["twins.body"]).map(([k, at]) => `\`${k}\` (${short3(at)})`).join("; ") || "none"}.

## Files

Longer than 500 lines: ${Object.keys(kinds["files.long"]).sort((a, b) => lines[b] - lines[a] || (a < b ? -1 : 1)).map((p) => `\`${p}\` ${lines[p]}`).join(", ")}.

## How it counts

- Reads \`viewer/*.css\`, \`viewer/*.html\`, \`viewer/src/\`, \`app/**/*.xaml\` and the code behind the pages. Left out: \`viewer/lib\`, \`dist\`,
  \`test\`, \`tools\`, \`harness.mjs\` and \`build.mjs\`, the app's services, and all build output.
- TypeScript's parser (already in \`viewer/node_modules\`) reads the scripts; the stylesheets and XAML have a small reader of
  their own (\`read.mjs\`). Comments are not counted.
- A variable's own definition is not a "colour written out". A colour given as three numbers (the grid lines, \`grids.js\`) is not seen.
- A class glued to \`\${}\` is not counted, nor a class set by a condition inside one.
- An unused class is one whose name stands in no string at all, so a name put together from pieces would be listed wrongly.
- Contrast is WCAG's, over the app's ground without the tint Mica takes from the wallpaper.
- The Ritning and DWG markup that is measured is copied by hand (\`fixtures.mjs\`): a new control there must be added to it.
- The shell is read, not measured.
`;
}
