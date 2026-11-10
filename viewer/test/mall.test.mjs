import { test } from "node:test";
import assert from "node:assert/strict";
import { ATTRIBUTES, FILE_COLUMN, TYPE_COLUMN, columnKey } from "../src/sheet/rows.js";
import { COLUMN_WORDS, MALL_FORMAT, buildExport, fileName } from "../src/sheet/mall.js";
import { unzip } from "./unzip.mjs";

const column = (group, name) => ({ key: columnKey(group, name), group, name });
const COLUMNS = [
  column(ATTRIBUTES, "Name"), column(ATTRIBUTES, TYPE_COLUMN), column("BaseQuantities", "GrossArea"), column("Brand (BBR)", "Klass"),
];
const [NAME, TYPE, AREA, FIRE] = COLUMNS;
const row = (guid, values) => ({ guid, files: ["A-40-V-02.ifc"], values: Object.fromEntries(values.map(([c, v]) => [c.key, v])) });
const ROWS = [
  row("g1", [[NAME, "Dörr 1"], [TYPE, "D10"], [AREA, 2.1], [FIRE, "EI30"]]),
  row("g2", [[NAME, "0101"], [AREA, 1.9]]),
  row("g3", [[NAME, "Dörr 3"], [TYPE, "D10"], [AREA, 2.1], [FIRE, "EI60"]]),
];

const input = (over = {}) => ({
  t: (sv) => sv,
  lang: "sv",
  className: "IfcDoor",
  subclassed: true,
  columns: COLUMNS,
  rows: ROWS,
  sort: null,
  groupColumns: [],
  search: "",
  total: 3,
  onSheet: null,
  models: ["A-40-V-02.ifc"],
  app: "Modellvisaren 1.0.41",
  now: new Date(2026, 10, 10, 14, 30),
  ...over,
});

/**
 * A sheet read back as its cells: rows of values, a number a number, nothing
 * "". Enough of a reader for what xlsx.js writes (inline text, plain numbers).
 */
