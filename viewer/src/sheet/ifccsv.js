/**
 * The element table in IfcCSV's terms.
 *
 * IfcCSV (IfcOpenShell, https://docs.ifcopenshell.org/ifccsv.html) writes a
 * spreadsheet straight from an IFC file: a QUERY says which elements, and each
 * column is an ATTRIBUTE, a path into the element (`Name`, `type.Name`,
 * `Pset_WallCommon.FireRating`). This module says the table that way. What the
 * app writes out is then the file IfcCSV writes, and the template it makes
 * (the "mall") is the one IfcCSV's own tools read - so the same table can be
 * made again from any IFC, without this app (docs/BESLUT.md 25).
 *
 * Pure: no DOM, no viewer. The spellings below are not taken from the manual:
 * each was put to the real thing (tools/check_ifccsv.py runs them through
 * ifcopenshell's selector), and test/ifccsv.test.mjs holds them still.
 */

import { ATTRIBUTES, FILE_COLUMN, TYPE_COLUMN } from "./rows.js";

/** The IfcCSV the spellings were last checked against (tools/check_ifccsv.py). */
export const CHECKED_WITH = "IfcCSV 0.9.0, IfcOpenShell 0.9.0";

/**
 * The keys IfcCSV reads as something of its own rather than as a name: `type`
 * is the element's type, `count` a count, `class` its class. A set or property
 * that is NAMED so is read wrongly as it stands and quoted alike - a property
 * named `count` came out as 1, one named `type` stopped the export - and is
 * only reached as a pattern (`/^count$/`). From ifcopenshell.util.selector,
 * `_get_element_value`.
 */
const RESERVED = new Set([
  "type", "material", "mat", "materials", "mats", "profiles", "styles", "item", "i", "container", "space", "storey",
  "building", "site", "parent", "types", "occurrences", "count", "class", "predefined_type", "id", "classification",
  "group", "system", "zone", "x", "y", "z", "easting", "northing", "elevation", "rotation_x", "rotation_y", "rotation_z",
]);

/**
 * The attributes any element may carry. IfcCSV looks for an attribute before a
 * set, so a SET named like one of these (or like an attribute the table shows)
 * is written as a pattern, which is only ever looked for among the sets.
 */
const ROOT_ATTRIBUTES = [
  "GlobalId", "OwnerHistory", "Name", "Description", "ObjectType", "ObjectPlacement", "Representation", "Tag",
  "PredefinedType", "LongName", "CompositionType",
];

/**
 * A name that can stand as it is: nothing the grammar splits on (`.`, `=`,
 * `/`), nothing it skips (white space, of any kind) and no quote. The grammar's
 * own rule is `[^.=\/\s]+` with white space ignored between tokens.
 */
