/**
 * The table written out, and its mall (docs/BESLUT.md 25).
 *
 *   xlsx   the table as the person has set it up, as an Excel workbook: the
 *          table, and a second sheet that is its mall
 *   csv    the table alone, as IfcCSV writes a CSV
 *   mall   the mall alone: a workbook of one sheet, "Template <name>.xlsx"
 *
 * THE MALL IS A TEMPLATE THE USER'S OWN PIPELINE ALREADY READS, and its layout
 * is that template's, cell for cell (user, 2026-11-11, with the file
 * "Template 4401 Gipsväggar.xlsx" and the script that reads it):
 *
 *        A                  B              C           ...
 *   1    IFC Query:         <the query>
 *   2
 *   3    IFC Excel Table:
 *   4    GROUP              SUM            COUNT       the type of every column
 *   5    BIP.TypeID         BIP.Area       st          its IfcCSV attribute, which is its heading too
 *   6                       <a format>                 IfcCSV's format for it, where there is one
 *
 * Their script takes the query from B1 and rows 4, 5 and 6 as the types, names
 * and formats, column by column across the WHOLE width of the sheet - so
 * nothing may stand to the right of the last column in any row, or it reads a
 * column without a name. It finds a template by "Template " in the file's
 * name, and names the table it makes by the rest.
 * tools/table_from_mall.py reads the same cells.
 *
 * Pure but for the clock handed in: `buildExport` is given everything and
 * gives back a file's name and bytes.
 */

import { TYPES, designOf, queryOf, tableOf, toCsv } from "./ifccsv.js";
import { columnName, toXlsx } from "./xlsx.js";

/** The mall's rows, as the template has them and as its readers look for them. */
export const ROWS = { query: 1, types: 4, names: 5, formats: 6 };

/** The file name every mall begins with: the pipeline's script finds its templates by it. */
export const PREFIX = "Template ";

/** A name Windows takes for a file: none of its reserved characters, no dot or space at the end, not too long. */
export function fileName(text) {
  return String(text).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 120) || "tabell";
}

/**
 * Everything the three exports share, worked out once from what the page
 * hands in:
 *
 *   t             `(sv, en) => text`, and `lang` "sv" or "en"
 *   className     the IFC class of the table (IfcDoor) - or, for a table of several classes, what it is
 *                 called (Alla klasser): it names the files and the table's sheet
 *   classes       the classes of a table of several, as the schema writes them; else nothing
 *   subclassed    the schema has classes under the one class (engine/schema.js)
 *   columns, rows, groupColumns   the table as arranged (table.js `arrangement`)
 *   models        the names of the open IFC files (for a table with no rows to say it)
 *   app           the app's name and version, for the files' "made with"
 *   now           a Date
 */
function gather(x) {
  const { t, className, rows } = x;
  const design = designOf({ columns: x.columns, groupColumns: x.groupColumns ?? [], rows, count: t("st", "count") });
  const table = tableOf(design, rows);
  // What IfcCSV gives of the design: the mall is these columns, and the table made from an IFC has no others.
  const given = design.columns.filter((spec) => spec.attribute !== null);
  const query = queryOf(className, { subclassed: x.subclassed, classes: x.classes });
  const listed = [...new Set(rows.flatMap((row) => row.files ?? []))];
  const files = listed.length > 0 ? listed : [...(x.models ?? [])];
  return { ...x, design, given, table, query, files, sheet: x.lang === "en" ? "Template" : "Mall" };
}

/** The table's own sheet: its headings, which stay when it is scrolled and filter, and its rows. */
function tableSheet(g) {
  const { headers, rows } = g.table;
  const widths = headers.map((header, c) => {
    let longest = header.length;
    for (let r = 0; r < Math.min(rows.length, 300); r++) {
      longest = Math.max(longest, String(rows[r][c]).length);
    }
    return Math.max(8, Math.min(60, longest + 2));
  });
  return {
    name: g.className,
    rows: [headers.map((value) => ({ value, style: "head" })), ...rows],
    widths,
    freeze: 1,
    filter: true,
    texts: true,
  };
}

/**
 * The mall's sheet, in the template's layout and its looks: the query in
 * italics beside its label, the types in italics, the names bold, centred and
 * boxed. The formats' row is there and empty: the app has none to give, and a
 * person writes them in.
 */
function mallSheet(g) {
  const cell = (value, style) => ({ value, style });
  const specs = g.given;
  const last = columnName(Math.max(0, specs.length - 1));
  return {
    name: g.sheet,
    rows: [
      ["IFC Query:", cell(g.query, "italic")],
      [],
      ["IFC Excel Table:"],
      specs.map((spec) => (spec.type ? cell(spec.type, "italic") : "")),
      specs.map((spec) => cell(spec.name, "name")),
      [],
    ],
    // Wide enough for a name to be read; the first for its two labels too, the second for the query over it.
    widths: specs.map((spec, c) => Math.max(c === 0 ? 17 : 14,
      Math.min(60, Math.max(spec.name.length, spec.type.length, c === 1 ? g.query.length : 0) + 3))),
    // The types are offered in Excel, and another word is taken too: the pipeline has words of its own.
    lists: specs.length > 0 ? [{ ref: `A${ROWS.types}:${last}${ROWS.types}`, values: TYPES, open: true }] : [],
  };
}

/**
 * One export as a file: `{ name, bytes, type }`. `kind` is "xlsx", "csv" or
 * "mall"; `x` is described at `gather`.
 */
export async function buildExport(kind, x) {
  const g = gather(x);
  const stem = fileName(g.files.length === 1 ? `${g.files[0].replace(/\.ifc$/i, "")} - ${g.className}` : g.className);
  const made = { creator: g.app, created: g.now };
  const workbook = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (kind === "csv") {
    return { name: `${stem}.csv`, bytes: new TextEncoder().encode(toCsv(g.table.headers, g.table.rows)), type: "text/csv" };
  }
  if (kind === "xlsx") {
    // The table first: that is the sheet a program reads when it is handed the file. Its mall after it.
    return { name: `${stem}.xlsx`, bytes: await toXlsx([tableSheet(g), mallSheet(g)], made), type: workbook };
  }
  if (kind === "mall") {
    // One sheet and nothing else, named as the pipeline finds its templates. Not by the model: a mall is for every model.
    return { name: `${PREFIX}${fileName(g.className)}.xlsx`, bytes: await toXlsx([mallSheet(g)], made), type: workbook };
  }
  throw new Error(`unknown export: ${kind}`);
}

/** For tests and the check against IfcCSV: the parts an export is put together from. */
export const parts = { gather, tableSheet, mallSheet };
