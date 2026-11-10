import { test } from "node:test";
import assert from "node:assert/strict";
import { ATTRIBUTES, FILE_COLUMN, TYPE_COLUMN, columnKey } from "../src/sheet/rows.js";
import { MAKE_TABLE, asciiJson, buildExport, fileName } from "../src/sheet/mall.js";
import { unzip } from "./unzip.mjs";

const column = (group, name) => ({ key: columnKey(group, name), group, name });
const COLUMNS = [
  column(ATTRIBUTES, "Name"), column(ATTRIBUTES, TYPE_COLUMN), column("BaseQuantities", "GrossArea"), column("Brand (BBR)", "Klass"),
];
const row = (guid, values) => ({ guid, files: ["A-40-V-02.ifc"], values: Object.fromEntries(values.map(([c, v]) => [COLUMNS[c].key, v])) });
const ROWS = [
  row("g1", [[0, "Dörr 1"], [1, "D10"], [2, 2.1], [3, "EI30"]]),
  row("g2", [[0, "0101"], [2, 1.9]]),
];

const input = (over = {}) => ({
  t: (sv) => sv,
  lang: "sv",
  className: "IfcDoor",
  subclassed: true,
  columns: COLUMNS,
  rows: ROWS,
  sort: { column: COLUMNS[0].key, desc: true },
  groupBy: [COLUMNS[1].key],
  search: "",
  total: 2,
  onSheet: null,
  models: ["A-40-V-02.ifc"],
  app: "Modellvisaren 1.0.40",
  now: new Date(2026, 10, 10, 14, 30),
  ...over,
});

const sheetText = (files, name) => files.find((f) => f.name === name).text;

test("the CSV is the table as IfcCSV writes it, in UTF-8 without a byte order mark", async () => {
  const file = await buildExport("csv", input());
  assert.equal(file.name, "A-40-V-02 - IfcDoor.csv");
  assert.equal(file.type, "text/csv");
  assert.notEqual(file.bytes[0], 0xef);
  assert.equal(new TextDecoder().decode(file.bytes), [
    'GlobalId,Name,type.Name,BaseQuantities.GrossArea,"""Brand (BBR)"".Klass"',
    "g1,Dörr 1,D10,2.1,EI30",
    "g2,0101,,1.9,",
    "",
  ].join("\r\n"));
});

test("the Excel file is the table first - where IfcCSV reads and writes it - and the sheet that explains it second", async () => {
  const file = await buildExport("xlsx", input());
  assert.equal(file.name, "A-40-V-02 - IfcDoor.xlsx");
  const files = unzip(file.bytes);
  assert.ok(sheetText(files, "xl/workbook.xml").includes('<sheet name="IfcDoor" sheetId="1" r:id="rId1"/><sheet name="Mall" sheetId="2" r:id="rId2"/>'));
  const table = sheetText(files, "xl/worksheets/sheet1.xml");
  assert.ok(table.includes(">&quot;Brand (BBR)&quot;.Klass</t>"));
  assert.ok(table.includes('<c r="B3" t="inlineStr"><is><t xml:space="preserve">0101</t></is></c>'));
  assert.ok(table.includes('<c r="D2"><v>2.1</v></c>'));
  assert.ok(table.includes('<autoFilter ref="A1:E3"/>'));
  const mall = sheetText(files, "xl/worksheets/sheet2.xml");
  // What the table is, and every column with where its value stands in the IFC.
  assert.ok(mall.includes(">IfcDoor, query:class=IfcDoor</t>"));
  assert.ok(mall.includes(">Egenskapen Klass i uppsättningen Brand (BBR) (IfcPropertySet eller IfcElementQuantity), på elementet eller på dess typ.</t>"));
  assert.ok(mall.includes(">Namnet på elementets typ: Name på det typobjekt (IfcTypeObject) som IfcRelDefinesByType knyter till elementet.</t>"));
  assert.ok(mall.includes(">2: alla IfcDoor som ritas i modellen.</t>"));
  assert.ok(mall.includes(">python skapa_tabell.py modell.ifc</t>"));
  assert.ok(mall.includes(">A-40-V-02.ifc</t>") && mall.includes("Modellvisaren 1.0.40"));
});

