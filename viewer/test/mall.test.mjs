import { test } from "node:test";
import assert from "node:assert/strict";
import { ATTRIBUTES, CLASS_COLUMN, COUNT_COLUMN, FILE_COLUMN, ID_COLUMN, STOREY_COLUMN, TYPE_COLUMN, columnKey } from "../src/sheet/rows.js";
import { PREFIX, ROWS as MALL_ROWS, buildExport, fileName } from "../src/sheet/mall.js";
import { STYLES } from "../src/sheet/xlsx.js";
import { unzip } from "./unzip.mjs";

const column = (group, name) => ({ key: columnKey(group, name), group, name });
const COLUMNS = [
  column(ATTRIBUTES, "Name"), column(ATTRIBUTES, TYPE_COLUMN), column("BaseQuantities", "GrossArea"), column("Brand (BBR)", "Klass"),
];
const [NAME, TYPE, AREA, FIRE] = COLUMNS;
const HEIGHT = column("BaseQuantities", "Height");
// The two columns a table shows only when they are chosen (rows.js): here they are, as these tests were written
// when the GlobalId and the count were added to every table written out.
const ID = { ...column(ATTRIBUTES, ID_COLUMN), kind: "id", opt: true };
const COUNT = { ...column(ATTRIBUTES, COUNT_COLUMN), kind: "count", opt: true };
const row = (guid, values) => ({ guid, files: ["A-40-V-02.ifc"], values: Object.fromEntries([...values, [ID, guid], [COUNT, 1]].map(([c, v]) => [c.key, v])) });
const ROWS = [
  row("g1", [[NAME, "Dörr 1"], [TYPE, "D10"], [AREA, 2.1], [FIRE, "EI30"], [HEIGHT, 2100]]),
  row("g2", [[NAME, "0101"], [AREA, 1.9], [HEIGHT, 2000]]),
  row("g3", [[NAME, "Dörr 3"], [TYPE, "D10"], [AREA, 2.1], [FIRE, "EI60"], [HEIGHT, 2040]]),
];

const input = (over = {}) => ({
  t: (sv) => sv,
  lang: "sv",
  className: "IfcDoor",
  subclassed: true,
  rows: ROWS,
  groupColumns: [],
  models: ["A-40-V-02.ifc"],
  app: "Modellvisaren 1.0.42",
  now: new Date(2026, 10, 11, 14, 30),
  ...over,
  // Shown with the GlobalId last (unless `id` is false), and grouped with the count before it; `bare`: the columns as they are given.
  columns: over.bare ? over.columns ?? COLUMNS : [...(over.columns ?? COLUMNS), ...((over.groupColumns ?? []).length > 0 ? [COUNT] : []), ...(over.id === false ? [] : [ID])],
});

/**
 * A sheet read back as its cells: rows of values, a number a number, nothing
 * "". Enough of a reader for what xlsx.js writes (inline text, plain numbers).
 */
