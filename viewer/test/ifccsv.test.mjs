import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ATTRIBUTES, BUILDING_COLUMN, CLASS_COLUMN, FILE_COLUMN, STOREY_COLUMN, TYPE_COLUMN, columnKey } from "../src/sheet/rows.js";
import { TYPES, attributeOf, designOf, keyOf, queryOf, tableOf, toCsv } from "../src/sheet/ifccsv.js";

const column = (group, name) => ({ key: columnKey(group, name), group, name });

/**
 * Awkward set and property names, each with the spelling IfcCSV reads it by.
 * The same file is put to the real IfcCSV by tools/check_ifccsv.py: this test
 * holds the code to the file, that script holds the file to IfcCSV.
 */
const NAMES = JSON.parse(readFileSync(new URL("./fixtures/ifccsv-names.json", import.meta.url), "utf8"));

test("every awkward name is spelled the way IfcCSV reads it: as it stands, in quotes, or as a pattern", () => {
  assert.ok(NAMES.length > 60);
  for (const { name, spelled } of NAMES) {
    assert.equal(keyOf(name), spelled, `the name ${JSON.stringify(name)}`);
  }
  // All three ways are in the file, so none of them goes unchecked.
  assert.deepEqual([...new Set(NAMES.map((n) => n.as))].sort(), ["bare", "pattern", "quoted"]);
});

test("a column is an attribute, the type's name, or a property of a set - or something IfcCSV cannot give", () => {
  assert.deepEqual(attributeOf(column(ATTRIBUTES, "Name")), { attribute: "Name", from: "attribute" });
  assert.deepEqual(attributeOf(column(ATTRIBUTES, "OverallHeight")), { attribute: "OverallHeight", from: "attribute" });
  assert.deepEqual(attributeOf(column(ATTRIBUTES, TYPE_COLUMN)), { attribute: "type.Name", from: "type" });
  // What it is and where it stands, in IfcCSV's own words.
  assert.deepEqual(attributeOf(column(ATTRIBUTES, CLASS_COLUMN)), { attribute: "class", from: "class" });
  assert.deepEqual(attributeOf(column(ATTRIBUTES, STOREY_COLUMN)), { attribute: "storey.Name", from: "storey" });
  assert.deepEqual(attributeOf(column(ATTRIBUTES, BUILDING_COLUMN)), { attribute: "building.Name", from: "building" });
  assert.deepEqual(attributeOf(column("Pset_WallCommon", "FireRating")), { attribute: "Pset_WallCommon.FireRating", from: "set" });
  assert.deepEqual(attributeOf(column("BaseQuantities", "GrossArea")), { attribute: "BaseQuantities.GrossArea", from: "set" });
  assert.deepEqual(attributeOf(column("Door_Solid:D10/21 med tröskel", "Panel Operation")),
    { attribute: '"Door_Solid:D10/21 med tröskel"."Panel Operation"', from: "set" });
  assert.deepEqual(attributeOf(column("BIP", "count")), { attribute: "BIP./^count$/", from: "set" });
  // The file a row is from is no part of an IFC; a property named id IfcCSV throws away.
  assert.deepEqual(attributeOf(column(ATTRIBUTES, FILE_COLUMN)), { attribute: null, from: "file" });
  assert.deepEqual(attributeOf(column("BIP", "id")), { attribute: null, from: "unreadable" });
});

test("a set named like an attribute is asked for as a pattern, which is only looked for among the sets", () => {
  assert.equal(attributeOf(column("Name", "X")).attribute, "/^Name$/.X");
  assert.equal(attributeOf(column("Description", "X")).attribute, "/^Description$/.X");
  assert.equal(attributeOf(column("NetArea", "X")).attribute, "NetArea.X");
  assert.equal(attributeOf(column("NetArea", "X"), new Set(["Name", "NetArea"])).attribute, "/^NetArea$/.X");
});

test("the query is the class, and the class alone where the schema has classes under it", () => {
  assert.equal(queryOf("IfcSpace"), "IfcSpace");
  assert.equal(queryOf("IfcWall", { subclassed: true }), "IfcWall, query:class=IfcWall");
  // A class the schema's list does not have keeps its letters; the grammar only needs the Ifc.
  assert.equal(queryOf("IFCWALL"), "IfcWALL");
});

