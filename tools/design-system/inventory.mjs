/**
 * Writes docs/design-system/inventory.json and INVENTORY.md from the source, and from looks.json (what looks.mjs
 * measured in a browser). Same source, same output.
 *
 *   node tools/design-system/inventory.mjs           count and write (about 2 s)
 *   node tools/design-system/inventory.mjs --check   write nothing; fails when the two files are out of date
 *   node tools/design-system/looks.mjs               measure the controls again first (Edge, about 8 s)
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isCounted, plain, takeInventory } from "./count.mjs";
import { report } from "./report.mjs";

const file = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const read = (path) => readFileSync(file(path), "utf8").replace(/\r\n/g, "\n");
const list = (folder) => readdirSync(file(folder), { withFileTypes: true }).flatMap((entry) => {
  const path = `${folder}/${entry.name}`;
  return !entry.isDirectory() ? [path] : /^(node_modules|dist|bin|obj|Assets)$/.test(entry.name) ? [] : list(path);
});

const files = Object.fromEntries([...list("viewer"), ...list("app")].filter(isCounted).map((path) => [path, read(path)]));
const inventory = takeInventory(files);
const looks = JSON.parse(read("docs/design-system/looks.json"));
const out = {
  "docs/design-system/inventory.json": `${JSON.stringify(plain(inventory), null, 1)}\n`,
  "docs/design-system/INVENTORY.md": report(inventory, looks),
};
if (process.argv.includes("--check")) {
  const old = Object.keys(out).filter((path) => !existsSync(file(path)) || read(path) !== out[path]);
  console.log(old.length === 0 ? "The inventory matches the code." : `Out of date: ${old.join(", ")}. Run node tools/design-system/inventory.mjs`);
  process.exitCode = old.length === 0 ? 0 : 1;
} else {
  for (const [path, text] of Object.entries(out)) {
    writeFileSync(file(path), text);
  }
  console.log(Object.entries(inventory.figures).map(([k, v]) => `${k} ${v}`).join("\n"));
}