function cellsOf(xml) {
  const letters = (ref) => [...ref.replace(/[0-9]/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const text = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#13;/g, "\r").replace(/&amp;/g, "&");
  return [...xml.matchAll(/<row r="(\d+)"[^>]*>(.*?)<\/row>/gs)].map(([, , inner]) => {
    const cells = [];
    for (const [, ref, , body] of inner.matchAll(/<c r="([A-Z]+\d+)"([^>]*)>(.*?)<\/c>/gs)) {
      const inline = /<t[^>]*>(.*?)<\/t>/s.exec(body);
      cells[letters(ref)] = inline ? text(inline[1]) : Number(/<v>(.*?)<\/v>/.exec(body)[1]);
    }
    return Array.from(cells, (value) => value ?? "");
  });
}
/** How deep each row of a sheet is folded in (0: not), and whether it is closed: `[level, hidden]` a row. */
const foldsOf = (xml) => [...xml.matchAll(/<row r="\d+"([^>]*)>/g)].map(([, attributes]) =>
  [Number(/outlineLevel="(\d+)"/.exec(attributes)?.[1] ?? 0), attributes.includes('hidden="1"')]);
/** The rows of a sheet that are not folded in: the table of groups a grouped workbook is, without the elements under them. */
const unfolded = (xml) => {
  const folds = foldsOf(xml);
  return cellsOf(xml).filter((_, r) => folds[r][0] === 0);
};
/** The look of every cell that has one: its place in xlsx.js's STYLES, by the cell's name. */
const looksOf = (xml) => Object.fromEntries([...xml.matchAll(/<c r="([A-Z]+\d+)" s="(\d+)"/g)].map(([, ref, style]) => [ref, Number(style)]));
const sheetsOf = (bytes) => {
  const files = unzip(bytes);
  const names = [...files.find((f) => f.name === "xl/workbook.xml").text.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]);
  return Object.fromEntries(names.map((name, i) => [name, files.find((f) => f.name === `xl/worksheets/sheet${i + 1}.xml`).text]));
};
/**
 * A mall as the pipeline's own script reads a template: the query in B1, and
 * rows 4, 5 and 6 across the sheet's whole width, nothing as null.
 */
function asThePipelineReads(xml) {
  const rows = cellsOf(xml);
  const width = Math.max(...rows.map((r) => r.length));
  const across = (n) => Array.from({ length: width }, (_, c) => (rows[n - 1]?.[c] ?? "") || null);
  return { query: rows[MALL_ROWS.query - 1][1], types: across(MALL_ROWS.types), names: across(MALL_ROWS.names), formats: across(MALL_ROWS.formats) };
}

test("the CSV is the table as it is set up, in UTF-8 without a byte order mark", async () => {
  const file = await buildExport("csv", input());
  assert.equal(file.name, "A-40-V-02 - IfcDoor.csv");
  assert.equal(file.type, "text/csv");
  assert.notEqual(file.bytes[0], 0xef);
  // A row an element, ordered by its cells from the left, and the GlobalId last.
  assert.equal(new TextDecoder().decode(file.bytes), [
    'Name,type.Name,BaseQuantities.GrossArea,"""Brand (BBR)"".Klass",GlobalId',
    "0101,,1.9,,g2",
    "Dörr 1,D10,2.1,EI30,g1",
    "Dörr 3,D10,2.1,EI60,g3",
    "",
  ].join("\r\n"));
});

test("the Excel file is the table, and a second sheet that is its mall", async () => {
  const file = await buildExport("xlsx", input());
  assert.equal(file.name, "A-40-V-02 - IfcDoor.xlsx");
  const sheets = sheetsOf(file.bytes);
  // The table first: it is what a program reads when it is handed the file.
  assert.deepEqual(Object.keys(sheets), ["IfcDoor", "Mall"]);
  assert.deepEqual(cellsOf(sheets.IfcDoor), [
    ["Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass', "GlobalId"],
    ["0101", "", 1.9, "", "g2"],
    ["Dörr 1", "D10", 2.1, "EI30", "g1"],
    ["Dörr 3", "D10", 2.1, "EI60", "g3"],
  ]);
  assert.ok(sheets.IfcDoor.includes("<pane ") && sheets.IfcDoor.includes("<autoFilter "));
  assert.equal(asThePipelineReads(sheets.Mall).query, "IfcDoor, query:class=IfcDoor");
});

test("the mall is the pipeline's template, cell for cell: the query, and a type and a name for every column", async () => {
  const file = await buildExport("mall", input());
  // Named as the pipeline finds its templates, and not after the model: a mall is for every model.
  assert.equal(PREFIX, "Template ");
  assert.equal(file.name, "Template IfcDoor.xlsx");
  assert.equal(file.type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const sheets = sheetsOf(file.bytes);
  assert.deepEqual(Object.keys(sheets), ["Mall"]);
  assert.deepEqual(cellsOf(sheets.Mall), [
    ["IFC Query:", "IfcDoor, query:class=IfcDoor"],
    [],
    ["IFC Excel Table:"],
    // A row an element: every column grouped on, the GlobalId among them.
    ["GROUP", "GROUP", "GROUP", "GROUP", "GROUP"],
    ["Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass', "GlobalId"],
    // The formats' row: there, and empty.
    [],
  ]);
  // Its looks are the template's: the query and the types in italics, the names bold, centred and boxed.
  const looks = looksOf(sheets.Mall);
  assert.deepEqual(looks, {
    B1: STYLES.italic,
    A4: STYLES.italic, B4: STYLES.italic, C4: STYLES.italic, D4: STYLES.italic, E4: STYLES.italic,
    A5: STYLES.name, B5: STYLES.name, C5: STYLES.name, D5: STYLES.name, E5: STYLES.name,
  });
  // Nothing of a table's own sheet: no frozen row, no filter.
  assert.ok(!sheets.Mall.includes("<pane ") && !sheets.Mall.includes("<autoFilter "));
  // In Excel the types' cells offer the words, and take another: the pipeline has words of its own.
  assert.ok(sheets.Mall.includes('<dataValidations count="1"><dataValidation type="list" allowBlank="1" sqref="A4:E4">'
    + "<formula1>&quot;GROUP,SUM,AVERAGE,MIN,MAX,CONCAT,VARIES,COUNT&quot;</formula1></dataValidation></dataValidations>"));

  // The pipeline's script reads rows 4 to 6 across the whole sheet: every column it meets has a name and a type.
  const read = asThePipelineReads(sheets.Mall);
  assert.deepEqual(read.types, ["GROUP", "GROUP", "GROUP", "GROUP", "GROUP"]);
  assert.deepEqual(read.names, ["Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass', "GlobalId"]);
  assert.deepEqual(read.formats, [null, null, null, null, null]);

  // The very sheet the table written with its values carries.
  assert.equal(sheetsOf((await buildExport("xlsx", input())).bytes).Mall, sheets.Mall);
  // None of the model's values, anywhere in the file.
  const all = unzip(file.bytes).map((f) => f.text).join("");
  for (const value of ["Dörr 1", ">0101<", "EI30", "EI60", ">2.1<", ">1.9<", ">g1<", "A-40-V-02"]) {
    assert.ok(!all.includes(value), value);
  }
});

test("a grouped table is written as it is grouped, and its mall says the grouping in the template's words", async () => {
  // A third door with the first one's class: a value doors share.
  const rows = [...ROWS, row("g4", [[NAME, "Dörr 4"], [TYPE, "D10"], [AREA, 1.5], [FIRE, "EI30"]])];
  const grouped = input({ rows, groupColumns: [TYPE] });
  const sheets = sheetsOf((await buildExport("xlsx", grouped)).bytes);
  assert.deepEqual(cellsOf(sheets.IfcDoor), [
    // No Name in a group's row: every door has its own, and it would be all of them in one cell. The
    // elements folded in under the group have it, and their GlobalId, after the group's columns.
    ["type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass', "st", "Name", "GlobalId"],
    // The group's area added, its classes once each, and how many it holds.
    ["D10", 5.7, "EI30, EI60", 3],
    // Its elements, each with its own value in the group's columns, in the order of their cells.
    ["D10", 1.5, "EI30", 1, "Dörr 4", "g4"],
    ["D10", 2.1, "EI30", 1, "Dörr 1", "g1"],
    ["D10", 2.1, "EI60", 1, "Dörr 3", "g3"],
    // The elements without a type are a group too, and it is last.
    ["", 1.9, "", 1],
    ["", 1.9, "", 1, "0101", "g2"],
  ]);
  // Excel's outline: the elements a level in and closed, the + beside the group's row above them.
  assert.deepEqual(foldsOf(sheets.IfcDoor), [[0, false], [0, false], [1, true], [1, true], [1, true], [0, false], [1, true]]);
  assert.ok(sheets.IfcDoor.includes('<sheetPr><outlinePr summaryBelow="0"/></sheetPr>') && sheets.IfcDoor.includes('outlineLevelRow="1"'));
  assert.ok(sheets.IfcDoor.includes('<row r="2" collapsed="1">') && sheets.IfcDoor.includes('<row r="3" outlineLevel="1" hidden="1">'));
  // A group's row is bold, an element's plain; and no filter, which would sort a group from its elements.
  const looks = looksOf(sheets.IfcDoor);
  assert.deepEqual([looks.A2, looks.B2, looks.D6, looks.A3, looks.E3], [STYLES.bold, STYLES.bold, STYLES.bold, undefined, undefined]);
  assert.ok(sheets.IfcDoor.includes("<pane ") && !sheets.IfcDoor.includes("<autoFilter "));
  // The rows that are not folded in are the table of groups, as the CSV and the mall's table have it.
  assert.deepEqual(unfolded(sheets.IfcDoor).slice(1), [["D10", 5.7, "EI30, EI60", 3], ["", 1.9, "", 1]]);
  const mall = sheetsOf((await buildExport("mall", grouped)).bytes).Mall;
  assert.equal(mall, sheets.Mall);
  const read = asThePipelineReads(mall);
  assert.deepEqual(read.types, ["GROUP", "SUM", "CONCAT", "COUNT"]);
  assert.deepEqual(read.names, ["type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass', "st"]);
  assert.ok(mall.includes('sqref="A4:D4"'));
  assert.equal(new TextDecoder().decode((await buildExport("csv", grouped)).bytes),
    'type.Name,BaseQuantities.GrossArea,"""Brand (BBR)"".Klass",st\r\nD10,5.7,"EI30, EI60",3\r\n,1.9,,1\r\n');
});

test("grouped on a column that is not shown, and a number the table does not sum gets its greatest", async () => {
  const grouped = input({ columns: [AREA, HEIGHT], groupColumns: [FIRE, TYPE], id: false });
  const sheets = sheetsOf((await buildExport("xlsx", grouped)).bytes);
  assert.deepEqual(asThePipelineReads(sheets.Mall).types, ["GROUP", "GROUP", "SUM", "MAX", "COUNT"]);
  assert.deepEqual(unfolded(sheets.IfcDoor), [
    ['"Brand (BBR)".Klass', "type.Name", "BaseQuantities.GrossArea", "BaseQuantities.Height", "st"],
    ["EI30", "D10", 2.1, 2100, 1],
    ["EI60", "D10", 2.1, 2040, 1],
    ["", "", 1.9, 2000, 1],
  ]);
  const one = sheetsOf((await buildExport("xlsx", input({ columns: [AREA, HEIGHT], groupColumns: [TYPE] }))).bytes);
  assert.deepEqual(unfolded(one.IfcDoor).slice(1), [["D10", 4.2, 2100, 2], ["", 1.9, 2000, 1]]);
});

test("what the eye has put out is in no export, and the mall's query leaves it out", async () => {
  const rows = [...ROWS, row("g4", [[NAME, "Dörr 4"], [TYPE, "D12"], [AREA, 1.5], [FIRE, "EI30"]])];
  const guid = (n) => `0UzbBx4f59PhCb2U_Q_cs${n}`;
  const real = rows.map((r, i) => ({ ...r, guid: guid(i) }));
  // One row hidden, of a table of elements: gone from the table, and the query names it.
  const one = input({ rows: real, hidden: new Set([guid(1)]) });
  assert.equal(new TextDecoder().decode((await buildExport("csv", one)).bytes).split("\r\n").length - 2, 3);
  const sheets = sheetsOf((await buildExport("xlsx", one)).bytes);
  assert.deepEqual(cellsOf(sheets.IfcDoor).slice(1).map((r) => r[0]), ["Dörr 1", "Dörr 3", "Dörr 4"]);
  assert.equal(asThePipelineReads(sheets.Mall).query, `IfcDoor, query:class=IfcDoor, ! ${guid(1)}`);
  // A whole group hidden, of a table grouped on the type: the query leaves the type out, in any model.
  const group = input({ rows: real, groupColumns: [TYPE], id: false, hidden: new Set([guid(0), guid(2)]) });
  const grouped = sheetsOf((await buildExport("xlsx", group)).bytes);
  assert.equal(asThePipelineReads(grouped.Mall).query, 'IfcDoor, query:class=IfcDoor, query:"type.Name" != "D10"');
  // (With one door a group the doors' names are back: a cell is then one element's.)
  assert.deepEqual(unfolded(grouped.IfcDoor).slice(1), [["D12", "Dörr 4", 1.5, "EI30", 1], ["", "0101", 1.9, "", 1]]);
  // Part of a group: its sum and count are of what is left, and the row is named.
  const part = input({ rows: real, groupColumns: [TYPE], id: false, hidden: new Set([guid(0)]) });
  const parted = sheetsOf((await buildExport("xlsx", part)).bytes);
  assert.equal(asThePipelineReads(parted.Mall).query, `IfcDoor, query:class=IfcDoor, ! ${guid(0)}`);
  assert.deepEqual(unfolded(parted.IfcDoor).slice(1), [["D10", "Dörr 3", 2.1, "EI60", 1], ["D12", "Dörr 4", 1.5, "EI30", 1], ["", "0101", 1.9, "", 1]]);
  // The group without a type has no value to leave out: its rows go one by one.
  const none = input({ rows: real, groupColumns: [TYPE], hidden: new Set([guid(1)]) });
  assert.equal(asThePipelineReads(sheetsOf((await buildExport("mall", none)).bytes).Mall).query, `IfcDoor, query:class=IfcDoor, ! ${guid(1)}`);
});

test("a class of the whole building with every row hidden is not asked for; and a query too long for a cell is no mall", async () => {
  const KLASS = column(ATTRIBUTES, CLASS_COLUMN);
  const of = (r, category, klass) => ({ ...r, category, values: { ...r.values, [KLASS.key]: klass } });
  const rows = [of(ROWS[0], "IFCDOOR", "IfcDoor"), of(ROWS[1], "IFCWINDOW", "IfcWindow"), of(ROWS[2], "IFCDOOR", "IfcDoor")];
  const whole = { className: "Alla klasser", classes: ["IfcWindow", "IfcDoor", "IfcSlab"], subclassed: false, columns: [KLASS, NAME, AREA], rows, groupColumns: [KLASS], id: false };
  const sheets = sheetsOf((await buildExport("xlsx", input({ ...whole, hidden: new Set(["g1", "g3"]) }))).bytes);
  // IfcSlab has no row here and stays: nothing of it was hidden.
  assert.equal(asThePipelineReads(sheets.Mall).query, "IfcSlab, IfcWindow");
  assert.deepEqual(unfolded(sheets["Alla klasser"]).slice(1), [["IfcWindow", "0101", 1.9, 1]]);
  // Every class hidden: a query of no class is none, so they stay (and their rows would go one by one, were
  // these names GlobalIds), and the table is empty.
  const all = sheetsOf((await buildExport("xlsx", input({ ...whole, classes: ["IfcWindow", "IfcDoor"], hidden: new Set(["g1", "g2", "g3"]) }))).bytes);
  assert.equal(asThePipelineReads(all.Mall).query, "IfcDoor, IfcWindow");
  assert.equal(cellsOf(all["Alla klasser"]).length, 1);

  // 1 400 rows hidden one by one are more than a cell of Excel holds.
  const guid = (n) => `0UzbBx4f59PhCb2U_Q${String(n).padStart(4, "0")}`;
  const many = Array.from({ length: 1500 }, (_, i) => row(guid(i), [[NAME, `Dörr ${i}`], [AREA, 1]]));
  const hidden = new Set(many.slice(0, 1400).map((r) => r.guid));
  await assert.rejects(buildExport("mall", input({ rows: many, hidden })), /1400 släckta rader/);
  // The table is written all the same, without the sheet that would be its mall.
  const table = sheetsOf((await buildExport("xlsx", input({ rows: many, hidden }))).bytes);
  assert.deepEqual(Object.keys(table), ["IfcDoor"]);
  assert.equal(cellsOf(table.IfcDoor).length, 101);
});

test("in English the sheet and the count are named in English, and the template's own words are the same", async () => {
  const file = await buildExport("mall", input({ t: (sv, en) => en, lang: "en", groupColumns: [TYPE] }));
  // The pipeline looks for "Template " whatever the language.
  assert.equal(file.name, "Template IfcDoor.xlsx");
  const sheets = sheetsOf(file.bytes);
  assert.deepEqual(Object.keys(sheets), ["Template"]);
  const rows = cellsOf(sheets.Template);
  assert.deepEqual([rows[0][0], rows[2][0]], ["IFC Query:", "IFC Excel Table:"]);
  assert.deepEqual(rows[3], ["GROUP", "SUM", "COUNT"]);
  assert.deepEqual(rows[4], ["type.Name", "BaseQuantities.GrossArea", "count"]);
});

test("what the IFC does not hold is in the table last, and not in the mall", async () => {
  const columns = [...COLUMNS, column(ATTRIBUTES, FILE_COLUMN), column("BIP", "id")];
  const rows = [{ ...ROWS[0], files: ["a.ifc", "b.ifc"], values: { ...ROWS[0].values, [columns[4].key]: "a.ifc, b.ifc", [columns[5].key]: "7" } }];
  const file = await buildExport("xlsx", input({ columns, rows, subclassed: false }));
  // Several files: the class alone names the file.
  assert.equal(file.name, "IfcDoor.xlsx");
  const sheets = sheetsOf(file.bytes);
  assert.deepEqual(cellsOf(sheets.IfcDoor), [
    ["Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass', "GlobalId", "Modell", "BIP · id"],
    ["Dörr 1", "D10", 2.1, "EI30", "g1", "a.ifc, b.ifc", "7"],
  ]);
  const read = asThePipelineReads(sheets.Mall);
  // A class with none under it is asked for by its name alone.
  assert.equal(read.query, "IfcDoor");
  assert.deepEqual(read.names, ["Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass', "GlobalId"]);
});

test("the whole building is written as any table: its classes in the query, and the class and the storey as columns", async () => {
  const KLASS = column(ATTRIBUTES, CLASS_COLUMN);
  const STOREY = column(ATTRIBUTES, STOREY_COLUMN);
  const at = (r, klass, storey) => ({ ...r, values: { ...r.values, [KLASS.key]: klass, [STOREY.key]: storey } });
  const rows = [at(ROWS[0], "IfcDoor", "Plan 2"), at(ROWS[1], "IfcWindow", "Plan 10"), at(ROWS[2], "IfcDoor", "Plan 10")];
  const whole = input({ className: "Alla klasser", classes: ["IfcWindow", "IfcDoor"], subclassed: false, columns: [KLASS, NAME, AREA], rows, groupColumns: [STOREY, KLASS], id: false });
  // Named for what it is, not for a class.
  const mall = await buildExport("mall", whole);
  assert.equal(mall.name, "Template Alla klasser.xlsx");
  const table = await buildExport("xlsx", whole);
  assert.equal(table.name, "A-40-V-02 - Alla klasser.xlsx");
  const sheets = sheetsOf(table.bytes);
  assert.deepEqual(Object.keys(sheets), ["Alla klasser", "Mall"]);
  const read = asThePipelineReads(sheets.Mall);
  assert.equal(read.query, "IfcDoor, IfcWindow");
  assert.deepEqual(read.types, ["GROUP", "GROUP", "CONCAT", "SUM", "COUNT"]);
  assert.deepEqual(read.names, ["storey.Name", "class", "Name", "BaseQuantities.GrossArea", "st"]);
  assert.deepEqual(unfolded(sheets["Alla klasser"]), [
    ["storey.Name", "class", "Name", "BaseQuantities.GrossArea", "st"],
    // Plan 2 before Plan 10: the digits of a storey's name as a number.
    ["Plan 2", "IfcDoor", "Dörr 1", 2.1, 1],
    ["Plan 10", "IfcDoor", "Dörr 3", 2.1, 1],
    ["Plan 10", "IfcWindow", "0101", 1.9, 1],
  ]);
});

test("a table with no rows is still a mall: its columns", async () => {
  const file = await buildExport("mall", input({ rows: [] }));
  assert.equal(file.name, "Template IfcDoor.xlsx");
  assert.deepEqual(asThePipelineReads(sheetsOf(file.bytes).Mall).names, ["Name", "type.Name", "BaseQuantities.GrossArea", '"Brand (BBR)".Klass', "GlobalId"]);
  // And a table of no rows is its headings.
  assert.equal(new TextDecoder().decode((await buildExport("csv", input({ rows: [] }))).bytes), 'Name,type.Name,BaseQuantities.GrossArea,"""Brand (BBR)"".Klass",GlobalId\r\n');
});

test("a file's name is made safe for Windows", () => {
  assert.equal(fileName('A<b>:"c"/d\\e|f?g*h. '), "A_b___c__d_e_f_g_h");
  assert.equal(fileName(""), "tabell");
});
