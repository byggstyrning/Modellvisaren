/**
 * The element table in IfcCSV's terms.
 *
 * IfcCSV (IfcOpenShell, https://docs.ifcopenshell.org/ifccsv.html) makes a
 * spreadsheet straight from an IFC file: a QUERY says which elements, each
 * column is an ATTRIBUTE, a path into the element (`Name`, `type.Name`,
 * `Pset_WallCommon.FireRating`), and each column can be grouped on, summed,
 * sorted. This module says the table that way: its DESIGN (`designOf`) is the
 * table as the person has set it up - the columns shown, what it is grouped on,
 * how it is ordered - in IfcCSV's words, and `tableOf` is the rows that design
 * gives. The design, written out without the rows, is the mall: from it the
 * same table is made again from an IFC, in a pipeline, without this app
 * (tools/table_from_mall.py; docs/BESLUT.md 25).
 *
 * Pure: no DOM, no viewer. The spellings of names are not taken from the
 * manual: each was put to the real IfcCSV (tools/check_ifccsv.py runs them
 * through ifcopenshell's selector), and test/ifccsv.test.mjs holds them still.
 * The same script holds `tableOf` and tools/table_from_mall.py to one another:
 * what is said here about grouping and order is said there again, in Python.
 */

import { ATTRIBUTES, FILE_COLUMN, TYPE_COLUMN, compareValues, summedColumns } from "./rows.js";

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

/** What a column can be to a grouped table, in IfcCSV's own words, and to the table's last row and its order. */
export const GROUPINGS = ["NONE", "GROUP", "SUM", "AVERAGE", "MIN", "MAX", "CONCAT", "VARIES"];
export const SUMMARIES = ["NONE", "SUM", "AVERAGE", "MIN", "MAX"];
export const SORTS = ["NONE", "ASC", "DESC"];

/**
 * The table's design: the table as the person has set it up, in IfcCSV's
 * terms. `{ includeGlobalId, columns }`, each column
 * `{ attribute, header, from, column, group, variesValue, summary, sort, sortRank, formatting }`.
 *
 *   columns        the columns the table shows, in their order
 *   groupColumns   the columns it is grouped on, outermost first (one may be hidden)
 *   rows           the rows it lists: they say which columns the table sums
 *   sort           `{ column, desc }` or null
 *   varies         the word for "these differ" (Varierar)
 *
 * NOT GROUPED, the design is a row an element: the GlobalId first, then the
 * columns shown, each under its attribute.
 *
 * GROUPED, it is a row a group, which is what IfcCSV's grouping makes and what
 * the table shows with its groups closed: the columns it is grouped on (GROUP),
 * then `count` - IfcCSV's own attribute, 1 for every element - summed, which is
 * how many the group holds, then the other columns shown: SUM where the table
 * sums (a length, an area, a volume), and VARIES for the rest - the value when
 * the whole group has one, the word for "these differ" when not. No GlobalId: a
 * row is several elements.
 *
 * The order is the table's: its groups by the value they are grouped on, or by
 * their sum when the table is sorted on a summed column; ungrouped, by the
 * column it is sorted on, and by its first column when it is sorted on none
 * (the order a model happens to list its elements in cannot be made again).
 *
 * A column IfcCSV cannot give (attributeOf) is in the design last, for the
 * table the app writes; the mall leaves it out.
 */
export function designOf({ columns, groupColumns = [], rows = [], sort = null, varies = "Varies" }) {
  const attributes = new Set([...columns, ...groupColumns].filter((c) => c.group === ATTRIBUTES).map((c) => c.name));
  const spec = (column, group) => {
    const what = attributeOf(column, attributes);
    return {
      attribute: what.attribute,
      header: what.attribute ?? (what.from === "file" ? column.name : `${column.group} · ${column.name}`),
      from: what.from,
      column,
      group,
      variesValue: group === "VARIES" ? varies : "",
      summary: "NONE",
      sort: "NONE",
      sortRank: null,
      formatting: "{{value}}",
    };
  };
  const grouped = groupColumns.length > 0;
  let specs;
  if (grouped) {
    const keys = new Set(groupColumns.map((c) => c.key));
    const summed = summedColumns(columns, rows);
    specs = [
      ...groupColumns.map((c) => spec(c, "GROUP")),
      { ...spec({ group: ATTRIBUTES, name: "count" }, "SUM"), from: "count", column: null },
      ...columns.filter((c) => !keys.has(c.key)).map((c) => spec(c, summed.has(c.key) ? "SUM" : "VARIES")),
    ];
  } else {
    specs = columns.map((c) => spec(c, "NONE"));
  }
  specs = [...specs.filter((s) => s.attribute !== null), ...specs.filter((s) => s.attribute === null)];

  const order = [];
  const by = (found, desc) => {
    if (found && !order.some((o) => o.spec === found)) {
      order.push({ spec: found, desc: Boolean(desc) });
    }
  };
  const sorted = sort ? specs.find((s) => s.column?.key === sort.column) : null;
  if (grouped) {
    const groups = specs.filter((s) => s.group === "GROUP");
    const innermost = groups[groups.length - 1];
    for (const outer of groups.slice(0, -1)) {
      by(outer, sorted === outer && sort.desc);
    }
    if (sorted?.group === "SUM") {
      by(sorted, sort.desc);
    }
    by(innermost, sorted === innermost && sort.desc);
  } else {
    by(sorted ?? specs[0], sorted ? sort.desc : false);
  }
  order.forEach(({ spec: found, desc }, i) => {
    found.sort = desc ? "DESC" : "ASC";
    found.sortRank = i + 1;
  });
  return { includeGlobalId: !grouped, columns: specs };
}

