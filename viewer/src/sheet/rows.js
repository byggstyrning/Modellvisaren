/**
 * The arithmetic of the element table: the elements of one IFC class - or of
 * every class, the whole building - as rows, their attributes and properties
 * as columns, and the grouping, sorting, searching and summing the table draws.
 *
 * Pure: no DOM, no viewer. Its input is the viewer's Items (engine/props.js
 * `describe`, through `viewer.readClass`), so the table shows the same values
 * the properties pane does, and test/rows.test.mjs asserts on it with
 * hand-written items. The grouping is the portal's Rumsdata table's
 * (operan-pulse-portal, src/lib/rumsdata/group-rooms.ts), for any class.
 */

import { BIP_COLUMNS, BIP_GROUP, bipIndex, bipSource, classify } from "./bip.js";
import { defaultLookups, lookupRow } from "./lookup.js";

/** The column group the element's own attributes are listed under. */
export const ATTRIBUTES = "Attribut";

/**
 * The columns of that group that are not attributes of the element: the name
 * of its type; the storey it stands on, and - where the table's elements are
 * in more than one - the building it is in; its class, in a table of several
 * classes; and - with several files open - the file it is from.
 */
export const TYPE_COLUMN = "Typ";
export const FILE_COLUMN = "Modell";
export const CLASS_COLUMN = "Klass";
export const STOREY_COLUMN = "Våning";
export const BUILDING_COLUMN = "Byggnad";
/**
 * Two columns every table has and shows only when they are chosen (`opt`: the
 * gear): the element's GlobalId, and Antal, which is 1 on every row and so,
 * added up as a length is, how many a group holds and the table in all.
 * Written out, the table has them when it shows them and not otherwise (user,
 * 2026-11-11: "you give me st and GlobalId as a column and I don't have that
 * inside Modellvisaren ... being able to add that").
 */
export const ID_COLUMN = "GlobalId";
export const COUNT_COLUMN = "Antal";

/**
 * Between a column's group and its name in a key: never in either. Not NUL or
 * another control character: the keys are written into the table's markup, and
 * HTML turns a NUL into U+FFFD. Invisible separators instead.
 */
const SEP = String.fromCharCode(0x2063);
const LEVEL = String.fromCharCode(0x2064);

export const columnKey = (group, name) => `${group}${SEP}${name}`;

/** The attributes that are not worth a column: bookkeeping, or the same on every row. */
const DROP = new Set(["GlobalId", "OwnerHistory", "ObjectPlacement", "Representation", "CompositionType"]);

/**
 * Names of the quantities a sum means something for: lengths, areas and
 * volumes, by name or by a unit in brackets. A height, a width or an id is
 * numeric too, but its sum over a group is nonsense, so those get none.
 */
const SUMMABLE = /(area|volume|length|yta|volym|längd|\(m\)|\(m²\)|\(m³\))$/i;

/**
 * An element's Revit ElementId, as text, or null. Revit writes it as the
 * element's `Tag`; an IFC2x3 IfcSpace has no Tag, and its IfcSpaceType's Tag
 * is the room's id; some exporters keep it as a property named ElementId
 * (claude-kit, formats/ifc/ifc.md). Only digits count: a Tag can be anything.
 */
