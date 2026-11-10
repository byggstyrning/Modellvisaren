import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ATTRIBUTES, FILE_COLUMN, TYPE_COLUMN, columnKey } from "../src/sheet/rows.js";
import { attributeOf, designOf, keyOf, queryOf, tableOf, toCsv } from "../src/sheet/ifccsv.js";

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
const said = (design) => design.columns.map((s) => [s.attribute ?? s.header, s.group, s.sort === "NONE" ? "" : `${s.sortRank} ${s.sort}`]);

test("ungrouped, the design is a row an element: the GlobalId, each column under its attribute, what the IFC does not hold last", () => {
  const design = designOf({ columns: COLUMNS, rows: ROWS, sort: null });
  assert.equal(design.includeGlobalId, true);
  assert.deepEqual(said(design), [
    // Sorted on nothing, the table is ordered by its first column: a model's own order cannot be made again.
    ["Name", "NONE", "1 ASC"], ["type.Name", "NONE", ""], ["BaseQuantities.GrossArea", "NONE", ""], ['"Pset X"."Fire Rating"', "NONE", ""],
    ["BaseQuantities.Width", "NONE", ""], [FILE_COLUMN, "NONE", ""], ["Odd · id", "NONE", ""],
  ]);
  assert.deepEqual(design.columns.map((s) => s.from), ["attribute", "type", "set", "set", "set", "file", "unreadable"]);
  const table = tableOf(design, ROWS);
  assert.deepEqual(table.headers, ["GlobalId", "Name", "type.Name", "BaseQuantities.GrossArea", '"Pset X"."Fire Rating"', "BaseQuantities.Width", FILE_COLUMN, "Odd · id"]);
  assert.deepEqual(table.rows, [
    // A number is a number, a name of digits is the text it is, and nothing is "". "Rum 9" before "Rum 101": digits as numbers.
    ["g2", "0101", "", 0.5, "", 900, "a.ifc", ""],
    ["g4", "Rum 9", "UT5a", 0.1 + 0.2, "EI60", 1010, "a.ifc", ""],
    ["g1", "Rum 101", "UT5a", 13.35, "EI30", 1010, "a.ifc", "7"],
    ["g3", 'say "hi", twice', "UT3a", "", "two\r\nlines", 1010, "a.ifc", ""],
  ]);
});

test("the table's own sort is the design's, a row without a value last whichever way", () => {
  const falling = designOf({ columns: COLUMNS, rows: ROWS, sort: { column: AREA.key, desc: true } });
  assert.deepEqual(said(falling).filter((s) => s[2]), [["BaseQuantities.GrossArea", "NONE", "1 DESC"]]);
  assert.deepEqual(tableOf(falling, ROWS).rows.map((r) => r[0]), ["g1", "g2", "g4", "g3"]);
  const rising = designOf({ columns: COLUMNS, rows: ROWS, sort: { column: AREA.key, desc: false } });
  assert.deepEqual(tableOf(rising, ROWS).rows.map((r) => r[0]), ["g4", "g2", "g1", "g3"]);
});

test("grouped, the design is a row a group: what it is grouped on, how many, the sums, and the rest where the group agrees", () => {
  const design = designOf({ columns: COLUMNS, groupColumns: [TYPE], rows: ROWS, sort: null, varies: "Varierar" });
  // A row is several elements: no GlobalId.
  assert.equal(design.includeGlobalId, false);
  assert.deepEqual(said(design), [
    ["type.Name", "GROUP", "1 ASC"], ["count", "SUM", ""], ["Name", "VARIES", ""], ["BaseQuantities.GrossArea", "SUM", ""],
    ['"Pset X"."Fire Rating"', "VARIES", ""], ["BaseQuantities.Width", "VARIES", ""], [FILE_COLUMN, "VARIES", ""], ["Odd · id", "VARIES", ""],
  ]);
  assert.deepEqual(design.columns.filter((s) => s.group === "VARIES").map((s) => s.variesValue), ["Varierar", "Varierar", "Varierar", "Varierar", "Varierar"]);
  const table = tableOf(design, ROWS);
  assert.deepEqual(table.headers, ["type.Name", "count", "Name", "BaseQuantities.GrossArea", '"Pset X"."Fire Rating"', "BaseQuantities.Width", FILE_COLUMN, "Odd · id"]);
  assert.deepEqual(table.rows, [
    ["UT3a", 1, 'say "hi", twice', 0, "two\r\nlines", 1010, "a.ifc", ""],
    // 13.35 + 0.30000000000000004 is 13.65, not 13.650000000000002; the two fire ratings differ, the widths do not.
    ["UT5a", 2, "Varierar", 13.65, "Varierar", 1010, "a.ifc", "Varierar"],
    // The elements without a type are a group too, and it is last.
    ["", 1, "0101", 0.5, "", 900, "a.ifc", ""],
  ]);
});

