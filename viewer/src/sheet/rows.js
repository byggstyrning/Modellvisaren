/**
 * The arithmetic of the element table: the elements of one IFC class as rows,
 * their attributes and properties as columns, and the grouping, sorting,
 * searching and summing the table draws.
 *
 * Pure: no DOM, no viewer. Its input is the viewer's Items (engine/props.js
 * `describe`, through `viewer.readClass`), so the table shows the same values
 * the properties pane does, and test/rows.test.mjs asserts on it with
 * hand-written items. The grouping is the portal's Rumsdata table's
 * (operan-pulse-portal, src/lib/rumsdata/group-rooms.ts), for any class.
 */

/** The column group the element's own attributes are listed under. */
export const ATTRIBUTES = "Attribut";

/**
 * The two columns of that group that are not attributes of the element: the
 * name of its type, and - with several files open - the file it is from.
 */
export const TYPE_COLUMN = "Typ";
export const FILE_COLUMN = "Modell";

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
 */
export function buildTable(items) {
  const columns = new Map();
  const column = (group, name) => {
    const key = columnKey(group, name);
    if (!columns.has(key)) {
      columns.set(key, { key, group, name });
    }
    return key;
  };
  const rows = [];
  const files = new Set(items.map((item) => item.file));
  /** The rows so far, by GlobalId: the same element from another file joins its row. */
  const known = new Map();
  for (const item of items) {
    const values = {};
    for (const { name, value, number } of item.attributes ?? []) {
      if (!DROP.has(name) && value !== "") {
        values[column(ATTRIBUTES, name)] = number ? Number(value) : value;
      }
    }
    if (item.type) {
      values[column(ATTRIBUTES, TYPE_COLUMN)] = item.type;
    }
    for (const origin of ["type", "instance"]) {
      for (const group of item.groups ?? []) {
        if (group.origin !== origin) {
          continue;
        }
        for (const { name, value, number } of group.properties) {
          if (value === "") {
            continue;
          }
          values[column(group.name, name)] = number ? Number(value) : value;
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
      row.models.push(item.model);
      row.files.push(item.file);
      continue;
    }
    const next = {
      guid: item.guid, model: item.model, models: [item.model], file: item.file, files: [item.file],
      elementId: elementIdOf(item), values,
    };
    known.set(item.guid, next);
    rows.push(next);
  }
  if (files.size > 1) {
    // Which file, or files, an element is from: worth a column only when there are several.
    const key = column(ATTRIBUTES, FILE_COLUMN);
    for (const row of rows) {
      row.values[key] = [...new Set(row.files)].join(", ");
    }
  }
  const lead = ["Name", TYPE_COLUMN, "ObjectType", "Tag", FILE_COLUMN];
  const rank = (c) => {
    if (c.group !== ATTRIBUTES) {
      return lead.length + 1;
    }
    const at = lead.indexOf(c.name);
    return at < 0 ? lead.length : at;
  };
  const ordered = [...columns.values()].sort((a, b) =>
    rank(a) - rank(b) || a.group.localeCompare(b.group, "sv") || a.name.localeCompare(b.name, "sv"));
  return { columns: ordered, rows };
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

/** The columns that get sums: a summable name, and a number in at least one row. */
export function summedColumns(columns, rows) {
  return new Set(columns
    .filter((c) => c.group !== ATTRIBUTES && SUMMABLE.test(c.name) && rows.some((r) => typeof r.values[c.key] === "number"))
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

function compareValues(a, b) {
  const emptyA = a === null || a === undefined || a === "";
  const emptyB = b === null || b === undefined || b === "";
  if (emptyA || emptyB) {
    return emptyA ? (emptyB ? 0 : 1) : -1;
  }
  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }
  return String(a).localeCompare(String(b), "sv", { numeric: true });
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
      empty(a) - empty(b) || sign * (a.sums[sort.column] - b.sums[sort.column]) || compareValues(a.value, b.value));
  }
  if (sort?.column === column) {
    return groups.sort((a, b) => empty(a) - empty(b) || sign * compareValues(a.value, b.value));
  }
  return groups.sort((a, b) => empty(a) - empty(b) || compareValues(a.value, b.value));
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