export function elementIdOf(item) {
  const digits = (value) => (typeof value === "string" && /^\d+$/.test(value.trim()) ? value.trim() : null);
  const tag = digits(item.attributes?.find((a) => a.name === "Tag")?.value);
  if (tag) {
    return tag;
  }
  const typeTag = digits(item.typeAttributes?.find((a) => a.name === "Tag")?.value);
  if (typeTag) {
    return typeTag;
  }
  for (const origin of ["instance", "type"]) {
    for (const group of item.groups ?? []) {
      if (group.origin !== origin) {
        continue;
      }
      const found = digits(group.properties.find((p) => /^(Revit\s*)?Element\s*Id$/i.test(p.name))?.value);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

/**
 * An element's predefined type as IfcOpenShell's `get_predefined_type` gives
 * it: its type's, where that says one (USERDEFINED: the type's ElementType or
 * ProcessType), else its own (USERDEFINED: its ObjectType). Null for none.
 */
export function predefinedTypeOf(item) {
  const of = (attributes, name) => {
    const value = attributes?.find((a) => a.name === name)?.value;
    return value === undefined || value === "" ? null : value;
  };
  if (item.type || (item.typeAttributes ?? []).length > 0) {
    let fromType = of(item.typeAttributes, "PredefinedType");
    if (fromType === "USERDEFINED" || !fromType) {
      fromType = of(item.typeAttributes, "ElementType") ?? of(item.typeAttributes, "ProcessType");
    }
    if (fromType && fromType !== "NOTDEFINED") {
      return fromType;
    }
  }
  const own = of(item.attributes, "PredefinedType");
  return own === "USERDEFINED" || !own ? of(item.attributes, "ObjectType") : own;
}

/**
 * The table of a class: `{ columns: [{ key, group, name }], rows: [{ guid, models, files, elementId, values }] }`.
 * ONE ROW AN ELEMENT: the same GlobalId from several files (two exports of one
 * Revit model, each holding the element) is one row, with what the first file
 * does not say taken from the next, and `models` and `files` naming them all.
 * A value is a number where the MODEL holds a number (the Item says so,
 * props.js `number`), else text: a room named "101" and a littera "0101" are
 * names and stay as they are written, a count of 101 is a number. Where an
 * element and its type both carry a set of the same name, the element's value
 * counts, as in IFC. Columns: the attributes first, Name in front, then the
 * sets by name.
 *
 * Where an element stands is a column too (the Item's `storey` and `building`,
 * from the model's spatial structure): Våning wherever an element is on one,
 * Byggnad only where the table's elements are in more than one building - a
 * column that says the same on every row says nothing.
 *
 * `tableBuilder` puts the table together a part at a time: `add(items)` as
 * each class is read, `table()` when all are in. Its `classes` (a Map, a class
 * in upper case -> its name as the schema writes it) is given for a table of
 * SEVERAL classes, the whole building: every row then says which class it is
 * of, in the column Klass, which stands first.
 */
export function tableBuilder({ classes = null, lookups = defaultLookups() } = {}) {
  const columns = new Map();
  // `kind`: what a column is when it is no plain property of a set - what the element is classified as
  // ("classification"), made of ("material") or grouped in ("group"), or a quantity made of others
  // ("complex": a wall's layer); props.js describe says which.
  const column = (group, name, kind) => {
    const key = columnKey(group, name);
    if (!columns.has(key)) {
      columns.set(key, kind ? { key, group, name, kind } : { key, group, name });
    }
    return key;
  };
  const rows = [];
  const files = new Set();
  const buildings = new Set();
  /** The rows so far, by GlobalId: the same element from another file joins its row. */
  const known = new Map();
  return {
    add(items) {
      for (const item of items) {
        files.add(item.file);
        const values = {};
        if (classes) {
          const name = classes.get(String(item.category ?? "").toUpperCase()) ?? item.category;
          if (name) {
            values[column(ATTRIBUTES, CLASS_COLUMN)] = name;
          }
        }
        // Which cells hold a truth, for the selector (selector.js): only where there are any.
        const bools = new Set();
        for (const { name, value, number, boolean } of item.attributes ?? []) {
          if (!DROP.has(name) && value !== "") {
            const key = column(ATTRIBUTES, name);
            values[key] = number ? Number(value) : value;
            if (boolean) {
              bools.add(key);
            }
          }
        }
        if (item.type) {
          values[column(ATTRIBUTES, TYPE_COLUMN)] = item.type;
        }
        if (item.storey) {
          values[column(ATTRIBUTES, STOREY_COLUMN)] = item.storey;
        }
        if (item.building) {
          buildings.add(item.building);
        }
        for (const origin of ["type", "instance"]) {
          for (const group of item.groups ?? []) {
            if (group.origin !== origin) {
              continue;
            }
            for (const { name, value, number, boolean, complex } of group.properties) {
              if (value === "") {
                continue;
              }
              const key = column(group.name, name, group.kind ?? (complex ? "complex" : undefined));
              values[key] = number ? Number(value) : value;
              if (boolean) {
                bools.add(key);
              } else {
                bools.delete(key);
              }
            }
          }
        }
        const row = item.guid ? known.get(item.guid) : null;
        if (row) {
          for (const [key, value] of Object.entries(values)) {
            if (!(key in row.values)) {
              row.values[key] = value;
            }
          }
          row.elementId ??= elementIdOf(item);
          row.building ||= item.building ?? "";
          row.models.push(item.model);
          row.files.push(item.file);
          continue;
        }
        const next = {
          guid: item.guid, category: String(item.category ?? "").toUpperCase(), model: item.model, models: [item.model], file: item.file, files: [item.file],
          elementId: elementIdOf(item), building: item.building ?? "", values,
          // For the selector (selector.js): whether the element has a type, and its predefined type as IfcOpenShell has it.
          typed: Boolean(item.type) || (item.typeAttributes ?? []).length > 0, predefined: predefinedTypeOf(item),
        };
        if (bools.size > 0) {
          next.bools = bools;
        }
        known.set(item.guid, next);
        rows.push(next);
      }
      return this;
    },
    table() {
      if (buildings.size > 1) {
        // Which building an element is in: worth a column only when there are several.
        const key = column(ATTRIBUTES, BUILDING_COLUMN);
        for (const row of rows) {
          if (row.building) {
            row.values[key] = row.building;
          }
        }
      }
      if (files.size > 1) {
        // Which file, or files, an element is from: worth a column only when there are several.
        const key = column(ATTRIBUTES, FILE_COLUMN);
        for (const row of rows) {
          row.values[key] = [...new Set(row.files)].join(", ");
        }
      }
      // Uppslag (lookup.js): each lookup that is on, in its order, its columns first in the table.
      (lookups ?? []).forEach((lookup, at) => {
        if (lookup?.enabled === false) {
          return;
        }
        if (lookup?.builtin === "bip") {
          addBipColumns(column, columns, rows, lookup, at);
        } else if (lookup) {
          addLookupColumns(column, columns, rows, lookup, at);
        }
      });
      // The two a table shows only when they are chosen, after the element's own attributes.
      const id = column(ATTRIBUTES, ID_COLUMN, "id");
      const count = column(ATTRIBUTES, COUNT_COLUMN, "count");
      columns.get(id).opt = true;
      columns.get(count).opt = true;
      for (const row of rows) {
        if (row.guid !== null && row.guid !== undefined && row.guid !== "") {
          row.values[id] = String(row.guid);
        }
        row.values[count] = 1;
      }
      const lead = [CLASS_COLUMN, "Name", TYPE_COLUMN, "ObjectType", "Tag", BUILDING_COLUMN, STOREY_COLUMN, FILE_COLUMN];
      const rank = (c) => {
        // What a lookup said a value means stands first of all (user, 2026-11-16).
        if (c.kind === "bip" || c.kind === "lookup") {
          return -1;
        }
        if (c.group !== ATTRIBUTES) {
          // The sets a quantity take-off starts from first (SET_ORDER), the others after them by name.
          const at = SET_ORDER.findIndex((test) => test(c));
          return lead.length + 2 + (at < 0 ? SET_ORDER.length : at);
        }
        if (c.opt) {
          return lead.length + 1;
        }
        const at = lead.indexOf(c.name);
        return at < 0 ? lead.length : at;
      };
      const looked = (c) => c.kind === "bip" || c.kind === "lookup";
      const ordered = [...columns.values()].sort((a, b) =>
        rank(a) - rank(b)
        // The lookups' columns in the lookups' order, and each lookup's as it lists them (Kategori before Underkategori).
        || (looked(a) && looked(b) ? a.order - b.order : 0)
        || a.group.localeCompare(b.group, "sv")
        || a.name.localeCompare(b.name, "sv"));
      return { columns: ordered, rows };
    },
  };
}

/**
 * The order of the sets in a table: a quantity take-off starts from the
 * project's own properties (Pset BIP), what BIP says they mean, the quantities
 * and the materials (user, 2026-11-15: "utgå från Pset BIP och sen
 * BaseQuantities samt se Materials"). Every other set comes after, by name.
 */
const SET_ORDER = [
  (c) => /^BIP$/i.test(c.group),
  (c) => /^BaseQuantities$/i.test(c.group),
  (c) => c.kind === "material",
];

/** The BIP list, read once and only for a table that has a BSABe column. */
let bipIndexCache = null;

/**
 * The column a lookup reads its keys from: the one it names (`modelKey`), or
 * - where it names none, as bipkoder.se does to begin with - the BSABe column
 * (bip.js bipSource). Null where the table has no such column.
 */
function keyColumnOf(columns, lookup) {
  if (lookup.modelKey) {
    return columns.has(lookup.modelKey) ? lookup.modelKey : null;
  }
  return bipSource([...columns.values()])?.bsabe ?? null;
}

/**
 * Kategori, Underkategori, Disciplin and Typbeteckning from bipkoder.se for
 * every row with a code in the lookup's key column, BSABe to begin with (bip.js
 * says how a code is looked up: the TypeID picks among a code's types). Those
 * the lookup chose (`columns`, by name), of their own kind ("bip"): no IFC holds
 * them, so an export writes them as it writes the file a row is from, and a
 * mall cannot ask for them. A column no row has a value in is not added.
 * `at`: the lookup's place among the lookups, which orders the columns.
 */
function addBipColumns(column, columns, rows, lookup = {}, at = 0) {
  const key = keyColumnOf(columns, lookup);
  if (!key) {
    return;
  }
  const typeId = bipSource([...columns.values()])?.typeId ?? null;
  bipIndexCache ??= bipIndex();
  const found = rows.map((row) => {
    const code = row.values[key];
    return code === undefined ? null : classify(bipIndexCache, code, typeId ? row.values[typeId] : "");
  });
  const chosen = new Set(lookup.columns ?? BIP_COLUMNS.map((c) => c.name));
  BIP_COLUMNS.forEach(({ name, field }, order) => {
    if (!chosen.has(name) || !found.some((one) => one?.[field])) {
      return;
    }
    const made = column(BIP_GROUP, name, "bip");
    columns.get(made).order = at * 1000 + order;
    rows.forEach((row, i) => {
      if (found[i]?.[field]) {
        row.values[made] = found[i][field];
      }
    });
  });
}

/**
 * A lookup the person opened (lookup.js), for every row with a value in its
 * key column: the columns it chose, named as its headers and grouped under its
 * name, of the kind "lookup" (no IFC holds them either). A column no row has a
 * value in is not added.
 */
function addLookupColumns(column, columns, rows, lookup, at = 0) {
  const key = keyColumnOf(columns, lookup);
  if (!key || !Array.isArray(lookup.headers)) {
    return;
  }
  const found = rows.map((row) => (row.values[key] === undefined ? null : lookupRow(lookup, row.values[key])));
  (lookup.columns ?? []).forEach((index, order) => {
    const header = lookup.headers[index];
    if (!header || index === lookup.keyColumn || !found.some((one) => one?.[index])) {
      return;
    }
    const made = column(lookup.name, header, "lookup");
    columns.get(made).order = at * 1000 + order;
    rows.forEach((row, i) => {
      if (found[i]?.[index]) {
        row.values[made] = found[i][index];
      }
    });
  });
}

/** The table of `items`, all at once (`tableBuilder`). */
export function buildTable(items, options) {
  return tableBuilder(options).add(items).table();
}

/**
 * How a table of every class starts out, before the person has arranged it:
 * `{ hiddenColumns, groupBy, sort }`, as the table keeps a layout. Grouped on
 * the class, which is the overview of a building. And without the columns
 * that fewer than half of its rows have a value in: each class brings its own
 * attributes, properties and quantities, and all of them side by side are
 * hundreds of columns. What says which element it is and where it stands is
 * shown whatever the count. Every column is still there to be shown (the
 * gear).
 */
export function wholeLayout(columns, rows) {
  const always = new Set([CLASS_COLUMN, "Name", TYPE_COLUMN, BUILDING_COLUMN, STOREY_COLUMN, FILE_COLUMN]);
  const filled = new Map();
  for (const row of rows) {
    for (const key of Object.keys(row.values)) {
      filled.set(key, (filled.get(key) ?? 0) + 1);
    }
  }
  const classKey = columnKey(ATTRIBUTES, CLASS_COLUMN);
  return {
    hiddenColumns: columns
      // (What is shown only when chosen is no part of how a table starts out: table.js keeps those apart.)
      .filter((c) => !c.opt && !(c.group === ATTRIBUTES && always.has(c.name)) && (filled.get(c.key) ?? 0) * 2 < rows.length)
      .map((c) => c.key),
    groupBy: columns.some((c) => c.key === classKey) ? [classKey] : [],
    sort: null,
  };
}

/** A cell as the table shows it: a number in Swedish form with at most two decimals. */
export function formatCell(value) {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "number") {
    return value.toLocaleString("sv-SE", { maximumFractionDigits: 2 });
  }
  return String(value);
}

/** The columns that get sums: a summable name, and a number in at least one row; and the count, which is a sum of ones. */
export function summedColumns(columns, rows) {
  return new Set(columns
    .filter((c) => c.kind === "count"
      || (c.group !== ATTRIBUTES && SUMMABLE.test(c.name) && rows.some((r) => typeof r.values[c.key] === "number")))
    .map((c) => c.key));
}

/** The columns where every value there is is a number: drawn right-aligned. */
export function numericColumns(columns, rows) {
  return new Set(columns
    .filter((c) => {
      let any = false;
      for (const r of rows) {
        const v = r.values[c.key];
        if (v === undefined) {
          continue;
        }
        if (typeof v !== "number") {
          return false;
        }
        any = true;
      }
      return any;
    })
    .map((c) => c.key));
}

/**
 * A text cut into what it is ordered by: lower case, with the Swedish letters
 * put after z in their own order (the three signs after z in ASCII stand for
 * them), and its runs of digits apart, so that "D9" comes before "D10".
 * Remembered: a sort asks for the same text many times.
 */
const SWEDISH = { "å": "{", "ä": "|", "ö": "}" };
const textKeys = new Map();
function textKey(text) {
  let key = textKeys.get(text);
  if (!key) {
    if (textKeys.size > 100000) {
      textKeys.clear();
    }
    key = text.toLowerCase().replace(/[åäö]/g, (letter) => SWEDISH[letter]).split(/([0-9]+)/);
    textKeys.set(text, key);
  }
  return key;
}

/** Two runs of digits as the numbers they are, however long. */
function compareDigits(a, b) {
  const x = a.replace(/^0+/, "");
  const y = b.replace(/^0+/, "");
  return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);
}

function compareText(a, b) {
  const x = textKey(a);
  const y = textKey(b);
  const shared = Math.min(x.length, y.length);
  for (let i = 0; i < shared; i++) {
    if (x[i] === y[i]) {
      continue;
    }
    // The pieces alternate: text, digits, text. The same place holds the same kind in both.
    const order = i % 2 === 1 ? compareDigits(x[i], y[i]) : x[i] < y[i] ? -1 : 1;
    if (order !== 0) {
      return order;
    }
  }
  return x.length - y.length || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The one order of values, for the table on screen and for the table written
 * out, and the order tools/table_from_mall.py gives the same table made from an
 * IFC: a number before a text, numbers by size, texts as people read them
 * (case apart, digits as numbers, å ä ö last), and nothing at all last.
 *
 * Written out here and not left to the browser's collation: the script that
 * makes the table again is Python, and must put every row where this does.
 */
export function compareValues(a, b) {
  const kind = (value) => (value === null || value === undefined || value === "" ? 2 : typeof value === "number" ? 0 : 1);
  const ka = kind(a);
  const kb = kind(b);
  if (ka !== kb) {
    return ka - kb;
  }
  return ka === 0 ? a - b : ka === 1 ? compareText(String(a), String(b)) : 0;
}

/** `sort`: `{ column, desc }` or null. Rows without a value come last either way. */
export function sortRows(rows, sort) {
  if (!sort) {
    return rows;
  }
  const sign = sort.desc ? -1 : 1;
  const empty = (r) => (r.values[sort.column] === undefined ? 1 : 0);
  return [...rows].sort((x, y) =>
    empty(x) - empty(y) || sign * compareValues(x.values[sort.column], y.values[sort.column]));
}

/** The rows where the shown cells together hold every word of `query`. */
export function filterRows(rows, columns, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return rows;
  }
  return rows.filter((r) => {
    // A number as the table shows it and as it is typed: "2 300" is found by 2300.
    const text = columns.map((c) => {
      const value = r.values[c.key];
      return typeof value === "number" ? `${formatCell(value)}${SEP}${value}` : formatCell(value);
    }).join(SEP).toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export function sumsOf(rows, summed) {
  const sums = {};
  for (const key of summed) {
    let total = 0;
    for (const r of rows) {
      if (typeof r.values[key] === "number") {
        total += r.values[key];
      }
    }
    sums[key] = total;
  }
  return sums;
}

/**
 * `rows` nested by the values of the columns `by`, in order: each group
 * `{ key, column, value, depth, guids, sums, groups, rows }`. The groups follow
 * `sort` when it can order them - a summed column by the group's sum, the
 * grouped column by its value - else they go by value; the group without a
 * value is last either way. The rows keep the order they come in.
 */
export function groupRows(rows, by, summed, sort = null, depth = 0, parent = "") {
  const column = by[depth];
  if (!column) {
    return [];
  }
  const buckets = new Map();
  for (const r of rows) {
    const value = formatCell(r.values[column]);
    const list = buckets.get(value);
    if (list) {
      list.push(r);
    } else {
      buckets.set(value, [r]);
    }
  }
  const groups = [...buckets].map(([value, members]) => {
    const key = `${parent}${LEVEL}${value}`;
    return {
      key,
      column,
      value,
      // What the groups are ordered by: the value itself. As it is shown, 950 would come after 2 300.
      raw: members[0].values[column],
      depth,
      guids: members.map((r) => r.guid),
      sums: sumsOf(members, summed),
      groups: groupRows(members, by, summed, sort, depth + 1, key),
      rows: members,
    };
  });
  const empty = (g) => (g.value === "" ? 1 : 0);
  const sign = sort?.desc ? -1 : 1;
  if (sort && summed.has(sort.column)) {
    return groups.sort((a, b) =>
      empty(a) - empty(b) || sign * (a.sums[sort.column] - b.sums[sort.column]) || compareValues(a.raw, b.raw));
  }
  if (sort?.column === column) {
    return groups.sort((a, b) => empty(a) - empty(b) || sign * compareValues(a.raw, b.raw));
  }
  return groups.sort((a, b) => empty(a) - empty(b) || compareValues(a.raw, b.raw));
}

/** Every group key in the tree, for "expand all". */
export function allGroupKeys(groups) {
  return groups.flatMap((g) => [g.key, ...allGroupKeys(g.groups)]);
}

/** The keys of the groups that hold the row `guid`, outermost first. */
export function groupPath(groups, guid) {
  for (const g of groups) {
    if (g.guids.includes(guid)) {
      return [g.key, ...groupPath(g.groups, guid)];
    }
  }
  return [];
}

/**
 * The rows in the order the table lists them: group by group when it is
 * grouped, whether a group is open or not. For writing the table out.
 */
export function rowsInOrder(rows, groups) {
  if (groups.length === 0) {
    return rows;
  }
  const out = [];
  const walk = (list) => {
    for (const group of list) {
      if (group.groups.length > 0) {
        walk(group.groups);
      } else {
        out.push(...group.rows);
      }
    }
  };
  walk(groups);
  return out;
}

/**
 * The innermost groups of `groups` (groupRows), in the order the tree lists
 * them: one each of every combination of the values grouped on. These are
 * the rows of a take-off, as Solibri merges them.
 */
export function innermostGroups(groups) {
  return groups.flatMap((g) => (g.groups.length > 0 ? innermostGroups(g.groups) : [g]));
}

/**
 * What a table grouped as a take-off draws: one merged row per innermost
 * group (`{ kind: "group", group, depth: 0 }`), the elements under it while its
 * key is in `expanded`. Sorted on a summed column, the merged rows are sorted
 * by their sums across the whole table; on any other column they keep the
 * tree's order, which sorts on the grouped values.
 */
export function mergedList(groups, expanded, sort = null, summed = new Set()) {
  let merged = innermostGroups(groups);
  if (sort && summed.has(sort.column)) {
    const sign = sort.desc ? -1 : 1;
    merged = [...merged].sort((a, b) => sign * ((a.sums[sort.column] ?? 0) - (b.sums[sort.column] ?? 0)));
  }
  const out = [];
  for (const group of merged) {
    out.push({ kind: "group", group, depth: 0 });
    if (expanded.has(group.key)) {
      for (const row of group.rows) {
        out.push({ kind: "row", row, depth: 1 });
      }
    }
  }
  return out;
}

/**
 * The different values `rows` hold in the column `key`, each once (as it is
 * shown), in order, without the empty: what a merged row shows in a column
 * that is neither grouped on nor summed - all its values in one cell.
 */
export function distinctOf(rows, key) {
  const seen = new Map();
  for (const row of rows) {
    const value = row.values[key];
    const text = formatCell(value);
    if (text !== "" && !seen.has(text)) {
      seen.set(text, value);
    }
  }
  return [...seen.values()].sort(compareValues);
}

/**
 * What the table draws, top to bottom: `{ kind: "group", group }` and
 * `{ kind: "row", row, depth }`, a group's content only while its key is in
 * `expanded`. Without groups, the rows.
 */
export function displayList(rows, groups, expanded) {
  if (groups.length === 0) {
    return rows.map((row) => ({ kind: "row", row, depth: 0 }));
  }
  const out = [];
  const walk = (list) => {
    for (const group of list) {
      out.push({ kind: "group", group });
      if (!expanded.has(group.key)) {
        continue;
      }
      if (group.groups.length > 0) {
        walk(group.groups);
      } else {
        for (const row of group.rows) {
          out.push({ kind: "row", row, depth: group.depth + 1 });
        }
      }
    }
  };
  walk(groups);
  return out;
}
