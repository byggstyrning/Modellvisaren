/**
 * Measures how the web pages' controls look: every one in fixtures.mjs, dark and light, at rest, hovered,
 * pressed, focused by the keyboard, on and disabled, as the browser computes it from the repository's own
 * stylesheets. Writes docs/design-system/looks.json, which inventory.mjs turns into tables.
 *
 *   node tools/design-system/looks.mjs            (from the repository's root; needs viewer/node_modules)
 *
 * Playwright is the viewer's own (viewer/package.json). It drives Edge, as the canary does. No server, no model.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { contrast, over, parseColour } from "./colour.mjs";
import { DRAWING, DRAWING_ITEMS, SHEET, SHEET_ITEMS, VIEWER_ITEMS, VIEWER_MORE } from "./fixtures.mjs";

const root = new URL("../../", import.meta.url);
const file = (path) => fileURLToPath(new URL(path, root));
const { chromium } = createRequire(file("viewer/package.json"))("playwright-core");
const { MARKUP } = await import(pathToFileURL(file("viewer/src/markup.js")).href);
const css = (name) => readFileSync(file(`viewer/${name}`), "utf8");

/** What the app has behind a transparent page: Mica's base colour under the page's LayerFillColorDefault card. */
export const BEHIND = { dark: [40, 40, 40, 1], light: [249, 249, 249, 1] };

const viewer = (theme) => `<div class="mv-root" data-theme="${theme}">${MARKUP}</div>`;
const PAGES = [
  { name: "3D viewer (Modell)", styles: ["viewer.css"], items: VIEWER_ITEMS, body: viewer },
  { name: "3D viewer (Ritning)", styles: ["viewer.css", "sheet.css"], items: VIEWER_ITEMS, body: (theme) => `<div class="sp-root" data-theme="${theme}">${viewer(theme)}</div>` },
  { name: "Ritning", styles: ["viewer.css", "sheet.css"], items: SHEET_ITEMS, body: (theme) => `<div class="sp-root" data-theme="${theme}">${SHEET}</div>` },
  { name: "DWG", styles: ["drawing.css"], items: DRAWING_ITEMS, body: () => `<div class="dw-root">${DRAWING}</div>` },
];