const BARE = /^[^\s\x00-\x1f\x7f-\x9f.=/"]+$/;

/** The name as a pattern that matches it and nothing else: every character that could mean something, by its code. */
function pattern(name) {
  let out = "";
  for (const ch of name) {
    const code = ch.codePointAt(0);
    if (/^[A-Za-z0-9_]$/.test(ch)) {
      out += ch;
    } else if (code < 0x100) {
      out += `\\x${code.toString(16).padStart(2, "0")}`;
    } else if (code < 0x10000 && /\s/.test(ch)) {
      out += `\\u${code.toString(16).padStart(4, "0")}`;
    } else {
      out += ch;
    }
  }
  return `/^${out}$/`;
}

/**
 * One key of an attribute path, for the name of a set or of a property: as it
 * stands where it can, in double quotes where it holds a space, a dot, `=` or
 * `/` (`"Yta (m²)"`), and as a pattern where neither reads right: a reserved
 * word, a backslash together with those, a line break. `asPattern` asks for
 * the pattern whatever the name.
 */
export function keyOf(name, asPattern = false) {
  if (asPattern || RESERVED.has(name)) {
    return pattern(name);
  }
  if (BARE.test(name)) {
    return name;
  }
  // In quotes the grammar drops every backslash, and a quoted name ends at the line's end.
  if (!/[\\\n]/.test(name)) {
    return `"${name.replace(/"/g, '\\"')}"`;
  }
  return pattern(name);
}

/**
 * What a column of the table is in the IFC, and how IfcCSV is asked for it:
 * `{ attribute, from }`. `from` is "attribute" (the element's own), "type"
 * (the name of its type) or "set" (a property or a quantity, on the element or
 * on its type); `attribute` is then IfcCSV's path to it. Two kinds of column
 * IfcCSV cannot give, and `attribute` is null: "file" (the file a row is from,
 * which no IFC says of itself) and "unreadable" (a property named `id`: IfcCSV
 * keeps the set's own id under that name and throws the property away).
 *
 * `attributes`: the names of the attribute columns of the table, so that a set
 * of the same name is not mistaken for one.
 */
export function attributeOf(column, attributes = new Set()) {
  if (column.group === ATTRIBUTES) {
    if (column.name === TYPE_COLUMN) {
      return { attribute: "type.Name", from: "type" };
    }
    if (column.name === FILE_COLUMN) {
      return { attribute: null, from: "file" };
    }
    return { attribute: column.name, from: "attribute" };
  }
  if (column.name === "id") {
    return { attribute: null, from: "unreadable" };
  }
  const likeAnAttribute = attributes.has(column.group) || ROOT_ATTRIBUTES.includes(column.group);
  return { attribute: `${keyOf(column.group, likeAnAttribute)}.${keyOf(column.name)}`, from: "set" };
}

/**
 * The IfcCSV query for the elements of the class `name`. IfcCSV's `IfcWall`
 * means every kind of wall, IfcWallStandardCase too, while the table is of one
 * class and no other: where the schema has classes under this one
 * (`subclassed`), the query also asks for the class by name.
 *
 * NOT said, because the query cannot say it: the table lists what is drawn,
 * IfcCSV every element of the class. An element without a shape is in IfcCSV's
 * table and not in the app's (four IfcCovering of 2 113 in one real file, each
 * with a shape definition that holds no shape, so `Representation != NULL`
 * does not tell them apart). The mall says so in words.
 */
export function queryOf(name, { subclassed = false } = {}) {
  // The grammar wants `Ifc` in that case; the class after it is found whatever its case.
  const cls = /^Ifc\w+$/.test(name) ? name : `Ifc${String(name).replace(/^ifc/i, "")}`;
  return subclassed ? `${cls}, query:class=${cls}` : cls;
}

/**
 * The table as IfcCSV writes it.
 *
 *   columns  what each written column is: `{ header, attribute, from, column }`,
 *            the GlobalId first (`column` null), then the columns IfcCSV gives,
 *            each under its attribute as the header - IfcCSV's own default, and
 *            what lets the file be read back by it - and last the columns it
 *            cannot give, under the table's own name for them
 *   rows     a list of cells per row, in that order: a number where the model
 *            has one, text, or "" for nothing
 *
 * Booleans are the IFC words TRUE and FALSE and a missing value is empty, as
 * the table shows them; the template sets IfcCSV to the same.
 */
export function writeTable({ columns, rows }) {
  const attributes = new Set(columns.filter((c) => c.group === ATTRIBUTES).map((c) => c.name));
  const described = columns.map((column) => ({ column, ...attributeOf(column, attributes) }));
  const written = [
    { header: "GlobalId", attribute: "GlobalId", from: "id", column: null },
    ...described.filter((d) => d.attribute !== null).map((d) => ({ header: d.attribute, ...d })),
    ...described.filter((d) => d.attribute === null).map((d) => ({
      header: d.from === "file" ? d.column.name : `${d.column.group} · ${d.column.name}`, ...d,
    })),
  ];
  const cell = (value) => (typeof value === "number" ? (Number.isFinite(value) ? value : "") : value === null || value === undefined ? "" : String(value));
  return {
    columns: written,
    rows: rows.map((row) => written.map((w) => (w.column ? cell(row.values[w.column.key]) : row.guid))),
  };
}

/**
 * Rows as Python's csv module writes them, which is IfcCSV's writer: a comma
 * between the cells, a cell in quotes only where it holds the comma, a quote
 * or a line break, and CRLF after every row, the last too. A number as short
 * as it reads back exactly.
 */
export function toCsv(headers, rows, delimiter = ",") {
  const field = (value) => {
    const text = String(value ?? "");
    return text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [headers, ...rows].map((row) => row.map(field).join(delimiter)).join("\r\n") + "\r\n";
}

/**
 * How IfcCSV is to order the rows, as the table has them: by the columns it is
 * grouped on, then by the one it is sorted on: `[{ attribute, order }]`, the
 * first the outermost. ONLY columns of text. IfcCSV sorts a column that mixes
 * numbers and missing values by comparing a number with a text, and stops
 * (TypeError); so does its own default order, by the first column, which is
 * why an order is always named here when a column of text can carry it.
 */
export function orderOf({ columns, rows, sort, groupBy }) {
  const text = (w) => w.column && w.attribute !== null && !rows.some((row) => typeof row.values[w.column.key] === "number");
  const order = [];
  for (const key of [...groupBy, ...(sort ? [sort.column] : [])]) {
    const found = columns.find((w) => w.column?.key === key);
    if (found && text(found) && !order.some((o) => o.attribute === found.attribute)) {
      order.push({ attribute: found.attribute, order: sort?.column === key && sort.desc ? "DESC" : "ASC" });
    }
  }
  if (order.length === 0) {
    const first = columns.find(text);
    if (first) {
      order.push({ attribute: first.attribute, order: "ASC" });
    }
  }
  return order;
}

/**
 * The template: what Bonsai saves and loads as its "json template for CSV
 * export" (Save / Load CSV Settings), field for field as its loader reads them
 * (bonsai/bim/module/csv/operator.py: `query`, `attributes` each with name,
 * header, sort, group, summary and formatting, and `settings`). Every field is
 * there, because the loader asks for each by name. What it does not ask for it
 * leaves alone: `about`, and `ifc` on a column, are for a person reading the
 * file.
 *
 *   query     which elements (queryOf)
 *   columns   writeTable's, without the GlobalId (IfcCSV puts it first itself)
 *             and without what IfcCSV cannot give
 *   order     orderOf
 *   explain   `(written) => text`: where in the IFC a column's value lies
 */
export function templateOf({ query, columns, order = [], format = "xlsx", about = {}, explain = () => "" }) {
  return {
    about,
    query,
    attributes: columns.filter((w) => w.column && w.attribute !== null).map((w) => ({
      name: w.attribute,
      header: w.header,
      sort: order.find((o) => o.attribute === w.attribute)?.order ?? "NONE",
      group: "NONE",
      summary: "NONE",
      formatting: "{{value}}",
      ifc: explain(w),
    })),
    settings: {
      should_generate_svg: false,
      should_preserve_existing: false,
      include_global_id: true,
      // As the table shows them: nothing for a value that is not there, the IFC words for yes and no.
      null_value: "",
      empty_value: "",
      true_value: "TRUE",
      false_value: "FALSE",
      concat_value: ", ",
      csv_delimiter: ",",
      format,
      csv_custom_delimiter: "",
    },
  };
}