function cellsOf(xml) {
  const letters = (ref) => [...ref.replace(/[0-9]/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const text = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#13;/g, "\r").replace(/&amp;/g, "&");
  return [...xml.matchAll(/<row r="(\d+)">(.*?)<\/row>/gs)].map(([, , inner]) => {
    const cells = [];
    for (const [, ref, , body] of inner.matchAll(/<c r="([A-Z]+\d+)"([^>]*)>(.*?)<\/c>/gs)) {
      const inline = /<t[^>]*>(.*?)<\/t>/s.exec(body);
      cells[letters(ref)] = inline ? text(inline[1]) : Number(/<v>(.*?)<\/v>/.exec(body)[1]);
    }
    return Array.from(cells, (value) => value ?? "");
  });
}
const sheetsOf = (bytes) => {
  const files = unzip(bytes);
  const names = [...files.find((f) => f.name === "xl/workbook.xml").text.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]);
  return Object.fromEntries(names.map((name, i) => [name, files.find((f) => f.name === `xl/worksheets/sheet${i + 1}.xml`).text]));
};
/** The design sheet as the script reads it: the settings by their word, and the columns under the row of words. */
function readDesign(xml) {
  const rows = cellsOf(xml);
  const words = rows.findIndex((r) => r[0] === "attribute" && r[1] === "header");
  const settings = Object.fromEntries(rows.slice(0, words).filter((r) => r.length > 0 && /^[a-z_]+$/.test(String(r[0]))).map((r) => [r[0], r[1] ?? ""]));
  const columns = [];
  for (const r of rows.slice(words + 1)) {
    if (!r[0]) {
      break;
    }
    columns.push(Object.fromEntries(rows[words].map((word, c) => [word, r[c] ?? ""])));
  }
  return { settings, columns, words: rows[words] };
}

test("the CSV is the table as it is set up, in UTF-8 without a byte order mark", async () => {
  const file = await buildExport("csv", input());
  assert.equal(file.name, "A-40-V-02 - IfcDoor.csv");
  assert.equal(file.type, "text/csv");
  assert.notEqual(file.bytes[0], 0xef);
  assert.equal(new TextDecoder().decode(file.bytes), [
    'GlobalId,Name,type.Name,BaseQuantities.GrossArea,"""Brand (BBR)"".Klass"',
    "g2,0101,,1.9,",
    "g1,Dörr 1,D10,2.1,EI30",
    "g3,Dörr 3,D10,2.1,EI60",
    "",
  ].join("\r\n"));
});

test("the Excel file is the table, and a second sheet that says what the table is", async () => {
  const file = await buildExport("xlsx", input());
  assert.equal(file.name, "A-40-V-02 - IfcDoor.xlsx");
  const sheets = sheetsOf(file.bytes);
  // The table first: it is what a program reads when it is handed the file.
  assert.deepEqual(Object.keys(sheets), ["IfcDoor", "Mall"]);
  assert.deepEqual(cellsOf(sheets.IfcDoor), [
    ["GlobalId", "Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass'],
    ["g2", "0101", "", 1.9],
    ["g1", "Dörr 1", "D10", 2.1, "EI30"],
    ["g3", "Dörr 3", "D10", 2.1, "EI60"],
  ]);
  const { settings, columns, words } = readDesign(sheets.Mall);
  assert.deepEqual(words, COLUMN_WORDS);
  assert.equal(settings.mall, MALL_FORMAT);
  assert.equal(settings.query, "IfcDoor, query:class=IfcDoor");
  assert.equal(settings.include_global_id, "TRUE");
  assert.deepEqual([settings.null, settings.empty, settings.bool_true, settings.bool_false, settings.concat], ["", "", "TRUE", "FALSE", ", "]);
  assert.equal(settings.designed, "2026-11-10 · Modellvisaren 1.0.41 · A-40-V-02.ifc");
  // Made here, of these elements.
  assert.equal(settings.made, "2026-11-10 · Modellvisaren 1.0.41 · 3 IfcDoor · A-40-V-02.ifc");
  assert.deepEqual(columns.map((c) => [c.attribute, c.header, c.group, c.sort, c.sort_rank, c.formatting]), [
    ["Name", "Name", "NONE", "ASC", 1, "{{value}}"],
    ["type.Name", "type.Name", "NONE", "NONE", "", "{{value}}"],
    ["BaseQuantities.GrossArea", "BaseQuantities.GrossArea", "NONE", "NONE", "", "{{value}}"],
    ['"Brand (BBR)".Klass', '"Brand (BBR)".Klass', "NONE", "NONE", "", "{{value}}"],
  ]);
  // Where in the IFC each column's value stands: in words, and as the set and the name.
  assert.deepEqual(columns.map((c) => [c.ifc_set, c.ifc_name]), [["", "Name"], ["", "Name"], ["BaseQuantities", "GrossArea"], ["Brand (BBR)", "Klass"]]);
  assert.equal(columns[3].ifc, "Egenskapen Klass i uppsättningen Brand (BBR) (IfcPropertySet eller IfcElementQuantity), på elementet eller på dess typ");
  assert.equal(columns[1].ifc, "Namnet på elementets typ: Name på det typobjekt (IfcTypeObject) som IfcRelDefinesByType knyter till elementet");
});

test("the mall is that workbook without the values: the table's headings, and the sheet that says what the table is", async () => {
  const file = await buildExport("mall", input());
  assert.equal(file.name, "A-40-V-02 - IfcDoor-mall.xlsx");
  assert.equal(file.type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const sheets = sheetsOf(file.bytes);
  // What the table is first here: the file is for reading, and its table is only the headings.
  assert.deepEqual(Object.keys(sheets), ["Mall", "IfcDoor"]);
  assert.deepEqual(cellsOf(sheets.IfcDoor), [["GlobalId", "Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass']]);
  const whole = await buildExport("xlsx", input());
  const mall = readDesign(sheets.Mall);
  const table = readDesign(sheetsOf(whole.bytes).Mall);
  // The same design as the table written with its values, to the last column.
  assert.deepEqual(mall.columns, table.columns);
  assert.deepEqual({ ...mall.settings, made: "" }, { ...table.settings, made: "" });
  // Not made yet: whoever makes the table says when, and from what.
  assert.equal(mall.settings.made, "");
  // None of the model's values, anywhere in the file.
  const all = Object.values(sheets).join("");
  for (const value of ["Dörr 1", ">0101<", "EI30", "EI60", ">2.1<", ">1.9<", ">g1<"]) {
    assert.ok(!all.includes(value), value);
  }
  // In Excel the three columns of words offer their words.
  assert.ok(sheets.Mall.includes('<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="C21:C24"><formula1>&quot;NONE,GROUP,SUM,AVERAGE,MIN,MAX,CONCAT,VARIES&quot;</formula1>'));
  assert.ok(sheets.Mall.includes('sqref="F21:F24"><formula1>&quot;NONE,ASC,DESC&quot;</formula1>'));
});

test("a grouped table is written as it is grouped, and its mall says the grouping in IfcCSV's words", async () => {
  const grouped = input({ groupColumns: [TYPE], sort: { column: AREA.key, desc: true } });
  const sheets = sheetsOf((await buildExport("xlsx", grouped)).bytes);
  assert.deepEqual(cellsOf(sheets.IfcDoor), [
    ["type.Name", "count", "Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass'],
    ["D10", 2, "Varierar", 4.2, "Varierar"],
    ["", 1, "0101", 1.9],
  ]);
  const { settings, columns } = readDesign(sheets.Mall);
  // A row is several elements: no GlobalId.
  assert.equal(settings.include_global_id, "FALSE");
  assert.deepEqual(columns.map((c) => [c.attribute, c.group, c.varies_value, c.sort, c.sort_rank]), [
    ["type.Name", "GROUP", "", "ASC", 2],
    ["count", "SUM", "", "NONE", ""],
    ["Name", "VARIES", "Varierar", "NONE", ""],
    ["BaseQuantities.GrossArea", "SUM", "", "DESC", 1],
    ['"Brand (BBR)".Klass', "VARIES", "Varierar", "NONE", ""],
  ]);
  assert.equal(columns[1].ifc, "IfcCSV:s eget: 1 för varje element. Summerat är det antalet element i gruppen");
  const mall = sheetsOf((await buildExport("mall", grouped)).bytes);
  assert.deepEqual(cellsOf(mall.IfcDoor), [["type.Name", "count", "Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass']]);
  assert.deepEqual(readDesign(mall.Mall).columns, columns);
  assert.equal(new TextDecoder().decode((await buildExport("csv", grouped)).bytes),
    'type.Name,count,Name,BaseQuantities.GrossArea,"""Brand (BBR)"".Klass"\r\nD10,2,Varierar,4.2,Varierar\r\n,1,0101,1.9,\r\n');
});

test("in English the words for people are English, and the script's words are the same", async () => {
  const file = await buildExport("mall", input({ t: (sv, en) => en, lang: "en", groupColumns: [TYPE] }));
  assert.equal(file.name, "A-40-V-02 - IfcDoor-template.xlsx");
  const sheets = sheetsOf(file.bytes);
  assert.deepEqual(Object.keys(sheets), ["Template", "IfcDoor"]);
  const { settings, columns, words } = readDesign(sheets.Template);
  assert.deepEqual(words, COLUMN_WORDS);
  assert.equal(settings.query, "IfcDoor, query:class=IfcDoor");
  assert.equal(columns[2].varies_value, "Varies");
  assert.ok(sheets.Template.includes(">Template for the table IfcDoor</t>"));
});

test("the sheet says when the table held only some of the class, and what the IFC does not hold", async () => {
  const columns = [...COLUMNS, column(ATTRIBUTES, FILE_COLUMN)];
  const rows = [{ ...ROWS[0], files: ["a.ifc", "b.ifc"], values: { ...ROWS[0].values, [columns[4].key]: "a.ifc, b.ifc" } }];
  const file = await buildExport("xlsx", input({ columns, rows, total: 171, onSheet: "A-40-1-100.pdf", search: "EI30", subclassed: false }));
  // Several files: the class alone names the file.
  assert.equal(file.name, "IfcDoor.xlsx");
  const sheets = sheetsOf(file.bytes);
  const { settings, columns: listed } = readDesign(sheets.Mall);
  assert.equal(settings.query, "IfcDoor");
  assert.equal(settings.made, "2026-11-10 · Modellvisaren 1.0.41 · 1 av 171 IfcDoor (bara de på ritningen A-40-1-100.pdf; sökning: EI30) · a.ifc, b.ifc");
  // The file's column is written last in the table, and is not among the mall's columns: no IFC holds it.
  assert.deepEqual(cellsOf(sheets.IfcDoor)[0], ["GlobalId", "Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass', "Modell"]);
  assert.deepEqual(listed.map((c) => c.attribute), ["Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass']);
  assert.ok(sheets.Mall.includes(">Inte i mallen, för de står inte i IFC-filen så att IfcCSV kan läsa dem: Modell.</t>"));
  const mall = sheetsOf((await buildExport("mall", input({ columns, rows, total: 171 }))).bytes);
  assert.deepEqual(cellsOf(mall.IfcDoor), [["GlobalId", "Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass']]);
});

test("a table with no rows is still a mall: its columns, and the open models named", async () => {
  const file = await buildExport("mall", input({ rows: [], total: 0 }));
  assert.equal(file.name, "A-40-V-02 - IfcDoor-mall.xlsx");
  const { settings, columns } = readDesign(sheetsOf(file.bytes).Mall);
  assert.equal(columns.length, 4);
  assert.equal(settings.designed, "2026-11-10 · Modellvisaren 1.0.41 · A-40-V-02.ifc");
});

test("a file's name is made safe for Windows", () => {
  assert.equal(fileName('A<b>:"c"/d\\e|f?g*h. '), "A_b___c__d_e_f_g_h");
  assert.equal(fileName(""), "tabell");
});