test("the whole building's query names its classes, in the order of their names", () => {
  // Every element of any of them, each with the classes under it: no class is asked for alone.
  assert.equal(queryOf("Alla klasser", { classes: ["IfcWallStandardCase", "IfcDoor", "IfcWall", "IfcDoor"] }), "IfcDoor, IfcWall, IfcWallStandardCase");
  assert.equal(queryOf("Alla klasser", { subclassed: true, classes: ["IfcSpace"] }), "IfcSpace");
  // No classes named: the one class, as before.
  assert.equal(queryOf("IfcWall", { subclassed: true, classes: [] }), "IfcWall, query:class=IfcWall");
  assert.equal(queryOf("IfcWall", { subclassed: true, classes: null }), "IfcWall, query:class=IfcWall");
});

const COLUMNS = [
  column(ATTRIBUTES, "Name"), column(ATTRIBUTES, TYPE_COLUMN), column(ATTRIBUTES, FILE_COLUMN),
  column("BaseQuantities", "GrossArea"), column("Pset X", "Fire Rating"), column("Odd", "id"), column("BaseQuantities", "Width"),
];
const [NAME, TYPE, FILE, AREA, FIRE, ODD, WIDTH] = COLUMNS;
const row = (guid, values) => ({ guid, files: ["a.ifc"], values: Object.fromEntries(values.map(([c, v]) => [c.key, v])) });
const ROWS = [
  row("g1", [[NAME, "Rum 101"], [TYPE, "UT5a"], [FILE, "a.ifc"], [AREA, 13.35], [FIRE, "EI30"], [ODD, "7"], [WIDTH, 1010]]),
  row("g2", [[NAME, "0101"], [FILE, "a.ifc"], [AREA, 0.5], [WIDTH, 900]]),
  row("g3", [[NAME, 'say "hi", twice'], [TYPE, "UT3a"], [FILE, "a.ifc"], [FIRE, "two\r\nlines"], [WIDTH, 1010]]),
  row("g4", [[NAME, "Rum 9"], [TYPE, "UT5a"], [FILE, "a.ifc"], [AREA, 0.1 + 0.2], [FIRE, "EI60"], [WIDTH, 1010]]),
];
/** A design as the mall says it: every column's type over its name. */
const said = (design) => design.columns.map((s) => `${s.type} ${s.name}`);

test("not grouped, the design is a row an element: every column GROUP and the GlobalId last, then what the IFC does not hold", () => {
  const design = designOf({ columns: COLUMNS, rows: ROWS });
  assert.deepEqual(said(design), [
    "GROUP Name", "GROUP type.Name", "GROUP BaseQuantities.GrossArea", 'GROUP "Pset X"."Fire Rating"', "GROUP BaseQuantities.Width", "GROUP GlobalId",
    `GROUP ${FILE_COLUMN}`, "GROUP Odd · id",
  ]);
  assert.deepEqual(design.columns.map((s) => s.from), ["attribute", "type", "set", "set", "set", "id", "file", "unreadable"]);
  // What IfcCSV gives has an attribute, which is the column's name; the rest has none, and the mall leaves it out.
  assert.deepEqual(design.columns.map((s) => s.attribute),
    ["Name", "type.Name", "BaseQuantities.GrossArea", '"Pset X"."Fire Rating"', "BaseQuantities.Width", "GlobalId", null, null]);
  assert.ok(design.columns.every((s) => TYPES.includes(s.type)));
  const table = tableOf(design, ROWS);
  assert.deepEqual(table.headers, ["Name", "type.Name", "BaseQuantities.GrossArea", '"Pset X"."Fire Rating"', "BaseQuantities.Width", "GlobalId", FILE_COLUMN, "Odd · id"]);
  assert.deepEqual(table.rows, [
    // A number is a number, a name of digits is the text it is, and nothing is "". "Rum 9" before "Rum 101": digits as numbers.
    ["0101", "", 0.5, "", 900, "g2", "a.ifc", ""],
    ["Rum 9", "UT5a", 0.1 + 0.2, "EI60", 1010, "g4", "a.ifc", ""],
    ["Rum 101", "UT5a", 13.35, "EI30", 1010, "g1", "a.ifc", "7"],
    ['say "hi", twice', "UT3a", "", "two\r\nlines", 1010, "g3", "a.ifc", ""],
  ]);
});

