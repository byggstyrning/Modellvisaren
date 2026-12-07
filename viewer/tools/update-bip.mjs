/**
 * Fetches BIP's list of type designations (Typbeteckningar, bipkoder.se) and
 * writes the part the table uses to src/sheet/bip-data.json: every type that
 * names a BSABe code, with its discipline, Huvudkategori and Underkategori.
 *
 * The app never fetches it itself: it is offline (docs/BESLUT.md 5), so the
 * list travels in the bundle as of the last run of this script, and the file
 * says which version of BIP that was. Run it when bipkoder.se publishes a new
 * version, look at the diff, and commit it.
 *
 * Run: node tools/update-bip.mjs (from viewer/)
 */

import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Where bipkoder.se itself reads the list from (its "Visa API"). */
const SOURCE = "https://storage.googleapis.com/storage.infopack.io/bim-alliance/bipkoder-data/latest";
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "sheet", "bip-data.json");

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`update-bip: ${url} answered ${response.status}`);
  }
  return response.json();
}

const [types, meta] = await Promise.all([
  json(`${SOURCE}/typbeteckningar.json`),
  json(`${SOURCE}/typbeteckningar.json.meta.json`),
]);

// The list is discipline -> Huvudkategori -> TypeID -> { underkategori, BSABe, ... }.
const rows = [];
for (const [discipline, categories] of Object.entries(types)) {
  for (const [category, byId] of Object.entries(categories)) {
    for (const [typeId, type] of Object.entries(byId)) {
      const bsabe = String(type.BSABe ?? "").trim();
      if (bsabe) {
        rows.push([discipline, category, String(type.underkategori ?? "").trim(), typeId, bsabe]);
      }
    }
  }
}
if (rows.length < 100) {
  // A list that shrank to almost nothing is a changed format, not a smaller BIP.
  throw new Error(`update-bip: only ${rows.length} types with a BSABe code; has the format of ${SOURCE} changed?`);
}

const data = {
  source: "bipkoder.se, Typbeteckningar",
  version: meta?.meta?.version ?? "",
  packagedAt: meta?.meta?.packagedAt ?? "",
  columns: ["discipline", "category", "subcategory", "typeId", "bsabe"],
  types: rows,
};
await writeFile(out, `${JSON.stringify(data, null, 0).replace(/\],\[/g, "],\n[")}\n`);
console.log(`update-bip: ${rows.length} types, BIP ${data.version} (${data.packagedAt}) -> ${out}`);
