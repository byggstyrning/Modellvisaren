import { test } from "node:test";
import assert from "node:assert/strict";
import { MALL_GROUP, buildExport, cellText, readMall, tableFromMall } from "../src/sheet/mall.js";
import { tableBuilder } from "../src/sheet/rows.js";
import { contextOf, readQuery, selectRows } from "../src/sheet/selector.js";
import { zip } from "../src/sheet/zip.js";

// A mall opened in the table (mall.js readMall, tableFromMall): read as tools/table_from_mall.py reads one, the
// table set up as it says, and written out again as it said. tools/check_ifccsv.py holds the tables so made to
// the script's, byte for byte, on a model made there.

const xmlText = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** A workbook as Excel and openpyxl write one: its texts in a shared table, in runs, the mall not the first sheet. */
async function sharedWorkbook(rows, { active = 0, sheets = 1 } = {}) {
  const strings = [];
  const index = (text) => (strings.includes(text) ? strings.indexOf(text) : strings.push(text) - 1);
  const letters = "ABCDEFGH";
  const sheetXml = (cells) => '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    + cells.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => (v === null || v === undefined ? ""
      : typeof v === "number" ? `<c r="${letters[c]}${r + 1}"><v>${v}</v></c>`
        : `<c r="${letters[c]}${r + 1}" t="s"><v>${index(v)}</v></c>`)).join("")}</row>`).join("")
    + "</sheetData></worksheet>";
  const parts = Array.from({ length: sheets }, (_, i) => sheetXml(i === sheets - 1 ? rows : [["something else"]]));
  return zip([
    {
      name: "xl/workbook.xml",
      data: '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        + `<bookViews><workbookView activeTab="${active}"/></bookViews><sheets>`
        + parts.map((_, i) => `<sheet name="Blad${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + "</sheets></workbook>",
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + parts.map((_, i) => `<Relationship Id="rId${i + 1}" Target="/xl/worksheets/sheet${i + 1}.xml"/>`).join("") + "</Relationships>",
    },
    ...parts.map((data, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data })),
    {
      name: "xl/sharedStrings.xml",
      data: '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + strings.map((s) => `<si><r><t xml:space="preserve">${xmlText(s.slice(0, 2))}</t></r><r><t>${xmlText(s.slice(2))}</t></r><rPh><t>x</t></rPh></si>`).join("")
        + "</sst>",
    },
  ]);
}

test("a mall is read as the pipeline's script reads one: the sheet that begins IFC Query, B1, and rows 4 to 6", async () => {
  const bytes = await sharedWorkbook([
    ["IFC Query:", "IfcProduct, BIP.ContractID = '4401 Gipsväggar'"], [], ["IFC Excel Table:"],
    ["GROUP", "SUM", null, "COUNT", " Link "],
    ["BIP.TypeID", "BIP.Area", null, "st", "GlobalId"],
    [null, "scale({{value}},0.001, 1)", null, null, "https://x.test/{{value}}"],
  ], { active: 0, sheets: 2 });
  const mall = await readMall(bytes, "C:\\malls\\Template 4401 Gipsväggar.xlsx");
  assert.deepEqual(mall, {
    name: "4401 Gipsväggar", query: "IfcProduct, BIP.ContractID = '4401 Gipsväggar'", sheet: "Blad2",
    columns: [
      { type: "GROUP", name: "BIP.TypeID", format: "" }, { type: "SUM", name: "BIP.Area", format: "scale({{value}},0.001, 1)" },
      { type: "COUNT", name: "st", format: "" }, { type: "Link", name: "GlobalId", format: "https://x.test/{{value}}" },
    ],
  });
});

test("a mall that says what cannot be is refused, with where", async () => {
  await assert.rejects(readMall(await sharedWorkbook([["IFC Query:", "IfcWall"], [], [], ["SUM"], [], []]), "Template x.xlsx"), /Column A .*a type and no name in row 5/);
  await assert.rejects(readMall(await sharedWorkbook([["IFC Query:"]]), "Template x.xlsx"), /holds no query/);
  await assert.rejects(readMall(await sharedWorkbook([["IFC Query:", "IfcWall"]]), "Template x.xlsx"), /names no columns/);
  await assert.rejects(readMall(new Uint8Array([1, 2, 3]), "x.xlsx"), /not a zip/);
  assert.deepEqual([null, true, 3n, 2.0, 2.5, "x"].map(cellText), ["", "TRUE", "3", "2", "2.5", "x"]);
});

const guid = (prefix) => prefix.padEnd(22, "a");
const WALLS = [
  { guid: guid("0wall1"), type: "IV 70", name: "Vägg 9", area: 13.35, width: 1010, fire: "EI30" },
  { guid: guid("1wall2"), type: "IV 70", name: "Vägg 10", area: 0.3, width: 1010, fire: "EI60" },
  { guid: guid("2wall3"), type: "YV 200", name: "Ångvägg", area: 2.5, width: 2500, fire: "EI60" },
].map((w) => ({
  guid: w.guid, category: "IFCWALL", type: w.type, storey: "Plan 1", model: 1, file: "a.ifc",
  attributes: [{ name: "Name", value: w.name }], typeAttributes: [{ name: "Name", value: w.type }],
  groups: [{
    name: "Kinds",
    origin: "instance",
    properties: [{ name: "Area", value: String(w.area), number: true }, { name: "Width", value: String(w.width), number: true }, { name: "Fire Rating", value: w.fire }],
  }],
}));
const NAMES = new Map([["IFCWALL", "IfcWall"]]);

