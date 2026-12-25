/** The count on a small made-up app, so a change in how it reads shows. node --test tools/design-system/inventory.test.mjs */

import assert from "node:assert/strict";
import { test } from "node:test";
import { takeInventory } from "./count.mjs";

const app = {
  "viewer/viewer.css": `
/* a comment with color: #123456; and a { brace */
.mv-root { --_mv-text: var(--mv-text, #fff); --_mv-accent: var(--mv-accent, #e8735a); color: var(--_mv-text); }
.mv-rail-button { border-radius: 6px; background: #FFFFFF; font-size: 13px; }
.mv-rail-button.on { background: var(--_mv-accent); }
.mv-rail-button:focus-visible { outline: 2px solid var(--_mv-accent); }
.mv-menu { box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3); z-index: 30; background: var(--_mv-surface); }
@media (max-width: 600px) { .mv-gone { padding: 4px 8px !important; } }`,
  "viewer/sheet.css": `.sp-root { --sp-text: #fff; --sp-unread: 1px; color: var(--sp-text); }
.sp-root button { border-radius: 4px; }
.tb-menu { box-shadow: 0 2px 8px black; }`,
  "viewer/src/markup.js": `
// "<button>" in a comment is not one, nor is #abcdef
const id = 1;
export const MARKUP = \`<button class="mv-rail-button on" data-x="\${id}">a</button>
  <button type="button">b</button><input type="checkbox"><input class="x-hook"><div class="lost"></div>\`;
const same = (a) => a + 1;
document.querySelector(".x-hook").style.width = "1px";`,
  "viewer/src/sheet/table.js": `
const same = (a) => a   + 1; // the same body
function row() { const b = document.createElement("button"); b.className = "mv-rail-button"; if (confirm("?")) b.style.color = "#FFF"; return b; }
const quote = /"/; const odd = "#abcdef";`,
  "viewer/test/x.test.mjs": "const no = '#010203';",
  "app/Views/APage.xaml": `<Page><!-- <Button Background="Red"/> --><Button Background="#FF0000" FontSize="14"/><Border Background="{ThemeResource LayerFillColorDefaultBrush}" CornerRadius="8"/></Page>`,
};
const { figures, kinds, areas, xaml, skipped } = takeInventory(app);

test("colours: written out against through a variable, comments and definitions left out", () => {
  assert.deepEqual(kinds["colours.stylesheet"], { "#000000": ["viewer/sheet.css:3"], "#000000/30%": ["viewer/viewer.css:7"], "#ffffff": ["viewer/viewer.css:4"] });
  assert.deepEqual(kinds["colours.script"], { "#abcdef": ["viewer/src/sheet/table.js:4"], "#ffffff": ["viewer/src/sheet/table.js:3"] });
  assert.deepEqual(Object.keys(kinds["colours.equalToAToken"]), ["#ffffff"]);
  assert.deepEqual(kinds["colours.xaml"], { "app/Views/APage.xaml:1": ["app/Views/APage.xaml"] });
});

test("elements: from markup and from code, a state is no look", () => {
  assert.deepEqual(kinds["looks.button"], { "(its container's)": ["viewer/src/markup.js:5"], "mv-rail-button": ["viewer/src/markup.js:4", "viewer/src/sheet/table.js:3"] });
  assert.equal(areas["3D viewer"].checkbox, 1);
  assert.equal(areas["3D viewer"].field, 1);
  assert.equal(areas.Ritning.inlineStyles, 1);
  assert.equal(xaml["app/Views/APage.xaml"].tags.Button, 1);
});

test("variables, scales and versions", () => {
  assert.deepEqual(kinds["tokens.saidTwice"], { text: ["--_mv-text", "--sp-text"] });
  assert.deepEqual(Object.keys(kinds["tokens.unused"]), ["--sp-unread"]);
  assert.deepEqual(Object.keys(kinds["scale.radius"]), ["4px", "6px"]);
  assert.deepEqual(Object.keys(kinds["scale.spacing"]), ["4px", "8px"]);
  assert.deepEqual(Object.keys(kinds["versions.menu"]), ["mv-menu", "tb-menu"]);
  assert.equal(figures["versions.focus"], 1);
  assert.equal(figures["versions.on"], 1);
  assert.equal(figures["css.important"], 1);
  assert.deepEqual(kinds["versions.nativeDialog"], { confirm: ["viewer/src/sheet/table.js:3"] });
});

test("loose ends and twins", () => {
  assert.deepEqual(Object.keys(kinds["css.unusedClass"]), ["mv-gone", "mv-menu", "mv-root", "sp-root", "tb-menu"]);
  assert.deepEqual(Object.keys(kinds["css.classWithoutStyle"]), ["lost"]);
  assert.deepEqual(Object.keys(kinds["twins.body"]), ["same"]);
  assert.equal(skipped, 1);
});

test("the same source in another order gives the same count", () => {
  const turned = Object.fromEntries(Object.entries(app).reverse());
  assert.equal(JSON.stringify(takeInventory(turned)), JSON.stringify(takeInventory(app)));
});