test("the rows are ordered by their cells from the left, whatever order the table had them in", () => {
  const design = designOf({ columns: [AREA, NAME], rows: ROWS });
  // Numbers by size, and the row without an area last.
  assert.deepEqual(tableOf(design, ROWS).rows.map((r) => r[2]), ["g4", "g2", "g1", "g3"]);
  assert.deepEqual(tableOf(design, [...ROWS].reverse()).rows.map((r) => r[2]), ["g4", "g2", "g1", "g3"]);
  // Two rows alike in the first column are told apart by the next.
  const twins = designOf({ columns: [TYPE, NAME], rows: ROWS });
  assert.deepEqual(tableOf(twins, ROWS).rows.map((r) => r[2]), ["g3", "g4", "g1", "g2"]);
});

/** The rows with a fire rating two of them share: a value that says something of a group. */
const SHARED = ROWS.map((r) => (r.guid === "g3" ? { ...r, values: { ...r.values, [FIRE.key]: "EI30" } } : r));

test("grouped, the design is a row a group: what it is grouped on, the rest gathered, and how many last", () => {
  const design = designOf({ columns: COLUMNS, groupColumns: [TYPE], rows: SHARED });
  assert.deepEqual(said(design), [
    // A sum where the table sums (an area), the greatest of any other number, and of text the group's values.
    // No Name: every element has its own.
    "GROUP type.Name", "SUM BaseQuantities.GrossArea", 'CONCAT "Pset X"."Fire Rating"', "MAX BaseQuantities.Width", "COUNT st",
    `CONCAT ${FILE_COLUMN}`, "CONCAT Odd · id",
  ]);
  assert.deepEqual(design.columns.map((s) => s.from), ["type", "set", "set", "set", "count", "file", "unreadable"]);
  const table = tableOf(design, SHARED);
  assert.deepEqual(table.headers, ["type.Name", "BaseQuantities.GrossArea", '"Pset X"."Fire Rating"', "BaseQuantities.Width", "st", FILE_COLUMN, "Odd · id"]);
  assert.deepEqual(table.rows, [
    ["UT3a", 0, "EI30", 1010, 1, "a.ifc", ""],
    // 13.35 + 0.30000000000000004 is 13.65, not 13.650000000000002; the ratings once each, in the one order of values.
    ["UT5a", 13.65, "EI30, EI60", 1010, 2, "a.ifc", "7"],
    // The elements without a type are a group too, and it is last.
    ["", 0.5, "", 900, 1, "a.ifc", ""],
  ]);
  // The count's heading is the caller's to give.
  assert.equal(designOf({ columns: [NAME], groupColumns: [TYPE], rows: ROWS, count: "count" }).columns.at(-1).name, "count");
});

test("a column of numbers that a whole group lacks is not MAX: IfcCSV's own stops on a group without a number", () => {
  // No width for the one element without a type: its group has none to take the greatest of.
  const rows = ROWS.map((r) => (r.guid === "g2" ? { ...r, values: { ...r.values, [WIDTH.key]: undefined } } : r));
  const design = designOf({ columns: [AREA, WIDTH], groupColumns: [TYPE], rows });
  assert.deepEqual(said(design), ["GROUP type.Name", "SUM BaseQuantities.GrossArea", "CONCAT BaseQuantities.Width", "COUNT st"]);
  // The group's widths, each once, and as text.
  assert.deepEqual(tableOf(design, rows).rows, [["UT3a", 0, "1010", 1], ["UT5a", 13.65, "1010", 2], ["", 0.5, "", 1]]);
  // An element without it inside a group that has it is no matter.
  const some = ROWS.map((r) => (r.guid === "g4" ? { ...r, values: { ...r.values, [WIDTH.key]: undefined } } : r));
  assert.deepEqual(said(designOf({ columns: [WIDTH], groupColumns: [TYPE], rows: some })), ["GROUP type.Name", "MAX BaseQuantities.Width", "COUNT st"]);
});

test("grouped on two columns there is a row for every pair, the outer one first, and a hidden column can be grouped on", () => {
  const design = designOf({ columns: [FIRE, TYPE, AREA], groupColumns: [WIDTH, TYPE], rows: SHARED });
  assert.deepEqual(said(design), ["GROUP BaseQuantities.Width", "GROUP type.Name", 'CONCAT "Pset X"."Fire Rating"', "SUM BaseQuantities.GrossArea", "COUNT st"]);
  assert.deepEqual(tableOf(design, SHARED).rows, [
    [900, "", "", 0.5, 1],
    [1010, "UT3a", "EI30", 0, 1],
    [1010, "UT5a", "EI30, EI60", 13.65, 2],
  ]);
});