test("the mall is everything it takes to make the table again: the explanation, IfcCSV's template, the script, a note", async () => {
  const file = await buildExport("mall", input());
  assert.equal(file.name, "A-40-V-02 - IfcDoor-mall.zip");
  const files = unzip(file.bytes);
  assert.deepEqual(files.map((f) => f.name), ["LÄS MIG.txt", "IfcDoor-mall.xlsx", "IfcDoor-mall.json", "skapa_tabell.py"]);

  // The template: ASCII to the last byte (Bonsai reads it in the machine's code page), and Bonsai's fields.
  const json = files[2];
  assert.ok(json.bytes.every((byte) => byte < 128));
  const template = JSON.parse(json.text);
  assert.equal(template.query, "IfcDoor, query:class=IfcDoor");
  assert.deepEqual(template.attributes.map((a) => a.name), ["Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass']);
  // Grouped on the type, sorted on the name downwards: that order, by the columns of text.
  assert.deepEqual(template.attributes.map((a) => a.sort), ["DESC", "ASC", "NONE", "NONE"]);
  assert.equal(template.attributes[3].ifc, "Egenskapen Klass i uppsättningen Brand (BBR) (IfcPropertySet eller IfcElementQuantity), på elementet eller på dess typ.");
  // A mall holds no values of the model: its columns, not its rows.
  assert.deepEqual(Object.keys(template.attributes[0]), ["name", "header", "sort", "group", "summary", "formatting", "ifc"]);
  assert.equal(template.settings.format, "xlsx");
  assert.deepEqual(template.about.from, ["A-40-V-02.ifc"]);
  assert.equal(template.about.made, "2026-11-10");

  // The script under the name the note calls it by, and the note as Notepad reads it.
  assert.ok(files[3].text.includes("python skapa_tabell.py model.ifc [template.json] [table.xlsx]"));
  assert.ok(!files[3].text.includes("make_table.py"));
  assert.ok(files[3].text.includes("ifccsv.IfcCsv().export("));
  assert.equal(files[0].bytes[0], 0xef);
  assert.ok(files[0].text.includes("python skapa_tabell.py modell.ifc\r\n"));
  assert.ok(files[0].text.includes("Mall för tabellen IfcDoor\r\n=========================\r\n\r\n"));
  assert.ok(files[0].text.includes("IfcDoor-mall.json") && !/[^\r]\n/.test(files[0].text));

  // The explanation first in this workbook, and the table as its headings alone: a mall holds no rows.
  const book = unzip(files[1].bytes);
  assert.ok(sheetText(book, "xl/workbook.xml").includes('<sheet name="Mall" sheetId="1" r:id="rId1"/><sheet name="IfcDoor" sheetId="2" r:id="rId2"/>'));
  const headings = sheetText(book, "xl/worksheets/sheet2.xml");
  assert.ok(headings.includes(">type.Name</t>") && !headings.includes('<row r="2">'));
});

test("in English the files are named in English", async () => {
  const file = await buildExport("mall", input({ t: (sv, en) => en, lang: "en" }));
  assert.equal(file.name, "A-40-V-02 - IfcDoor-template.zip");
  const files = unzip(file.bytes);
  assert.deepEqual(files.map((f) => f.name), ["README.txt", "IfcDoor-template.xlsx", "IfcDoor-template.json", "make_table.py"]);
  assert.equal(files[3].text, MAKE_TABLE);
  assert.ok(files[0].text.includes("python make_table.py model.ifc"));
});

test("the explanation says when the table held only some of the class, and what the IFC does not hold", async () => {
  const columns = [...COLUMNS, column(ATTRIBUTES, FILE_COLUMN)];
  const rows = [{ ...ROWS[0], files: ["a.ifc", "b.ifc"], values: { ...ROWS[0].values, [columns[4].key]: "a.ifc, b.ifc" } }];
  const file = await buildExport("xlsx", input({ columns, rows, total: 171, onSheet: "A-40-1-100.pdf", search: "EI30", subclassed: false }));
  // Several files: the class alone names the file.
  assert.equal(file.name, "IfcDoor.xlsx");
  const files = unzip(file.bytes);
  const mall = sheetText(files, "xl/worksheets/sheet2.xml");
  assert.ok(mall.includes(">1 av 171 (bara de på ritningen A-40-1-100.pdf; sökning: EI30). Mallen ger alla IfcDoor i IFC-filen.</t>"));
  assert.ok(mall.includes(">Står inte i IFC-filen: namnet på filen som raden kommer från. IfcCSV ger inte kolumnen.</t>"));
  assert.ok(mall.includes(">a.ifc, b.ifc</t>"));
  assert.ok(!mall.includes("query:class="));
  // The file's column is written last, after what IfcCSV gives.
  assert.ok(sheetText(files, "xl/worksheets/sheet1.xml").includes('<c r="F1" s="1" t="inlineStr"><is><t xml:space="preserve">Modell</t></is></c>'));
});

test("a table with no rows is still a mall: its columns, and the open models named", async () => {
  const file = await buildExport("mall", input({ rows: [], total: 0 }));
  assert.equal(file.name, "A-40-V-02 - IfcDoor-mall.zip");
  const template = JSON.parse(unzip(file.bytes)[2].text);
  assert.equal(template.attributes.length, 4);
  assert.deepEqual(template.about.from, ["A-40-V-02.ifc"]);
});

test("names and JSON are made safe for where they go", () => {
  assert.equal(fileName('A<b>:"c"/d\\e|f?g*h. '), "A_b___c__d_e_f_g_h");
  assert.equal(fileName(""), "tabell");
  const tab = String.fromCharCode(9);
  assert.equal(asciiJson({ "å": `ö${tab}😀` }), '{\n  "\\u00e5": "\\u00f6\\t\\ud83d\\ude00"\n}');
  assert.deepEqual(JSON.parse(asciiJson({ "å": "ö😀" })), { "å": "ö😀" });
});