/** A sum or a mean without the noise of adding: twelve digits, as every number of the table has. */
const tidy = (number) => (Number.isInteger(number) ? number : Number(number.toPrecision(12)));

/** One value of a group of rows, as the column's grouping says. */
function gather(values, spec) {
  // From the least up: a sum then comes out the same whatever order the elements are in, to the last digit.
  // The script that makes the table from an IFC meets them in another order, and its file is to be this one.
  const numbers = values.filter((v) => typeof v === "number").sort((a, b) => a - b);
  switch (spec.group) {
    case "SUM":
      return tidy(numbers.reduce((sum, v) => sum + v, 0));
    case "AVERAGE":
      return numbers.length > 0 ? tidy(numbers.reduce((sum, v) => sum + v, 0) / numbers.length) : "";
    case "MIN":
      return numbers.length > 0 ? Math.min(...numbers) : "";
    case "MAX":
      return numbers.length > 0 ? Math.max(...numbers) : "";
    case "CONCAT": {
      // Each value once, in the table's order: IfcCSV's own comes out in another order every run.
      const seen = new Map(values.filter((v) => v !== "").map((v) => [`${typeof v}${v}`, v]));
      return [...seen.values()].sort(compareValues).map(String).join(", ");
    }
    case "VARIES":
      return values.every((v) => v === values[0]) ? values[0] : spec.variesValue;
    default:
      // GROUP: the value the rows share. NONE in a grouped table: the first row's, whichever that is.
      return values[0];
  }
}

/**
 * The rows a design gives, from the table's rows: `{ headers, rows }`, each
 * row a list of cells - a number where the model has one, text, or "" for
 * nothing. tools/table_from_mall.py gives the same rows from an IFC.
 *
 * Grouped when any column has a grouping: the rows that agree in every GROUP
 * column are one row. Ordered by the columns that have a sort, in the order
 * of their rank, a row without a value last whichever way; rows that are still
 * level, by their cells from the left.
 */
export function tableOf(design, rows) {
  const specs = design.columns;
  const cell = (row, spec) => {
    if (spec.from === "count") {
      return 1;
    }
    const value = row.values[spec.column.key];
    return typeof value === "number" ? (Number.isFinite(value) ? value : "") : value === null || value === undefined ? "" : String(value);
  };
  const lead = design.includeGlobalId ? 1 : 0;
  let lines = rows.map((row) => [...(lead ? [row.guid] : []), ...specs.map((spec) => cell(row, spec))]);

  if (specs.some((spec) => spec.group !== "NONE")) {
    const groups = new Map();
    for (const line of lines) {
      const key = JSON.stringify(specs.flatMap((spec, c) => (spec.group === "GROUP" ? [typeof line[lead + c], line[lead + c]] : [])));
      const members = groups.get(key);
      if (members) {
        members.push(line);
      } else {
        groups.set(key, [line]);
      }
    }
    lines = [...groups.values()].map((members) => [
      ...(lead ? [members[0][0]] : []),
      ...specs.map((spec, c) => gather(members.map((line) => line[lead + c]), spec)),
    ]);
  }

  const keys = specs
    .map((spec, c) => ({ at: lead + c, desc: spec.sort === "DESC", rank: spec.sort === "NONE" ? null : spec.sortRank ?? Infinity }))
    .filter((key) => key.rank !== null)
    // By rank, and from the left among those without one.
    .sort((a, b) => (a.rank === b.rank ? a.at - b.at : a.rank - b.rank));
  lines.sort((x, y) => {
    for (const { at, desc } of keys) {
      const emptyX = x[at] === "";
      const emptyY = y[at] === "";
      const order = emptyX || emptyY ? Number(emptyX) - Number(emptyY) : (desc ? -1 : 1) * compareValues(x[at], y[at]);
      if (order !== 0) {
        return order;
      }
    }
    for (let at = 0; at < x.length; at++) {
      const order = compareValues(x[at], y[at]);
      if (order !== 0) {
        return order;
      }
    }
    return 0;
  });
  return { headers: [...(lead ? ["GlobalId"] : []), ...specs.map((spec) => spec.header)], rows: lines };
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
