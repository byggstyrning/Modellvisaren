import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ATTRIBUTES, FILE_COLUMN, TYPE_COLUMN, columnKey } from "../src/sheet/rows.js";
import { attributeOf, keyOf, orderOf, queryOf, templateOf, toCsv, writeTable } from "../src/sheet/ifccsv.js";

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
  column("BaseQuantities", "GrossArea"), column("Pset X", "Fire Rating"), column("Odd", "id"),
];
const row = (guid, values) => ({ guid, files: ["a.ifc"], values: Object.fromEntries(values.map(([c, v]) => [COLUMNS[c].key, v])) });
const ROWS = [
  row("g1", [[0, "Rum 101"], [1, "UT5a"], [2, "a.ifc"], [3, 13.35], [4, "EI30"], [5, "7"]]),
  row("g2", [[0, "0101"], [2, "a.ifc"], [3, 0.5]]),
  row("g3", [[0, 'say "hi", twice'], [1, "UT3a"], [2, "a.ifc"], [4, "two\r\nlines"]]),
];

test("the table is written as IfcCSV writes it: the GlobalId, then each attribute under its own name, then what the IFC does not hold", () => {
  const written = writeTable({ columns: COLUMNS, rows: ROWS });
  assert.deepEqual(written.columns.map((w) => w.header),
    ["GlobalId", "Name", "type.Name", "BaseQuantities.GrossArea", '"Pset X"."Fire Rating"', FILE_COLUMN, "Odd · id"]);
  assert.deepEqual(written.columns.map((w) => w.from), ["id", "attribute", "type", "set", "set", "file", "unreadable"]);
  assert.deepEqual(written.rows, [
    ["g1", "Rum 101", "UT5a", 13.35, "EI30", "a.ifc", "7"],
    // A number is a number, a name of digits is the text it is, and nothing is "".
    ["g2", "0101", "", 0.5, "", "a.ifc", ""],
    ["g3", 'say "hi", twice', "UT3a", "", "two\r\nlines", "a.ifc", ""],
  ]);
});

test("the CSV is Python's: a comma, quotes only where a cell needs them, CRLF after every row", () => {
  const written = writeTable({ columns: COLUMNS.slice(0, 5), rows: ROWS });
  const text = toCsv(written.columns.map((w) => w.header), written.rows);
  assert.equal(text, [
    'GlobalId,Name,type.Name,BaseQuantities.GrossArea,"""Pset X"".""Fire Rating""",Modell',
    "g1,Rum 101,UT5a,13.35,EI30,a.ifc",
    "g2,0101,,0.5,,a.ifc",
    'g3,"say ""hi"", twice",UT3a,,"two\r\nlines",a.ifc',
    "",
  ].join("\r\n"));
  assert.equal(toCsv(["a", "b"], [["x;y", 1e-7]], ";"), 'a;b\r\n"x;y";1e-7\r\n');
});

test("the template orders the rows as the table has them, but only by columns of text", () => {
  const written = writeTable({ columns: COLUMNS, rows: ROWS });
  const name = COLUMNS[0].key;
  const type = COLUMNS[1].key;
  const area = COLUMNS[3].key;
  const order = (sort, groupBy) => orderOf({ columns: written.columns, rows: ROWS, sort, groupBy });
  assert.deepEqual(order({ column: name, desc: true }, [type]), [{ attribute: "type.Name", order: "ASC" }, { attribute: "Name", order: "DESC" }]);
  assert.deepEqual(order({ column: type, desc: true }, [type]), [{ attribute: "type.Name", order: "DESC" }]);
  // A column of numbers with gaps stops IfcCSV's sort (a number against a text): never named. The first column of text is.
  assert.deepEqual(order({ column: area, desc: true }, []), [{ attribute: "Name", order: "ASC" }]);
  assert.deepEqual(order(null, []), [{ attribute: "Name", order: "ASC" }]);
});

test("the template is Bonsai's, field for field, with what the table needs set", () => {
  const written = writeTable({ columns: COLUMNS, rows: ROWS });
  const template = templateOf({
    query: "IfcSpace",
    columns: written.columns,
    order: [{ attribute: "type.Name", order: "DESC" }],
    about: { table: "IfcSpace" },
    explain: (w) => `where ${w.header} is`,
  });
  assert.equal(template.query, "IfcSpace");
  // Not the GlobalId (IfcCSV puts it first itself), not the file, not the property it cannot read.
  assert.deepEqual(template.attributes.map((a) => a.name), ["Name", "type.Name", "BaseQuantities.GrossArea", '"Pset X"."Fire Rating"']);
  for (const attribute of template.attributes) {
    // What Bonsai's loader asks every attribute for (bonsai/bim/module/csv/operator.py, ImportCsvAttributes).
    for (const field of ["name", "header", "sort", "group", "summary", "formatting"]) {
      assert.ok(field in attribute, field);
    }
    assert.equal(attribute.header, attribute.name);
    assert.equal(attribute.group, "NONE");
    assert.equal(attribute.summary, "NONE");
    assert.equal(attribute.formatting, "{{value}}");
  }
  assert.deepEqual(template.attributes.map((a) => a.sort), ["NONE", "DESC", "NONE", "NONE"]);
  assert.equal(template.attributes[1].ifc, "where type.Name is");
  // And every setting its loader asks for, by name.
  assert.deepEqual(Object.keys(template.settings).sort(), [
    "concat_value", "csv_custom_delimiter", "csv_delimiter", "empty_value", "false_value", "format", "include_global_id", "null_value",
    "should_generate_svg", "should_preserve_existing", "true_value",
  ]);
  assert.deepEqual([template.settings.null_value, template.settings.empty_value, template.settings.true_value, template.settings.false_value],
    ["", "", "TRUE", "FALSE"]);
  assert.equal(template.settings.include_global_id, true);
  assert.equal(template.settings.format, "xlsx");
});