test("the groups follow the table's sort: by their sum, or by the value they are grouped on", () => {
  const rows = (design) => tableOf(design, ROWS).rows.map((r) => r[0]);
  const bySum = designOf({ columns: COLUMNS, groupColumns: [TYPE], rows: ROWS, sort: { column: AREA.key, desc: true } });
  assert.deepEqual(said(bySum).filter((s) => s[2]), [["type.Name", "GROUP", "2 ASC"], ["BaseQuantities.GrossArea", "SUM", "1 DESC"]]);
  assert.deepEqual(rows(bySum), ["UT5a", "", "UT3a"]);
  const byValue = designOf({ columns: COLUMNS, groupColumns: [TYPE], rows: ROWS, sort: { column: TYPE.key, desc: true } });
  assert.deepEqual(rows(byValue), ["UT5a", "UT3a", ""]);
  // A sort on a column that is neither grouped on nor summed orders elements, and a grouped table has none.
  const byName = designOf({ columns: COLUMNS, groupColumns: [TYPE], rows: ROWS, sort: { column: NAME.key, desc: true } });
  assert.deepEqual(rows(byName), ["UT3a", "UT5a", ""]);
});

test("grouped on two columns there is a row for every pair, the outer one first, and a hidden column can be grouped on", () => {
  const shown = COLUMNS.filter((c) => c !== WIDTH && c !== FILE && c !== ODD && c !== FIRE);
  const design = designOf({ columns: shown, groupColumns: [WIDTH, TYPE], rows: ROWS, sort: { column: AREA.key, desc: true } });
  assert.deepEqual(said(design), [
    ["BaseQuantities.Width", "GROUP", "1 ASC"], ["type.Name", "GROUP", "3 ASC"], ["count", "SUM", ""], ["Name", "VARIES", ""],
    ["BaseQuantities.GrossArea", "SUM", "2 DESC"],
  ]);
  assert.deepEqual(tableOf(design, ROWS).rows, [
    [900, "", 1, "0101", 0.5],
    [1010, "UT5a", 2, "Varies", 13.65],
    [1010, "UT3a", 1, 'say "hi", twice', 0],
  ]);
});

test("every grouping IfcCSV has means here what tools/table_from_mall.py makes of it", () => {
  // The app writes GROUP, SUM and VARIES; a mall can be changed by hand to any of them, and the script follows.
  const design = designOf({ columns: [TYPE, AREA, WIDTH, FIRE, NAME], groupColumns: [TYPE], rows: ROWS });
  const set = (attribute, group) => {
    design.columns.find((s) => s.attribute === attribute).group = group;
  };
  set("BaseQuantities.GrossArea", "AVERAGE");
  set("BaseQuantities.Width", "MAX");
  set('"Pset X"."Fire Rating"', "CONCAT");
  set("Name", "NONE");
  assert.deepEqual(tableOf(design, ROWS).rows, [
    ["UT3a", 1, "", 1010, "two\r\nlines", 'say "hi", twice'],
    // The mean of 13.35 and 0.3; the values of the group once each, in order; with no grouping, the first row's.
    ["UT5a", 2, 6.825, 1010, "EI30, EI60", "Rum 101"],
    ["", 1, 0.5, 900, "", "0101"],
  ]);
  set("BaseQuantities.Width", "MIN");
  set("BaseQuantities.GrossArea", "MIN");
  assert.deepEqual(tableOf(design, ROWS).rows.map((r) => [r[2], r[3]]), [["", 1010], [0.30000000000000004, 1010], [0.5, 900]]);
});

test("the CSV is Python's: a comma, quotes only where a cell needs them, CRLF after every row", () => {
  const design = designOf({ columns: [NAME, TYPE, AREA, FIRE], rows: ROWS });
  const table = tableOf(design, ROWS.slice(0, 3));
  assert.equal(toCsv(table.headers, table.rows), [
    'GlobalId,Name,type.Name,BaseQuantities.GrossArea,"""Pset X"".""Fire Rating"""',
    "g2,0101,,0.5,",
    "g1,Rum 101,UT5a,13.35,EI30",
    'g3,"say ""hi"", twice",UT3a,,"two\r\nlines"',
    "",
  ].join("\r\n"));
  assert.equal(toCsv(["a", "b"], [["x;y", 1e-7]], ";"), 'a;b\r\n"x;y";1e-7\r\n');
});