test("a column in which every element has a value of its own is not in a grouped table, unless a group is one element", () => {
  // No two names alike, and the type UT5a has two elements: gathered, the column is every name in one cell. The
  // ratings, three for three elements, are the same.
  assert.deepEqual(said(designOf({ columns: [NAME, AREA, FIRE], groupColumns: [TYPE], rows: ROWS })), ["GROUP type.Name", "SUM BaseQuantities.GrossArea", "COUNT st"]);
  // A value two elements share says something of a group: that column stays.
  assert.deepEqual(said(designOf({ columns: [NAME, FIRE], groupColumns: [TYPE], rows: SHARED })), ["GROUP type.Name", 'CONCAT "Pset X"."Fire Rating"', "COUNT st"]);
  // Grouped so that every group is one element, a name is that element's, and stays.
  const ones = designOf({ columns: [NAME], groupColumns: [TYPE, AREA], rows: ROWS });
  assert.deepEqual(said(ones), ["GROUP type.Name", "GROUP BaseQuantities.GrossArea", "CONCAT Name", "COUNT st"]);
  assert.deepEqual(tableOf(ones, ROWS).rows.map((r) => r[2]), ['say "hi", twice', "Rum 9", "Rum 101", "0101"]);
  // And a table of elements has every column shown.
  assert.deepEqual(said(designOf({ columns: [NAME, FIRE], rows: ROWS })), ["GROUP Name", 'GROUP "Pset X"."Fire Rating"', "GROUP GlobalId"]);
});

test("every type means here what tools/table_from_mall.py makes of it", () => {
  // The app writes GROUP, SUM, MAX, CONCAT and COUNT; a mall can be changed by hand to any, and the script follows.
  const design = designOf({ columns: [TYPE, AREA, WIDTH], groupColumns: [TYPE], rows: ROWS });
  const set = (name, type) => {
    design.columns.find((s) => s.name === name).type = type;
  };
  // Typed in by hand before the count, a column the app leaves out of a grouped table: the ratings, and a name.
  design.columns.splice(-1, 0,
    { type: "VARIES", name: '"Pset X"."Fire Rating"', attribute: '"Pset X"."Fire Rating"', from: "set", column: FIRE },
    { type: "", name: "Name", attribute: "Name", from: "attribute", column: NAME });
  set("BaseQuantities.GrossArea", "AVERAGE");
  set("BaseQuantities.Width", "MIN");
  assert.deepEqual(tableOf(design, ROWS).rows, [
    ["UT3a", "", 1010, "two\r\nlines", 'say "hi", twice', 1],
    // The mean of 13.35 and 0.3; ratings that differ; and with no type, the first row's name.
    ["UT5a", 6.825, 1010, "Varies", "Rum 101", 2],
    ["", 0.5, 900, "", "0101", 1],
  ]);
  set("BaseQuantities.GrossArea", "MIN");
  set("BaseQuantities.Width", "MAX");
  assert.deepEqual(tableOf(design, ROWS).rows.map((r) => [r[1], r[2]]), [["", 1010], [0.30000000000000004, 1010], [0.5, 900]]);
  // A design where no column has any of the words is a row an element.
  for (const spec of design.columns) {
    spec.type = spec.type === "COUNT" ? "Antal" : "";
  }
  assert.equal(tableOf(design, ROWS).rows.length, 4);
});

test("the CSV is Python's: a comma, quotes only where a cell needs them, CRLF after every row", () => {
  const design = designOf({ columns: [NAME, TYPE, AREA, FIRE], rows: ROWS });
  const table = tableOf(design, ROWS.slice(0, 3));
  assert.equal(toCsv(table.headers, table.rows), [
    'Name,type.Name,BaseQuantities.GrossArea,"""Pset X"".""Fire Rating""",GlobalId',
    "0101,,0.5,,g2",
    "Rum 101,UT5a,13.35,EI30,g1",
    '"say ""hi"", twice",UT3a,,"two\r\nlines",g3',
    "",
  ].join("\r\n"));
  assert.equal(toCsv(["a", "b"], [["x;y", 1e-7]], ";"), 'a;b\r\n"x;y";1e-7\r\n');
});