/** The table a mall sets up over the walls, and what the page hands an export of it: `{ set, x }`. */
function setUp(mall) {
  const built = tableBuilder({ classes: NAMES }).add(WALLS).table();
  const ctx = contextOf(built.columns, { classNames: NAMES });
  const rows = selectRows(readQuery(mall.query), built.rows, ctx);
  const set = tableFromMall(mall, { columns: built.columns, rows }, ctx);
  const hidden = new Set(set.layout.hiddenColumns);
  const chosen = new Set(set.layout.chosen);
  return {
    set,
    x: {
      t: (sv) => sv, lang: "sv", className: mall.name, classes: ["IfcWall"], rows, models: ["a.ifc"], app: "test", now: new Date(2026, 10, 11),
      columns: set.columns.filter((c) => (c.opt ? chosen.has(c.key) : !hidden.has(c.key))),
      groupColumns: set.layout.groupBy.map((key) => set.columns.find((c) => c.key === key)),
      formats: set.layout.formats, types: set.layout.types, countName: set.layout.countName, mall: { query: mall.query },
    },
  };
}

test("a mall sets the table up: its columns in its order, grouped on its GROUP columns, its words and formats kept", async () => {
  const mall = {
    name: "Väggar",
    query: "IfcWall, Kinds.Width > 1000",
    columns: [
      { type: "GROUP", name: "type.Name", format: "" }, { type: "AVERAGE", name: "Kinds.Area", format: "round({{value}}, 0.1)" },
      { type: "Link", name: "/Kin.*/.Width", format: "" }, { type: "COUNT", name: "Antal", format: "" },
      { type: "CONCAT", name: 'Kinds."Fire Rating"', format: "lower({{value}})" },
    ],
  };
  const { set, x } = setUp(mall);
  assert.deepEqual(set.missing, []);
  assert.deepEqual(x.columns.map((c) => c.name), ["Typ", "Area", "/Kin.*/.Width", "Antal", "Fire Rating"]);
  assert.equal(x.columns[2].group, MALL_GROUP, "a pattern is a column of its own");
  assert.deepEqual(x.groupColumns.map((c) => c.name), ["Typ"]);
  assert.equal(set.layout.countName, "Antal");

  const csv = new TextDecoder().decode((await buildExport("csv", x)).bytes);
  // The mean of 13.35 and 0.3 is 6.825, to the nearest 0.1 half to even: 6.8. Link takes the least GlobalId's value.
  assert.equal(csv, 'type.Name,Kinds.Area,/Kin.*/.Width,Antal,"Kinds.""Fire Rating"""\r\nIV 70,6.8,1010,2,"ei30, ei60"\r\nYV 200,2.5,2500,1,ei60\r\n');

  // Written again, the mall says what it said.
  const again = await readMall((await buildExport("mall", x)).bytes, "Template Väggar.xlsx");
  assert.deepEqual(again, { ...mall, sheet: "Mall" });
});

test("a mall's query is the export's, with what the eye puts out left out of every list of it", async () => {
  const mall = {
    name: "Två", query: "IfcWall, Kinds.Width = 1010 + IfcWall, Name = Ångvägg",
    columns: [{ type: "GROUP", name: "Name", format: "" }, { type: "GROUP", name: "GlobalId", format: "" }],
  };
  const { set, x } = setUp(mall);
  assert.deepEqual(set.layout.groupBy, [], "GROUP on the GlobalId too is a row an element");
  assert.equal(x.rows.length, 3);
  const out = await buildExport("mall", { ...x, hidden: new Set([WALLS[0].guid]) });
  const read = await readMall(out.bytes, out.name);
  assert.equal(read.query, `IfcWall, Kinds.Width = 1010, ! ${WALLS[0].guid} + IfcWall, Name = Ångvägg, ! ${WALLS[0].guid}`);
  assert.equal(out.name, "Template Två.xlsx");
});

test("a path the table cannot read stays a column, without values, and is said", () => {
  const { set, x } = setUp({ name: "x", query: "IfcWall", columns: [{ type: "", name: "Name", format: "" }, { type: "", name: "container.Name", format: "" }] });
  assert.deepEqual(set.missing.map((m) => m.name), ["container.Name"]);
  assert.deepEqual(x.columns.map((c) => c.name), ["Name", "container.Name"]);
  assert.ok(x.rows.every((row) => row.values[x.columns[1].key] === undefined));
});

test("a format set in the table is row 6 of its mall, and the table written out goes through it", async () => {
  const { x } = setUp({ name: "y", query: "IfcWall", columns: [{ type: "GROUP", name: "type.Name", format: "" }, { type: "SUM", name: "Kinds.Area", format: "" }] });
  const area = x.columns[1].key;
  const withFormat = { ...x, formats: { [area]: "scale({{value}}, 10, 0)" } };
  // 13.65 x 10 is 136.5, which Python rounds to even: 136.
  assert.equal(new TextDecoder().decode((await buildExport("csv", withFormat)).bytes), "type.Name,Kinds.Area\r\nIV 70,136\r\nYV 200,25\r\n");
  const read = await readMall((await buildExport("mall", withFormat)).bytes, "Template y.xlsx");
  assert.deepEqual(read.columns.map((c) => c.format), ["", "scale({{value}}, 10, 0)"]);
});
