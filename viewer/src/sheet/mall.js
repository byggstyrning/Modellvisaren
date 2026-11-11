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

import { TYPES, attributeOf, designOf, exclusionOf, foldedOf, queryOf, tableOf, toCsv } from "./ifccsv.js";
import { pyFloatRepr } from "./format.js";
import {
  ATTRIBUTES, BUILDING_COLUMN, CLASS_COLUMN, COUNT_COLUMN, FILE_COLUMN, ID_COLUMN, STOREY_COLUMN, TYPE_COLUMN, columnKey,
} from "./rows.js";
import { parsePath, readQuery, valueAt, withFacets } from "./selector.js";
import { columnName, readXlsx, toXlsx } from "./xlsx.js";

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
 *   formats       a column's key -> its format (row 6; format.js), where the person or a mall gave one
 *   types         a column's key -> what a mall opened in the table said it is to a group (ifccsv.js designOf)
 *   countName     the heading a mall gave the count (its COUNT column's name)
 *   mall          the mall the table was set up from, `{ query }`: its query is the export's, the rows the
 *                 eye put out left out of it as of any other
 */
function gather(x) {
  const { t, className } = x;
  const hidden = x.hidden instanceof Set ? x.hidden : new Set(x.hidden ?? []);
  const groupColumns = x.groupColumns ?? [];
  // What the eye has put out is not in the table: not as a row, and not in a group's sum or count.
  const rows = hidden.size > 0 ? x.rows.filter((row) => !hidden.has(row.guid)) : x.rows;
  const design = designOf({
    columns: x.columns, groupColumns, rows, count: x.countName || t("st", "count"), types: x.types ?? {}, formats: x.formats ?? {},
  });
  const table = tableOf(design, rows);
  // What IfcCSV gives of the design: the mall is these columns, and the table made from an IFC has no others.
  const given = design.columns.filter((spec) => spec.attribute !== null);
  // A mall's query says its own classes: none is dropped from it, the rows go by value or one by one.
  const without = exclusionOf({ rows: x.rows, hidden, groupColumns, columns: x.columns, classes: x.mall ? null : x.classes });
  const query = x.mall
    ? withFacets(readQuery(x.mall.query), [...without.conditions.map((c) => c.facet), ...without.guids.map((guid) => `! ${guid}`)], x.mall.query)
    : queryOf(className, { subclassed: x.subclassed, classes: without.classes, without });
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
 * boxed, and under each the column's format where it has one (row 6, set in
 * the table's gear or brought by a mall).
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
      specs.map((spec) => spec.format ?? ""),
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

// ---------------------------------------------------------------- a mall in the table

/** The group of the columns a mall names that the model has no column of its own for: they are its IfcCSV paths. */
export const MALL_GROUP = "IfcCSV";

/** A value a path gave, as a cell: a number, text (a truth as TRUE/FALSE, a list joined), or undefined; null: not a cell at all. */
function asCell(value) {
  if (value === null || value === undefined || value === "") {
    return undefined;
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  if (typeof value === "number") {
    return Number.isInteger(value) || !Number.isFinite(value) ? value : Number(value.toPrecision(12));
  }
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    const parts = value.map(asCell);
    if (parts.some((part) => part === null)) {
      return null;
    }
    const kept = parts.filter((part) => part !== undefined).map(String);
    return kept.length > 0 ? kept.join(", ") : undefined;
  }
  // An entity, a set as a whole: what IfcCSV would write is a dump of it, no value of a table.
  return null;
}

/**
 * The table a mall sets up (`mall`, readMall's) over the model's own (`built`,
 * rows.js `tableBuilder`'s, its rows those the mall's query selects; `ctx`,
 * selector.js `contextOf`'s): `{ columns, layout, missing }`.
 *
 * Each of the mall's columns is the model's column of the same IfcCSV path
 * (ifccsv.js attributeOf, the spelling the app writes; else what the path
 * means: `"Pset".Prop` is Pset.Prop), its count (COUNT) the table's Antal and
 * GlobalId its GlobalId. A path that is no column of the model's - a pattern
 * (`/Pset_.*Common/.FireRating`), a value within a value - is worked out for
 * every row (selector.js valueAt) and is a column of its own, in the group
 * IfcCSV. One the table cannot work out stays as a column without values and
 * is said (`missing`): the mall loses no column by being used on a model.
 *
 * `columns` are the mall's first, in its order, then the model's others,
 * hidden. The layout is the table's (table.js): grouped on the mall's GROUP
 * columns where any column has one of the words - not where the GlobalId is
 * one of them, nor where every column is GROUP: that is a row an element, as
 * the app writes such a table -, every column's word kept (`types`), the
 * formats, and the count's heading.
 */
export function tableFromMall(mall, built, ctx) {
  const columns = [...built.columns];
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const attributes = new Set(columns.filter((c) => c.group === ATTRIBUTES).map((c) => c.name));
  const byPath = new Map();
  for (const column of columns) {
    const { attribute } = attributeOf(column, attributes);
    if (attribute !== null && !byPath.has(attribute)) {
      byPath.set(attribute, column);
    }
  }
  const find = (group, name, kind) => columns.find((c) => c.group === group && c.name === name && (kind === undefined || c.kind === kind));
  /** The model's column a path means, or null. */
  const meant = (name) => {
    if (byPath.has(name)) {
      return byPath.get(name);
    }
    let keys;
    try {
      keys = parsePath(name);
    } catch {
      return null;
    }
    const [first, second] = keys;
    const plain = keys.every((key) => typeof key === "string");
    if (!plain) {
      return null;
    }
    if (keys.length === 1) {
      if (first === "GlobalId") {
        return find(ATTRIBUTES, ID_COLUMN, "id");
      }
      if (first === "class") {
        return find(ATTRIBUTES, CLASS_COLUMN);
      }
      return RESERVED_WORDS.has(first) ? null : columns.find((c) => c.group === ATTRIBUTES && c.name === first && !c.opt && !PSEUDO_COLUMNS.has(c.name)) ?? null;
    }
    if (keys.length === 2 && second === "Name") {
      if (first === "type") {
        return find(ATTRIBUTES, TYPE_COLUMN);
      }
      if (first === "storey") {
        return find(ATTRIBUTES, STOREY_COLUMN);
      }
      if (first === "materials" || first === "mats") {
        return columns.find((c) => c.kind === "material") ?? null;
      }
    }
    if (keys.length === 2 && !RESERVED_WORDS.has(first) && !RESERVED_WORDS.has(second) && !attributes.has(first)) {
      return columns.find((c) => c.group === first && c.name === second && !c.kind) ?? null;
    }
    return null;
  };

  const chosen = [];
  const missing = [];
  const types = {};
  const formats = {};
  let countName = "";
  for (const one of mall.columns) {
    let column;
    if (one.type.toUpperCase() === "COUNT") {
      column = columns.find((c) => c.kind === "count");
      countName = one.name;
    } else {
      column = meant(one.name);
    }
    if (!column) {
      // A path of its own: worked out for every row.
      const key = columnKey(MALL_GROUP, one.name);
      column = byKey.get(key);
      if (!column) {
        column = { key, group: MALL_GROUP, name: one.name, kind: "mall", attribute: one.name };
        let unread = null;
        try {
          const keys = parsePath(one.name);
          for (const row of built.rows) {
            const value = asCell(valueAt(row, keys, ctx));
            if (value === null) {
              unread = "an entity or a set as a whole";
              break;
            }
            if (value !== undefined) {
              row.values[key] = value;
            }
          }
        } catch (error) {
          unread = String(error?.message ?? error);
        }
        if (unread !== null) {
          for (const row of built.rows) {
            delete row.values[key];
          }
          missing.push({ name: one.name, why: unread });
        }
        columns.push(column);
        byKey.set(key, column);
      }
    }
    if (chosen.includes(column)) {
      missing.push({ name: one.name, why: "the same column twice" });
      continue;
    }
    chosen.push(column);
    types[column.key] = one.type;
    if (one.format) {
      formats[column.key] = one.format;
    }
  }
  const words = mall.columns.some((one) => TYPES.includes(one.type.toUpperCase()));
  const grouped = chosen.filter((c) => String(types[c.key]).toUpperCase() === "GROUP");
  // GROUP in every column is how the app itself writes a table of a row an element (ifccsv.js designOf), with the
  // GlobalId among them or not: opened, it is that table again, not one grouped on every column in turn.
  const perElement = grouped.some((c) => c.kind === "id") || mall.columns.every((one) => one.type.toUpperCase() === "GROUP");
  const inMall = new Set(chosen.map((c) => c.key));
  return {
    columns: [...chosen, ...columns.filter((c) => !inMall.has(c.key))],
    layout: {
      hiddenColumns: columns.filter((c) => !inMall.has(c.key) && !c.opt).map((c) => c.key),
      chosen: chosen.filter((c) => c.opt).map((c) => c.key),
      groupBy: words && !perElement ? grouped.map((c) => c.key) : [],
      sort: null,
      formats,
      types,
      countName,
    },
    missing,
  };
}

/** The words a path reads as something of IfcOpenShell's own (ifccsv.js RESERVED). */
const RESERVED_WORDS = new Set([
  "type", "material", "mat", "materials", "mats", "profiles", "styles", "item", "i", "container", "space", "storey",
  "building", "site", "parent", "types", "occurrences", "count", "class", "predefined_type", "id", "classification",
  "group", "system", "zone", "x", "y", "z", "easting", "northing", "elevation", "rotation_x", "rotation_y", "rotation_z",
]);
const PSEUDO_COLUMNS = new Set([TYPE_COLUMN, FILE_COLUMN, CLASS_COLUMN, STOREY_COLUMN, BUILDING_COLUMN, ID_COLUMN, COUNT_COLUMN]);

// ---------------------------------------------------------------- reading a mall

/** What A1 of a mall's sheet begins with. */
export const LABEL = "IFC Query:";

/**
 * A cell as the text it stands for, as tools/table_from_mall.py `as_text` has
 * it: nothing is "", Excel's yes and no are the words, a whole number is
 * written without a decimal point, any other number as Python prints it.
 */
export function cellText(value) {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? BigInt(value).toString() : pyFloatRepr(value);
  }
  return String(value);
}

/**
 * A mall opened in the table: `{ name, query, columns: [{ type, name, format }], sheet }`,
 * from the workbook's bytes and its file's name. Read as the pipeline's script
 * and tools/table_from_mall.py read one (`read_mall`): the sheet that begins
 * "IFC Query:" (a table the app wrote carries its mall as its second sheet),
 * else the one the workbook opens on; the query in B1; and, column by column,
 * the type (row 4), the name (row 5) and the format (row 6), each without the
 * white space around it. A column without a name is none, unless it has a type
 * or a format: then the mall is wrong, and is said to be.
 *
 * `type` is as it is written (Link, sum): what it means is ifccsv.js `gather`'s.
 * `name` is the file's, without "Template " - what the table is called.
 */
export async function readMall(bytes, fileName = "", t = (sv, en) => en) {
  const book = await readXlsx(bytes);
  const label = LABEL.toLowerCase().replace(/:$/, "");
  const sheet = book.sheets.find((one) => cellText(one.cell(1, 1)).trim().toLowerCase().startsWith(label))
    ?? book.sheets[book.active];
  if (!sheet) {
    throw new Error(t("Arbetsboken har inga blad.", "The workbook has no sheets."));
  }
  const query = cellText(sheet.cell(ROWS.query, 2)).trim();
  if (!query) {
    throw new Error(t(
      `B1 på bladet ${sheet.name} har ingen fråga: vilka element är raderna? En mall har "IFC Query:" i A1 och frågan i B1.`,
      `B1 of the sheet ${sheet.name} holds no query: which elements are the rows? A mall has "IFC Query:" in A1 and the query in B1.`,
    ));
  }
  let last = 0;
  for (const key of sheet.cells.keys()) {
    const [row, column] = key.split(":").map(Number);
    if (row === ROWS.types || row === ROWS.names || row === ROWS.formats) {
      last = Math.max(last, column);
    }
  }
  const columns = [];
  for (let c = 1; c <= last; c++) {
    const type = cellText(sheet.cell(ROWS.types, c)).trim();
    const name = cellText(sheet.cell(ROWS.names, c)).trim();
    const format = cellText(sheet.cell(ROWS.formats, c)).trim();
    if (!name) {
      if (type || format) {
        throw new Error(t(
          `Kolumn ${columnName(c - 1)} på bladet ${sheet.name} har ${type ? "en typ" : "ett format"} men inget namn på rad ${ROWS.names}.`,
          `Column ${columnName(c - 1)} of the sheet ${sheet.name} has ${type ? "a type" : "a format"} and no name in row ${ROWS.names}.`,
        ));
      }
      continue;
    }
    columns.push({ type, name, format });
  }
  if (columns.length === 0) {
    throw new Error(t(`Rad ${ROWS.names} på bladet ${sheet.name} namnger inga kolumner.`, `Row ${ROWS.names} of the sheet ${sheet.name} names no columns.`));
  }
  const stem = String(fileName).replace(/^.*[\\/]/, "").replace(/\.xlsx$/i, "");
  return { name: stem.replace(PREFIX, "").trim() || t("Mall", "Template"), query, columns, sheet: sheet.name };
}
