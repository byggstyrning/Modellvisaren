/**
 * Uppslag (user, 2026-11-16): tables a value of the model is looked up in, so
 * that what the value MEANS stands beside it - BSABe 27.C as BSAB's
 * "Stomytterväggar", or as BIP's categories.
 *
 * A lookup is `{ id, name, enabled, modelKey, keyColumn, columns, base }` and,
 * for one the person opened, `{ headers, rows, source }`:
 *
 *   modelKey     the table's column whose value is the key (a column key,
 *                rows.js columnKey: "BIP\u0001BSABe"); null: the BSABe column,
 *                found as bip.js bipSource finds it
 *   keyColumn    which of the lookup's columns holds the keys (an index of `headers`)
 *   columns      which of its columns become the table's (indexes of `headers`)
 *   base         a key not found as it stands is tried without what follows
 *                its "/" (27.C/99 as 27.C): a BSAB code's material
 *
 * bipkoder.se is one of them, built in (`builtin: "bip"`): its list travels in
 * the bundle and is looked up as bip.js says (the TypeID picks among a code's
 * types), and its columns are bip.js BIP_COLUMNS, by name.
 *
 * Every other lookup is a sheet of a workbook the person has (BSAB's
 * Byggdelar is Svensk Byggtjänst's and licensed: it is never in the bundle,
 * whose packages are public): its first row the headers, a row a key. The
 * page keeps it (sheet-page.js), and the table's columns are made from it
 * (rows.js addLookupColumns).
 *
 * Pure: no DOM.
 */

import { BIP_COLUMNS, BIP_GROUP } from "./bip.js";

/** The built-in lookup, bipkoder.se, as it is before the person changes it: on, on BSABe, every column. */
export const BIP_LOOKUP = Object.freeze({
  id: "bip", builtin: "bip", name: BIP_GROUP, enabled: true, modelKey: null,
  columns: BIP_COLUMNS.map((c) => c.name),
});

/** The lookups a page starts with: bipkoder.se alone. */
export const defaultLookups = () => [{ ...BIP_LOOKUP, columns: [...BIP_LOOKUP.columns] }];

/** A key as it is compared: no white space, upper case (27.e/34 is 27.E/34). */
export const lookupKey = (value) => String(value ?? "").replace(/\s+/g, "").toUpperCase();

const text = (value) => (value === null || value === undefined ? "" : String(value).trim());

/** The last row with a value in a sheet read (xlsx.js readXlsx). */
function lastRow(sheet) {
  let last = 0;
  for (const key of sheet.cells.keys()) {
    last = Math.max(last, Number(key.split(":")[0]));
  }
  return last;
}

/** The headers of a sheet: its first row's texts, up to the last one. */
function headersOf(sheet) {
  const out = [];
  for (let c = 1; c <= 200; c++) {
    out.push(text(sheet.cell(1, c)));
  }
  while (out.length > 0 && out[out.length - 1] === "") {
    out.pop();
  }
  return out;
}

/** The sheets of a workbook read that can be lookups: two headers or more. `[{ name, headers, rows }]`. */
export function lookupSheets(book) {
  return book.sheets
    .map((sheet) => ({ sheet, headers: headersOf(sheet) }))
    .filter(({ headers }) => headers.filter(Boolean).length >= 2)
    .map(({ sheet, headers }) => ({ name: sheet.name, headers, rows: Math.max(0, lastRow(sheet) - 1) }));
}

/**
 * A lookup made from the sheet `sheetName` of a workbook read, named `name`:
 * its headers and its rows as texts, and a guess at which column holds the
 * keys (the one called Kod, Code or Key, else the first) and which are worth
 * showing (Benämning, Namn, Name, Huvudgrupp …, else the one after the key).
 */
export function lookupFromSheet(book, sheetName, name) {
  const sheet = book.sheets.find((one) => one.name === sheetName) ?? book.sheets[0];
  const headers = headersOf(sheet);
  if (headers.filter(Boolean).length < 2) {
    throw new Error("The sheet has no two headers in its first row: a lookup needs a column of keys and one of values");
  }
  const rows = [];
  const last = lastRow(sheet);
  for (let r = 2; r <= last; r++) {
    const row = headers.map((_, c) => text(sheet.cell(r, c + 1)));
    if (row.some(Boolean)) {
      rows.push(row);
    }
  }
  const lower = headers.map((h) => h.toLowerCase());
  const keyAt = lower.findIndex((h) => /^(kod|code|key|nyckel|id)$/.test(h));
  const keyColumn = keyAt >= 0 ? keyAt : 0;
  const wanted = lower
    .map((h, i) => (i !== keyColumn && /^(benämning|namn|name|beskrivning|description|huvudgrupp|kategori|category)$/.test(h) ? i : -1))
    .filter((i) => i >= 0);
  const id = `file:${Math.random().toString(36).slice(2, 10)}`;
  return {
    id, name, enabled: true, modelKey: null, keyColumn,
    columns: wanted.length > 0 ? wanted : [keyColumn === 0 ? 1 : 0],
    // A code's material after "/" is tried away where the keys look like BSAB's (27.C, 27.C/21).
    base: rows.some((row) => /^\d+(\.[A-Z0-9]+)?\/\d+$/i.test(row[keyColumn] ?? "")),
    headers, rows, source: sheet.name,
  };
}

/** A lookup's rows by key (lookupKey), made once for each lookup and kept while it is the same object. */
const indexes = new WeakMap();
function indexOf(lookup) {
  let index = indexes.get(lookup);
  if (!index || index.keyColumn !== lookup.keyColumn) {
    const map = new Map();
    for (const row of lookup.rows ?? []) {
      const key = lookupKey(row[lookup.keyColumn]);
      if (key && !map.has(key)) {
        map.set(key, row);
      }
    }
    index = { keyColumn: lookup.keyColumn, map };
    indexes.set(lookup, index);
  }
  return index.map;
}

/**
 * The row of `lookup` whose key is `value`: as it stands, else (where the
 * lookup says `base`) without what follows its "/". Null where it has none;
 * none is guessed from a shorter key.
 */
export function lookupRow(lookup, value) {
  const key = lookupKey(value);
  if (!key) {
    return null;
  }
  const map = indexOf(lookup);
  if (map.has(key)) {
    return map.get(key);
  }
  const slash = key.indexOf("/");
  return lookup.base && slash > 0 ? map.get(key.slice(0, slash)) ?? null : null;
}

/** Whether a stored lookup is whole enough to use: a file's with its rows, or the built-in one. */
export function isLookup(value) {
  if (!value || typeof value !== "object" || typeof value.id !== "string") {
    return false;
  }
  if (value.builtin === "bip") {
    return true;
  }
  return Array.isArray(value.headers) && Array.isArray(value.rows) && Number.isInteger(value.keyColumn) && Array.isArray(value.columns);
}