/** In the page: what decides an element's look, and the colours behind it. */
const LOOK = (element) => {
  const s = getComputedStyle(element);
  const box = element.getBoundingClientRect();
  const behind = [];
  let opacity = 1;
  for (let e = element; e; e = e.parentElement) {
    const own = getComputedStyle(e);
    behind.push(own.backgroundColor);
    opacity *= Number(own.opacity);
  }
  return {
    width: Math.round(box.width * 10) / 10,
    height: Math.round(box.height * 10) / 10,
    padding: s.padding,
    font: `${s.fontSize} ${s.fontWeight}`,
    family: s.fontFamily.split(",")[0].replace(/"/g, ""),
    radius: s.borderRadius,
    border: ["Top", "Right", "Bottom", "Left"].map((side) => `${s[`border${side}Width`]} ${s[`border${side}Style`]} ${s[`border${side}Color`]}`),
    background: s.backgroundColor,
    colour: s.color,
    shadow: s.boxShadow,
    outline: s.outlineStyle === "none" ? "none" : `${s.outlineWidth} ${s.outlineStyle} ${s.outlineColor}`,
    decoration: s.textDecorationLine,
    opacity: Math.round(opacity * 100) / 100,
    behind,
  };
};

/** Kinds with no text or icon of their own, or none whose colour the page sets: no contrast to give. */
const NO_INK = new Set(["slider", "checkbox", "panel", "menu", "dialog"]);
/** Kinds a person can press, type in or focus: these are looked at in every state. */
const STILL = new Set(["panel", "menu", "dialog", "text", "badge", "empty", "error", "loading"]);

async function measure(browser, { styles, items, body, name }, theme) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.setContent(`<!doctype html><html lang="sv" data-theme="${theme}"><head><style>html, body { margin: 0; height: 100%; overflow: hidden; }
    ${styles.map(css).join("\n")}
    *, *::before, *::after { transition: none !important; animation: none !important; }</style></head><body>${body(theme)}</body></html>`);
  await page.evaluate((more) => {
    for (const e of document.querySelectorAll("[hidden]")) {
      e.hidden = false;
    }
    document.querySelector(".mv-tool")?.classList.add("active", "boxing", "face-cut");
    for (const [part, html] of Object.entries(more)) {
      const e = document.querySelector(`[data-mv="${part}"]`);
      if (e) {
        e.innerHTML = html;
      }
    }
    for (const e of document.querySelectorAll(".mv-tool button span:empty")) {
      e.textContent = "Plan";
    }
  }, VIEWER_MORE);
  const scheme = await page.evaluate(() => getComputedStyle(document.querySelector(".mv-root, .sp-root, .dw-root")).colorScheme);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root: tree } = await cdp.send("DOM.getDocument", { depth: 0 });
  const found = {};
  for (const [kind, label, selector, on] of items) {
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: tree.nodeId, selector });
    if (!nodeId) {
      throw new Error(`${name}: nothing matches ${selector} (${label}). Has the class been renamed? See fixtures.mjs.`);
    }
    const target = await page.$(selector);
    const look = () => target.evaluate(LOOK);
    const forced = async (...states) => {
      await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: states });
      return look();
    };
    const states = { rest: await look() };
    if (!STILL.has(kind)) {
      states.hover = await forced("hover");
      states.pressed = await forced("hover", "active");
      states.focus = await forced("focus", "focus-visible");
      await forced();
      if (on) {
        const attribute = /^\[([\w-]+)=(\w+)\]$/.exec(on);
        const turn = (value) => target.evaluate((e, [cls, attr, v]) => (attr ? e.setAttribute(attr[1], v ? attr[2] : "false") : e.classList.toggle(cls.slice(1), v)), [on, attribute, value]);
        await turn(true);
        states.on = await look();
        states.onHover = await forced("hover");
        await forced();
        await turn(false);
      }
      if (await target.evaluate((e) => "disabled" in e)) {
        await target.evaluate((e) => { e.disabled = true; });
        states.disabled = await look();
        await target.evaluate((e) => { e.disabled = false; });
      }
    }
    for (const state of Object.values(states)) {
      // The colour the text stands on: every background behind it, from the window forward. An element that is
      // see-through as a whole is faded over the rest.
      const under = [...state.behind].reverse().reduce((ground, c) => over(parseColour(c) ?? [0, 0, 0, 0], ground), BEHIND[theme]);
      const ink = parseColour(state.colour);
      if (!NO_INK.has(kind)) {
        state.contrast = Math.round(contrast(over([ink[0], ink[1], ink[2], ink[3] * state.opacity], under), under) * 100) / 100;
      }
      delete state.behind;
      const sides = new Set(state.border);
      state.border = sides.size === 1 ? state.border[0] : state.border.join(" | ");
    }
    // Every state but the first says only what it changes.
    for (const [state, value] of Object.entries(states)) {
      if (state !== "rest") {
        states[state] = Object.fromEntries(Object.entries(value).filter(([key, v]) => v !== states.rest[key]));
      }
    }
    found[label] = { kind, selector, states };
  }
  await page.close();
  return { scheme, found };
}

const browser = await chromium.launch({ channel: "msedge", headless: true });
const out = { behind: BEHIND, colourScheme: {}, pages: {} };
try {
  const jobs = PAGES.flatMap((page) => ["dark", "light"].map((theme) => ({ page, theme })));
  const results = await Promise.all(jobs.map(({ page, theme }) => measure(browser, page, theme)));
  jobs.forEach(({ page, theme }, i) => {
    out.colourScheme[`${page.name}, ${theme}`] = results[i].scheme;
    const items = (out.pages[page.name] ??= {});
    for (const [label, { kind, selector, states }] of Object.entries(results[i].found)) {
      (items[label] ??= { kind, selector })[theme] = states;
    }
  });
} finally {
  await browser.close();
}
// One control a line, so a change shows as the lines of the controls it changed.
const pages = Object.entries(out.pages).map(([name, items]) =>
  `  ${JSON.stringify(name)}: {\n${Object.entries(items).map(([label, item]) => `   ${JSON.stringify(label)}: ${JSON.stringify(item)}`).join(",\n")}\n  }`);
writeFileSync(file("docs/design-system/looks.json"),
  `{\n "behind": ${JSON.stringify(out.behind)},\n "colourScheme": ${JSON.stringify(out.colourScheme)},\n "pages": {\n${pages.join(",\n")}\n }\n}\n`);
const count = Object.values(out.pages).reduce((sum, page) => sum + Object.keys(page).length, 0);
console.log(`docs/design-system/looks.json: ${count} controls on ${PAGES.length} pages, dark and light`);
