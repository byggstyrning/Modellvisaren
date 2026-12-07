/**
 * Writes the built-in malls (src/sheet/standard-malls.js) from a folder of
 * Solibri ITO templates (user, 2026-12-02: "spara filter och mallar i appen,
 * så att det finns förladdat"): each read as the page reads one (ito.js
 * readIto), and kept as the mall it becomes - its name, query, columns and
 * what of it could not be followed.
 *
 *   node tools/standard-malls.mjs "<folder of *.ito>"
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readIto } from "../src/sheet/ito.js";

const folder = process.argv[2];
if (!folder) {
  console.error("usage: node tools/standard-malls.mjs <folder of *.ito>");
  process.exit(1);
}
const sv = (text) => text;
const malls = [];
for (const name of readdirSync(folder).filter((file) => /\.ito$/i.test(file)).sort((a, b) => a.localeCompare(b, "sv"))) {
  const mall = await readIto(new Uint8Array(readFileSync(join(folder, name))), name, sv);
  malls.push({ name: mall.name, query: mall.query, columns: mall.columns, ...(mall.notes?.length > 0 ? { notes: mall.notes } : {}) });
  console.log(`${mall.name}: ${mall.query}`);
}
const out = new URL("../src/sheet/standard-malls.js", import.meta.url);
writeFileSync(out, `/**
 * The malls every installation has (sheet-page.js: Standardmallar under + Mall),
 * made by tools/standard-malls.mjs from Solibri ITO templates. Written by that
 * script: change the templates and run it again rather than this file.
 */
export const STANDARD_MALLS = ${JSON.stringify(malls, null, 2)};
`);
console.log(`${malls.length} malls written`);
