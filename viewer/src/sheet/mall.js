/**
 * The table written out, and its mall (docs/BESLUT.md 25).
 *
 *   xlsx   the table as the person has set it up, as an Excel workbook: the
 *          table, and a second sheet that is its mall. A GROUPED table's groups
 *          fold out: under each group's row its elements, closed to begin with
 *          (Excel's outline, the + in the margin), as the app's own table has them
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

import { TYPES, designOf, exclusionOf, foldedOf, queryOf, tableOf, toCsv } from "./ifccsv.js";
import { columnName, toXlsx } from "./xlsx.js";

/** The mall's rows, as the template has them and as its readers look for them. */
export const ROWS = { query: 1, types: 4, names: 5, formats: 6 };

/** The longest query a mall holds: what one cell of Excel does (32 767 characters). */
export const MAX_QUERY = 32767;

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
 *   hidden        the GlobalIds of the rows the eye has put out: they are in no export, and the
 *                 mall's query leaves them out (ifccsv.js `exclusionOf`)
 *   models        the names of the open IFC files (for a table with no rows to say it)
 *   app           the app's name and version, for the files' "made with"
 *   now           a Date
 */
function gather(x) {
  const { t, className } = x;
  const hidden = x.hidden instanceof Set ? x.hidden : new Set(x.hidden ?? []);
  const groupColumns = x.groupColumns ?? [];
  // What the eye has put out is not in the table: not as a row, and not in a group's sum or count.
  const rows = hidden.size > 0 ? x.rows.filter((row) => !hidden.has(row.guid)) : x.rows;
  const design = designOf({ columns: x.columns, groupColumns, rows, count: t("st", "count") });
  const table = tableOf(design, rows);
  // What IfcCSV gives of the design: the mall is these columns, and the table made from an IFC has no others.
  const given = design.columns.filter((spec) => spec.attribute !== null);
  const without = exclusionOf({ rows: x.rows, hidden, groupColumns, columns: x.columns, classes: x.classes });
  const query = queryOf(className, { subclassed: x.subclassed, classes: without.classes, without });
  const listed = [...new Set(rows.flatMap((row) => row.files ?? []))];
  const files = listed.length > 0 ? listed : [...(x.models ?? [])];
  return { ...x, rows, groupColumns, design, given, table, query, without, files, sheet: x.lang === "en" ? "Template" : "Mall" };
}

/** The table's own sheet: its headings, which stay when it is scrolled and filter, and its rows. */
function tableSheet(g) {
  // Grouped, the groups' rows are the table (bold) and each has its elements folded in under it.
  const folded = g.groupColumns.length > 0 ? foldedOf(g.design, g.rows) : null;
  const { headers, rows } = folded ?? g.table;
  const widths = headers.map((header, c) => {
    let longest = header.length;
    for (let r = 0; r < Math.min(rows.length, 300); r++) {
      longest = Math.max(longest, String(rows[r][c]).length);
    }
    return Math.max(8, Math.min(60, longest + 2));
  });
  return {
    name: g.className,
    rows: [
      headers.map((value) => ({ value, style: "head" })),
      ...(folded ? rows.map((row, r) => (folded.levels[r] === 0 ? row.map((value) => ({ value, style: "bold" })) : row)) : rows),
    ],
    widths,
    freeze: 1,
    // No filter over rows that fold: sorted through it, a group and its elements come apart.
    filter: !folded,
    levels: folded ? [0, ...folded.levels] : undefined,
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
  // A cell of Excel holds so much and no more; a query cut short is another query.
  const fits = g.query.length <= MAX_QUERY;
  const stem = fileName(g.files.length === 1 ? `${g.files[0].replace(/\.ifc$/i, "")} - ${g.className}` : g.className);
  const made = { creator: g.app, created: g.now };
  const workbook = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (kind === "csv") {
    return { name: `${stem}.csv`, bytes: new TextEncoder().encode(toCsv(g.table.headers, g.table.rows)), type: "text/csv" };
  }
  if (kind === "xlsx") {
    // The table first: that is the sheet a program reads when it is handed the file. Its mall after it.
    // Without it where its query does not fit a cell: the table is whole all the same.
    return { name: `${stem}.xlsx`, bytes: await toXlsx(fits ? [tableSheet(g), mallSheet(g)] : [tableSheet(g)], made), type: workbook };
  }
  if (kind === "mall") {
    if (!fits) {
      throw new Error(g.t(
        `${g.without.guids.length} släckta rader skulle räknas upp en och en i mallens fråga, och den ryms inte i en cell. Gruppera på det som skiljer dem åt och släck hela grupper, eller visa dem igen.`,
        `${g.without.guids.length} hidden rows would be listed one by one in the mall's query, which does not fit a cell. Group on what tells them apart and hide whole groups, or show them again.`,
      ));
    }
    // One sheet and nothing else, named as the pipeline finds its templates. Not by the model: a mall is for every model.
    return { name: `${PREFIX}${fileName(g.className)}.xlsx`, bytes: await toXlsx([mallSheet(g)], made), type: workbook };
  }
  throw new Error(`unknown export: ${kind}`);
}

/** For tests and the check against IfcCSV: the parts an export is put together from. */
export const parts = { gather, tableSheet, mallSheet };
