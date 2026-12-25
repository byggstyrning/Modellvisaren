/**
 * The element table in IfcCSV's terms.
 *
 * IfcCSV (IfcOpenShell, https://docs.ifcopenshell.org/ifccsv.html) makes a
 * spreadsheet straight from an IFC file: a QUERY says which elements, each
 * column is an ATTRIBUTE, a path into the element (`Name`, `type.Name`,
 * `Pset_WallCommon.FireRating`), and each column can be grouped on or summed.
 * This module says the table that way: its DESIGN (`designOf`) is the table as
 * the person has set it up - the columns shown, what it is grouped on - as a
 * type and a name for every column, and `tableOf` is the rows that design
 * gives. The design, written out without the rows, is the mall (mall.js): from
 * it the same table is made again from an IFC, in a pipeline, without this app
 * (tools/table_from_mall.py; docs/BESLUT.md 25).
 *
 * Pure: no DOM, no viewer. The spellings of names are not taken from the
 * manual: each was put to the real IfcCSV (tools/check_ifccsv.py runs them
 * through ifcopenshell's selector), and test/ifccsv.test.mjs holds them still.
 * The same script holds `tableOf` and tools/table_from_mall.py to one another:
 * what is said here about grouping and order is said there again, in Python.
 */

import {
  ATTRIBUTES, BUILDING_COLUMN, CLASS_COLUMN, FILE_COLUMN, STOREY_COLUMN, TYPE_COLUMN, compareValues, numericColumns, summedColumns,
} from "./rows.js";
import { formatterOf } from "./format.js";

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
 * (the name of its type), "class" (its IFC class), "storey" or "building"
 * (the name of the one it stands in) or "set" (a property or a quantity, on
 * the element or on its type); `attribute` is then IfcCSV's path to it.
 * `type`, `class`, `storey` and `building` are IfcCSV's own words: put to the
 * real one, `class` gave IfcWallStandardCase, `storey.Name` Plan 13 and
 * `building.Name` Hus 2 for a wall of an SBUF export. Two kinds of column
 * IfcCSV cannot give, and `attribute` is null: "file" (the file a row is from,
 * which no IFC says of itself) and "unreadable" (a property named `id`: IfcCSV
 * keeps the set's own id under that name and throws the property away), and
 * "bip" (a BIP category, looked up from the element's BSABe code by the table
 * itself, bip.js: no IFC holds it).
 *
 * `attributes`: the names of the attribute columns of the table, so that a set
 * of the same name is not mistaken for one.
 */
export function attributeOf(column, attributes = new Set()) {
  if (column.kind === "bip") {
    return { attribute: null, from: "bip" };
  }
  if (column.kind === "lookup") {
    // A value looked up in a table the person opened (lookup.js, BSAB's benämning): no IFC holds it either.
    return { attribute: null, from: "lookup" };
  }
  if (column.kind === "check") {
    // What the model check found (check.js): the rules an element fails, which no IFC holds.
    return { attribute: null, from: "check" };
  }
  if (column.kind === "mall") {
    // A column a mall named that is no column of the model's own (selector.js): its path, as the mall wrote it.
    return { attribute: column.attribute, from: "mall" };
  }
  if (column.group === ATTRIBUTES) {
    if (column.name === TYPE_COLUMN) {
      return { attribute: "type.Name", from: "type" };
    }
    if (column.name === CLASS_COLUMN) {
      return { attribute: "class", from: "class" };
    }
    if (column.name === STOREY_COLUMN) {
      return { attribute: "storey.Name", from: "storey" };
    }
    if (column.name === BUILDING_COLUMN) {
      return { attribute: "building.Name", from: "building" };
    }
    if (column.name === FILE_COLUMN) {
      return { attribute: null, from: "file" };
    }
    if (column.kind === "count") {
      // Antal: no attribute of an element, but the template's COUNT; its name there is only its heading.
      return { attribute: null, from: "count" };
    }
    return { attribute: column.name, from: "attribute" };
  }
  if (column.kind === "material") {
    // IfcCSV's own word: the names of the element's materials, a layer set's layer by layer, joined as the table joins them.
    return { attribute: "materials.Name", from: "material" };
  }
  if (column.kind === "classification" || column.kind === "group") {
    // IfcCSV gives an element's classifications as one list across every system, not a system a column.
    return { attribute: null, from: column.kind };
  }
  if (column.kind === "complex") {
    // A quantity made of others (IFC4: a wall's layer and its width). IfcCSV's value for it is a dump of its
    // insides ({'id': 41486, 'type': 'IfcPhysicalComplexQuantity', ...}), which is no value of a table.
    return { attribute: null, from: "complex" };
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
 * A table of SEVERAL classes, the whole building, names them (`classes`):
 * `IfcDoor, IfcWindow` is every door and every window (put to the real one:
 * 171 + 198 = 369), each class with the classes under it. Not `IfcElement` or
 * `IfcProduct`, which would be shorter and fit any model: of an SBUF export's
 * 7 784 IfcProduct, 1 030 are openings and 683 ports, which no table of a
 * building lists, and its 304 rooms are no IfcElement.
 *
 * NOT said, because the query cannot say it: the table lists what is drawn,
 * IfcCSV every element of the class. An element without a shape is in IfcCSV's
 * table and not in the app's (four IfcCovering of 2 113 in one real file, each
 * with a shape definition that holds no shape, so `Representation != NULL`
 * does not tell them apart).
 */
export function queryOf(name, { subclassed = false, classes = null, without = null } = {}) {
  // The grammar wants `Ifc` in that case; the class after it is found whatever its case.
  const spelled = (cls) => (/^Ifc\w+$/.test(cls) ? cls : `Ifc${String(cls).replace(/^ifc/i, "")}`);
  const cls = spelled(name);
  const which = classes?.length > 0
    // In the order of their names: the same classes are the same query, whichever has the most elements.
    ? [...new Set(classes.map(spelled))].sort().join(", ")
    : subclassed ? `${cls}, query:class=${cls}` : cls;
  // What the table leaves out (exclusionOf), each a facet more: every facet after the classes narrows them all.
  return [which, ...(without?.conditions ?? []).map((c) => c.facet), ...(without?.guids ?? []).map((guid) => `! ${guid}`)].join(", ");
}

/** A GlobalId as the query's grammar knows one. */
const GLOBAL_ID = /^[0-3][a-zA-Z0-9_$]{21}$/;

/**
 * A value a facet can be told to leave out and be trusted to: text, and not
 * text that reads as something else. Put to the real one, `!= "TRUE"` left a
 * property that is true where it was (the element's value is no text), and
 * inside the quotes a quote or a backslash is the grammar's own.
 */
const sayable = (value) => typeof value === "string" && value !== "" && value.length <= 400
  && !/["\\\r\n]/.test(value) && !/^\s*([+-]?[\d.,]+|true|false|null)\s*$/i.test(value);

/**
 * The facet that leaves out every element whose `column` is `value`, or null
 * where the query has no trustworthy way to say it. Put to the real one on an
 * SBUF export: `Name != "x"` (an attribute), `query:"storey.Name" != "Plan 11"`
 * (171 doors, 140 left) and `Pset_WallCommon.IsExternal != TRUE` (a property).
 * The path after `query:` IN QUOTES: bare, its dot ends the key, and the facet
 * then leaves out nothing and says nothing.
 */
function facetWithout(column, value, attributes) {
  if (!sayable(value)) {
    return null;
  }
  const { attribute, from } = attributeOf(column, attributes);
  if (from === "attribute" && /^[A-Z]\w+$/.test(attribute)) {
    return `${attribute} != "${value}"`;
  }
  if (from === "type" || from === "storey" || from === "building" || (from === "mall" && !/["\\\r\n]/.test(attribute))) {
    return `query:"${attribute}" != "${value}"`;
  }
  if (from === "set") {
    // A facet's names are read by the query's grammar, which also ends a bare name at , > < * and !
    // (selector.js): such a name is quoted there, as nowhere in a column's path.
    return `${facetKeyOf(column.group, attributes)}.${facetKeyOf(column.name)} != "${value}"`;
  }
  return null;
}

/** A set's or a property's name in a facet: as in a path (keyOf), but in quotes where the query's grammar ends a bare one. */
function facetKeyOf(name, attributes = null) {
  const key = attributes ? keyOf(name, attributes.has(name) || ROOT_ATTRIBUTES.includes(name)) : keyOf(name);
  return /[,><*!]/.test(key) && !key.startsWith("/") && !key.startsWith('"') ? `"${name.replace(/"/g, '\\"')}"` : key;
}

/**
 * What a table that leaves rows out (the eye: `hidden`, a set of GlobalIds) is
 * to the query, so that the mall gives the same table again:
 * `{ classes, conditions: [{ column, value, facet }], guids }`.
 *
 *   classes      of a table of several classes, those that are still in it: a class with every row
 *                hidden is not asked for at all
 *   conditions   a value of a column the table is grouped on, with every row of it hidden: the query
 *                leaves that value out (`query:"type.Name" != "D9/21"`), in this model and in any other
 *   guids        every other hidden row, by its GlobalId (`! 0UzbBx4f59PhCb2U_Q_csg`): exact, and of
 *                this model alone
 *
 * `rows` are the table's rows, the hidden ones among them; `classes` the names
 * of a table of several classes, as the schema writes them.
 */
export function exclusionOf({ rows, hidden, groupColumns = [], columns = [], classes = null }) {
  const isHidden = (row) => row.guid !== null && row.guid !== undefined && hidden.has(row.guid);
  let rest = rows.filter(isHidden);
  let listed = rows;
  let kept = classes;
  if (classes?.length > 0 && rest.length > 0) {
    const out = new Set();
    for (const cls of classes) {
      const of = rows.filter((row) => String(row.category ?? "").toUpperCase() === cls.toUpperCase());
      if (of.length > 0 && of.every(isHidden)) {
        out.add(cls);
      }
    }
    // A query of no class is no query: with every class hidden they all stay, and the rows go one by one.
    if (out.size > 0 && out.size < classes.length) {
      kept = classes.filter((cls) => !out.has(cls));
      const gone = (row) => out.has(classes.find((cls) => cls.toUpperCase() === String(row.category ?? "").toUpperCase()));
      rest = rest.filter((row) => !gone(row));
      listed = listed.filter((row) => !gone(row));
    }
  }
  const attributes = new Set([...columns, ...groupColumns].filter((c) => c.group === ATTRIBUTES).map((c) => c.name));
  const conditions = [];
  for (const column of groupColumns) {
    if (rest.length === 0) {
      break;
    }
    const values = [...new Set(rest.map((row) => row.values[column.key]))].filter(sayable).sort(compareValues);
    for (const value of values) {
      const facet = facetWithout(column, value, attributes);
      if (facet && listed.filter((row) => row.values[column.key] === value).every(isHidden)) {
        conditions.push({ column, value, facet });
        rest = rest.filter((row) => row.values[column.key] !== value);
        listed = listed.filter((row) => row.values[column.key] !== value);
      }
    }
  }
  const guids = [...new Set(rest.map((row) => String(row.guid)))].filter((guid) => GLOBAL_ID.test(guid)).sort();
  return { classes: kept, conditions, guids };
}

/**
 * What a column is to a grouped table: IfcCSV's own words for it, and COUNT.
 * COUNT is not IfcCSV's: it is the word of the template the mall follows
 * (mall.js) for "how many the group holds", and the column's name is then only
 * its heading (st).
 */
export const TYPES = ["GROUP", "SUM", "AVERAGE", "MIN", "MAX", "CONCAT", "VARIES", "COUNT"];

/**
 * The table's design: the table as the person has set it up, as the mall's
 * template says a table. `{ columns }`, each `{ type, name, attribute, from, column }`:
 * `name` is the column's IfcCSV attribute and its heading at once, `type` what
 * the column is to a group (one of TYPES).
 *
 *   columns        the columns the table shows, in their order
 *   groupColumns   the columns it is grouped on, outermost first (one may be hidden)
 *   rows           the rows it lists: they say which columns hold numbers, and which the table sums
 *   count          the heading of the column that says how many a group holds (st)
 *
 * GROUPED, a row is a group, which is what IfcCSV's grouping makes and what
 * the table shows with its groups closed: the columns it is grouped on
 * (GROUP), then the other columns shown - SUM where the table sums (a length,
 * an area, a volume), MAX for any other column of numbers, CONCAT (the group's
 * values, each once) for the rest, and COUNT, how many the group holds, for
 * the table's column Antal where it is shown.
 * MAX only where every group of the table has a number to take the greatest
 * of: IfcCSV's own MAX stops on a group without one (`max()` of nothing, seen
 * on a real table), and a mall is not to stop the pipeline on the very model
 * it was set up with. Such a column is CONCAT.
 *
 * A column in which EVERY ELEMENT HAS A VALUE OF ITS OWN - a name, a Tag - is
 * not in a grouped table at all: gathered, it is every element's value in one
 * cell (the names of 2 109 coverings outgrew what an Excel cell holds), and
 * the one word that said "these differ", VARIES, is not the pipeline's. It
 * stays where no group holds more than one of its values: then a cell is one
 * element's, as in a table of elements.
 *
 * NOT GROUPED, a row is an element: the columns shown, every one of them
 * GROUP (Antal: COUNT). With the GlobalId among them each element is a group
 * of its own, which is how a table of elements is said in a template that is
 * about groups, and in that template's own words alone: what the pipeline
 * that reads it makes of a column without a type is not known. WITHOUT the
 * GlobalId the template says something else than the table: what reads it
 * makes one row of the elements that are alike in every column, while the
 * table written out here stays a row an element (`grouped` false, `tableOf`).
 *
 * ONLY THE COLUMNS SHOWN (user, 2026-11-11): until 1.0.48 the GlobalId was
 * added to a table of elements and the count to a grouped one, shown or not.
 * Both are columns of the table now (rows.js ID_COLUMN, COUNT_COLUMN), chosen
 * with the gear like any other, and written out when they are.
 *
 * The rows are always ordered by their cells from the left (`tableOf`): the
 * template has no place for an order, and what it cannot say the table
 * written out does not do either.
 *
 * A column IfcCSV cannot give (attributeOf) is in the design last, for the
 * table the app writes; the mall leaves it out.
 *
 * `elementColumns` is what an ELEMENT of a grouped table has to say besides:
 * the columns shown that are left out for having a value each (a name, a Tag,
 * the GlobalId). They are no part of the table of groups; the workbook's rows
 * that fold out under a group have them (`foldedOf`).
 */
/** A cell of the table written out: a number where the model has one, text, or "" for nothing. */
function valueOf(row, column) {
  const value = row.values[column.key];
  return typeof value === "number" ? (Number.isFinite(value) ? value : "") : value === null || value === undefined ? "" : String(value);
}

/** What says which group a row is of: its values in the columns grouped on, each with its kind (1 is not "1"). */
const groupKey = (values) => JSON.stringify(values.flatMap((value) => [typeof value, value]));

export function designOf({ columns, groupColumns = [], rows = [], count = "st", types = {}, formats = {} }) {
  const attributes = new Set([...columns, ...groupColumns].filter((c) => c.group === ATTRIBUTES).map((c) => c.name));
  const spec = (column, type) => {
    const what = attributeOf(column, attributes);
    const format = String(formats?.[column.key] ?? "").trim();
    const extra = format ? { format } : {};
    if (what.from === "count") {
      return { type: "COUNT", name: count, attribute: count, from: "count", column, ...extra };
    }
    return {
      type,
      name: what.attribute ?? (what.from === "file" ? column.name : what.from === "bip" ? `BIP ${column.name}` : what.from === "lookup" ? `${column.group} ${column.name}` : `${column.group} · ${column.name}`),
      attribute: what.attribute,
      from: what.from,
      column,
      ...extra,
    };
  };
  // A MALL'S TYPES (`types`, a column's key -> its word, as the mall wrote it): what a mall opened in the table
  // said a column is to a group is what it stays - its AVERAGE, its MIN, the pipeline's Link, no word at all - and
  // its columns stay in its order, the ones grouped on where they stood. GROUP is what the table is grouped on.
  const given = (c) => (Object.hasOwn(types ?? {}, c.key) && String(types[c.key]).toUpperCase() !== "GROUP" ? String(types[c.key]) : undefined);
  const explicit = Object.keys(types ?? {}).length > 0;
  let specs;
  let elementColumns = [];
  if (explicit) {
    const keys = new Set(groupColumns.map((c) => c.key));
    if (groupColumns.length > 0) {
      const summed = summedColumns(columns, rows);
      const numeric = numericColumns(columns, rows);
      const shownKeys = new Set(columns.map((c) => c.key));
      specs = [
        ...groupColumns.filter((c) => !shownKeys.has(c.key)).map((c) => spec(c, "GROUP")),
        ...columns.map((c) => (keys.has(c.key) ? spec(c, "GROUP")
          : given(c) !== undefined ? spec(c, given(c))
            : spec(c, summed.has(c.key) ? "SUM" : numeric.has(c.key) ? "MAX" : "CONCAT"))),
      ];
    } else {
      specs = columns.map((c) => spec(c, given(c) ?? "GROUP"));
    }
  } else if (groupColumns.length > 0) {
    const keys = new Set(groupColumns.map((c) => c.key));
    const summed = summedColumns(columns, rows);
    const numeric = numericColumns(columns, rows);
    // Which group each row is of, and whether a column has a number in every one of them.
    const groupOf = rows.map((row) => groupKey(groupColumns.map((c) => valueOf(row, c))));
    const groups = new Set(groupOf).size;
    const inEveryGroup = (c) => new Set(groupOf.filter((_, r) => typeof valueOf(rows[r], c) === "number")).size === groups;
    // No two elements share a value of the column, and some group holds more than one of them.
    const aValueEach = (c) => {
      const values = new Set();
      const held = new Map();
      let filled = 0;
      let most = 0;
      rows.forEach((row, r) => {
        const value = valueOf(row, c);
        if (value !== "") {
          filled++;
          values.add(`${typeof value}${value}`);
          const count = (held.get(groupOf[r]) ?? 0) + 1;
          held.set(groupOf[r], count);
          most = Math.max(most, count);
        }
      });
      return values.size === filled && most > 1;
    };
    const typeOf = (c) => (summed.has(c.key) ? "SUM" : numeric.has(c.key) && inEveryGroup(c) ? "MAX" : "CONCAT");
    const others = columns.filter((c) => !keys.has(c.key)).map((c) => spec(c, typeOf(c)));
    const own = (s) => s.type === "CONCAT" && aValueEach(s.column);
    specs = [...groupColumns.map((c) => spec(c, "GROUP")), ...others.filter((s) => !own(s))];
    elementColumns = others.filter(own).map((s) => ({ ...s, type: "" }));
  } else {
    specs = columns.map((c) => spec(c, "GROUP"));
  }
  return {
    columns: [...specs.filter((s) => s.attribute !== null), ...specs.filter((s) => s.attribute === null)],
    elementColumns,
    grouped: groupColumns.length > 0,
  };
}

/** A sum or a mean without the noise of adding: twelve digits, as every number of the table has. */
const tidy = (number) => (Number.isInteger(number) ? number : Number(number.toPrecision(12)));

/** One value of a group of rows, as the column's type says, in whatever case the mall wrote it. */
function gather(values, given) {
  const type = String(given ?? "").toUpperCase();
  // From the least up: a sum then comes out the same whatever order the elements are in, to the last digit.
  // The script that makes the table from an IFC meets them in another order, and its file is to be this one.
  const numbers = values.filter((v) => typeof v === "number").sort((a, b) => a - b);
  switch (type) {
    case "COUNT":
      return values.length;
    case "SUM":
      return tidy(numbers.reduce((sum, v) => sum + v, 0));
    case "AVERAGE":
      return numbers.length > 0 ? tidy(numbers.reduce((sum, v) => sum + v, 0) / numbers.length) : "";
    case "MIN":
      return numbers.length > 0 ? numbers[0] : "";
    case "MAX":
      return numbers.length > 0 ? numbers[numbers.length - 1] : "";
    case "CONCAT": {
      // Each value once, in the one order of values: IfcCSV's own comes out in another order every run.
      const seen = new Map(values.filter((v) => v !== "").map((v) => [`${typeof v}${v}`, v]));
      return [...seen.values()].sort(compareValues).map(String).join(", ");
    }
    case "VARIES":
      return values.every((v) => v === values[0]) ? values[0] : "Varies";
    default:
      // GROUP: the value the rows share. No type, or a word that is not one of these, is nothing a design
      // of `designOf` holds; a mall changed by hand can, and the script then takes the first element's.
      return values[0];
  }
}

/**
 * The rows a design gives, from the table's rows: `{ headers, rows }`, each
 * row a list of cells - a number where the model has one, text, or "" for
 * nothing. tools/table_from_mall.py gives the same rows from an IFC.
 *
 * Grouped when any column has a type of TYPES: the rows that agree in every
 * GROUP column are one row. Ordered by their cells from the left, in the one
 * order of values (rows.js `compareValues`), a row without a value last.
 */
/** One cell of an element's row: its value in the column, 1 where the column counts, its GlobalId. */
function cellOf(row, spec) {
  if (spec.from === "count") {
    return 1;
  }
  return valueOf(row, spec.column);
}

/** Lines in the one order of a table written out: by their cells from the left. */
const byCells = (x, y) => {
  for (let at = 0; at < x.length; at++) {
    const order = compareValues(x[at], y[at]);
    if (order !== 0) {
      return order;
    }
  }
  return 0;
};

/**
 * A grouped table with its elements under each group, for a workbook whose
 * groups fold out (xlsx.js `levels`): `{ headers, rows, levels }`. The rows at
 * level 0 are `tableOf`'s, cell for cell and in its order; under each, at level
 * 1, the elements it holds: their own value in every column of the group's (1
 * where it counts), and after those the design's `elementColumns`, which a
 * group's row leaves empty. Elements in the order of their cells too.
 */
/** The word of a type, in capitals: a mall's `sum` is SUM. */
const word = (spec) => String(spec.type ?? "").toUpperCase();

/**
 * The rows in the order the first element of a group is taken in, where any
 * column takes it (no type, or a word that is none of TYPES, such as the
 * pipeline's Link): the least GlobalId first, as tools/table_from_mall.py
 * meets them. Every other type comes out the same in any order.
 */
function inTakingOrder(specs, rows) {
  if (!specs.some((spec) => !TYPES.includes(word(spec)))) {
    return rows;
  }
  const id = (row) => String(row.guid ?? "");
  return [...rows].sort((a, b) => (id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0));
}

/** Each line's cells through the column's format (format.js), after the grouping and the order: as the script does. */
function formatted(specs, lines) {
  specs.forEach((spec, c) => {
    const made = spec.format ? formatterOf(spec.format) : null;
    if (made) {
      for (const line of lines) {
        if (line[c] !== "") {
          line[c] = made.apply(line[c]);
        }
      }
    }
  });
  return lines;
}

export function foldedOf(design, rows) {
  const specs = design.columns;
  const all = [...specs, ...(design.elementColumns ?? [])];
  const groups = new Map();
  for (const row of inTakingOrder(specs, rows)) {
    const line = all.map((spec) => cellOf(row, spec));
    const key = groupKey(line.filter((_, c) => c < specs.length && word(specs[c]) === "GROUP"));
    const members = groups.get(key);
    if (members) {
      members.push(line);
    } else {
      groups.set(key, [line]);
    }
  }
  const blank = all.slice(specs.length).map(() => "");
  const heads = [...groups.values()].map((members) => ({
    line: [...specs.map((spec, c) => gather(members.map((line) => line[c]), spec.type)), ...blank],
    members: members.sort(byCells),
  })).sort((x, y) => byCells(x.line, y.line));
  const out = [];
  const levels = [];
  for (const { line, members } of heads) {
    out.push(line);
    levels.push(0);
    for (const member of members) {
      out.push(member);
      levels.push(1);
    }
  }
  return { headers: all.map((spec) => spec.name), rows: formatted(all, out), levels };
}

export function tableOf(design, rows) {
  const specs = design.columns;
  let lines = inTakingOrder(specs, rows).map((row) => specs.map((spec) => cellOf(row, spec)));

  // A table that is not grouped is a row an element, alike or not. (A design without the word - a mall read
  // back, a test's own - is grouped when its columns have types, which is how the template says it.)
  if (design.grouped ?? specs.some((spec) => TYPES.includes(word(spec)))) {
    const groups = new Map();
    for (const line of lines) {
      const key = groupKey(line.filter((_, c) => word(specs[c]) === "GROUP"));
      const members = groups.get(key);
      if (members) {
        members.push(line);
      } else {
        groups.set(key, [line]);
      }
    }
    lines = [...groups.values()].map((members) => specs.map((spec, c) => gather(members.map((line) => line[c]), spec.type)));
  }

  lines.sort(byCells);
  return { headers: specs.map((spec) => spec.name), rows: formatted(specs, lines) };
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
