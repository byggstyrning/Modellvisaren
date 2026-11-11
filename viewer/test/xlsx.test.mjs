import { test } from "node:test";
import assert from "node:assert/strict";
import { unzip } from "./unzip.mjs";
import { crc32, zip } from "../src/sheet/zip.js";
import { STYLES, columnName, sheetNames, toXlsx, workbookParts } from "../src/sheet/xlsx.js";

test("a zip reads back whole: every file, its name, its CRC, deflated where that is smaller", async () => {
  const long = "samma rad igen och igen\n".repeat(400);
  const bytes = await zip([
    { name: "LÄS MIG.txt", data: "hej" },
    { name: "mapp/lång.txt", data: [long.slice(0, 1000), new TextEncoder().encode(long.slice(1000))] },
    { name: "tom.txt", data: "" },
  ], { date: new Date(2026, 10, 10, 14, 30, 8) });
  const files = unzip(bytes);
  assert.deepEqual(files.map((f) => f.name), ["LÄS MIG.txt", "mapp/lång.txt", "tom.txt"]);
  assert.equal(files[0].text, "hej");
  assert.equal(files[1].text, long);
  assert.equal(files[2].text, "");
  // A long repetitive file is deflated; three letters are not worth it and go in as they are.
  assert.deepEqual(files.map((f) => f.method), [0, 8, 0]);
  assert.ok(bytes.length < long.length / 4);
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("columns are lettered as Excel letters them, and sheets get names it takes", () => {
  assert.deepEqual([0, 25, 26, 27, 701, 702, 16383].map(columnName), ["A", "Z", "AA", "AB", "ZZ", "AAA", "XFD"]);
  assert.deepEqual(sheetNames(["IfcDoor", "Mall", "mall", "a/b:c*d?[e]", "'quoted'", "", "x".repeat(40)]),
    ["IfcDoor", "Mall", "mall (2)", "a_b_c_d__e_", "quoted", "Sheet6", "x".repeat(31)]);
});

const part = (parts, name) => {
  const found = parts.find((p) => p.name === name);
  return Array.isArray(found.data) ? found.data.join("") : found.data;
};

test("a workbook's parts name each other, and a sheet holds numbers as numbers and text as text", () => {
  const parts = workbookParts([
    {
      name: "IfcDoor",
      rows: [
        [{ value: "GlobalId", style: "head" }, { value: "Name", style: "head" }, { value: "BaseQuantities.Height", style: "head" }],
        ["2p2fyA1rv0lBPkeXr7JLAn", "0101", 2510],
        ["g2", "", 0.5],
        ["g3", null, 1e-7],
      ],
      widths: [24, 12],
      freeze: 1,
      filter: true,
      texts: true,
    },
    { name: "Mall", rows: [[{ value: "Mall", style: "title" }], [], ["=1+1"]] },
  ], { creator: "Modellvisaren 1.0.40", created: new Date(Date.UTC(2026, 10, 10, 13, 30, 8)) });

  // The list of what every part is comes first in the file, as Excel expects of a workbook.
  assert.equal(parts[0].name, "[Content_Types].xml");
  assert.deepEqual(parts.map((p) => p.name).sort(), [
    "[Content_Types].xml", "_rels/.rels", "docProps/app.xml", "docProps/core.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml",
    "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml",
  ]);
  for (const name of ["/xl/workbook.xml", "/xl/worksheets/sheet1.xml", "/xl/worksheets/sheet2.xml", "/xl/styles.xml", "/docProps/core.xml"]) {
    assert.ok(part(parts, "[Content_Types].xml").includes(`PartName="${name}"`), name);
  }
  assert.ok(part(parts, "xl/workbook.xml").includes('<sheet name="IfcDoor" sheetId="1" r:id="rId1"/><sheet name="Mall" sheetId="2" r:id="rId2"/>'));
  assert.ok(part(parts, "xl/_rels/workbook.xml.rels").includes('Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"'));
  assert.ok(part(parts, "docProps/core.xml").includes("<dc:creator>Modellvisaren 1.0.40</dc:creator>"));
  assert.ok(part(parts, "docProps/core.xml").includes("2026-11-10T13:30:08Z"));

  const sheet = part(parts, "xl/worksheets/sheet1.xml");
  assert.ok(sheet.includes('<dimension ref="A1:C4"/>'));
  assert.ok(sheet.includes('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'));
  assert.ok(sheet.includes('<cols><col min="1" max="1" width="24" customWidth="1"/><col min="2" max="2" width="12" customWidth="1"/></cols>'));
  assert.ok(sheet.includes(`<c r="A1" s="${STYLES.head}" t="inlineStr"><is><t xml:space="preserve">GlobalId</t></is></c>`));
  // A name of digits is text, and stays "0101"; a height is a number.
  assert.ok(sheet.includes('<row r="2"><c r="A2" t="inlineStr"><is><t xml:space="preserve">2p2fyA1rv0lBPkeXr7JLAn</t></is></c>'
    + '<c r="B2" t="inlineStr"><is><t xml:space="preserve">0101</t></is></c><c r="C2"><v>2510</v></c></row>'));
  // Nothing is no cell at all.
  assert.ok(sheet.includes('<row r="3"><c r="A3" t="inlineStr"><is><t xml:space="preserve">g2</t></is></c><c r="C3"><v>0.5</v></c></row>'));
  assert.ok(sheet.includes('<c r="C4"><v>1e-7</v></c>'));
  assert.ok(sheet.includes('<autoFilter ref="A1:C4"/><ignoredErrors><ignoredError sqref="A1:C4" numberStoredAsText="1"/></ignoredErrors></worksheet>'));
  // No formula is ever written: what begins with = is the text it is.
  const second = part(parts, "xl/worksheets/sheet2.xml");
  assert.ok(second.includes('<c r="A3" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>'));
  assert.ok(!second.includes("<f>") && !sheet.includes("<f>"));
  assert.ok(!second.includes("autoFilter") && !second.includes("<pane"));
});

test("text is written so that it reads back as it was: markup, a carriage return, an escape that is not one, what XML cannot hold", () => {
  const odd = `a<b>&"c" two${"\r\n"}lines _x0041_ ${String.fromCharCode(1)}bell${String.fromCharCode(0xd800)} å 😀`;
  const sheet = part(workbookParts([{ name: "s", rows: [[odd]] }]), "xl/worksheets/sheet1.xml");
  assert.ok(sheet.includes("a&lt;b&gt;&amp;&quot;c&quot; two&#13;\nlines _x005F_x0041_ bell å 😀</t>"));
});

test("cells that take one of a few words offer them in Excel", () => {
  const sheet = part(workbookParts([{
    name: "s", rows: [["group"], ["SUM"]], filter: true, texts: true, lists: [{ ref: "A2:A9", values: ["NONE", "SUM", "A&B"] }],
  }]), "xl/worksheets/sheet1.xml");
  // After the filter and before the ignored errors: the order Excel wants a sheet's parts in.
  assert.ok(sheet.includes('<autoFilter ref="A1:A2"/><dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="A2:A9">'
    + "<formula1>&quot;NONE,SUM,A&amp;B&quot;</formula1></dataValidation></dataValidations><ignoredErrors>"));
});

test("a mall's looks are among the styles, an empty row keeps its place, and a list can take other words", () => {
  const parts = workbookParts([{
    name: "Mall",
    rows: [["IFC Query:", { value: "IfcDoor", style: "italic" }], [], [{ value: "Name", style: "name" }]],
    lists: [{ ref: "A3:A3", values: ["GROUP", "SUM"], open: true }],
  }]);
  const sheet = part(parts, "xl/worksheets/sheet1.xml");
  assert.ok(sheet.includes(`<c r="B1" s="${STYLES.italic}" t="inlineStr">`) && sheet.includes(`<c r="A3" s="${STYLES.name}" t="inlineStr">`));
  // An empty row is a row all the same: the rows after it keep their numbers.
  assert.ok(sheet.includes('<row r="2"></row><row r="3">'));
  // Offered, not enforced: no error for a word that is not in the list.
  assert.ok(sheet.includes('<dataValidation type="list" allowBlank="1" sqref="A3:A3"><formula1>&quot;GROUP,SUM&quot;</formula1>'));

  const styles = part(parts, "xl/styles.xml");
  const xfs = [...styles.match(/<cellXfs count="\d+">(.*?)<\/cellXfs>/s)[1].matchAll(/<xf [^>]*?(?:\/>|>.*?<\/xf>)/gs)].map((m) => m[0]);
  const fonts = [...styles.matchAll(/<font>(.*?)<\/font>/gs)].map((m) => m[1]);
  // As many looks as STYLES names, and every count says what is there: Excel repairs a file where one does not.
  assert.equal(xfs.length, Object.keys(STYLES).length);
  assert.equal(Number(styles.match(/<cellXfs count="(\d+)">/)[1]), xfs.length);
  assert.equal(Number(styles.match(/<fonts count="(\d+)">/)[1]), fonts.length);
  assert.equal(Number(styles.match(/<borders count="(\d+)">/)[1]), [...styles.matchAll(/<border>/g)].length);
  const fontOf = (xf) => fonts[Number(/fontId="(\d+)"/.exec(xf)[1])];
  assert.ok(fontOf(xfs[STYLES.italic]).startsWith("<i/>"));
  // A name: bold italic, centred, a line on every side.
  const name = xfs[STYLES.name];
  assert.ok(fontOf(name).startsWith("<b/><i/>") && name.includes('<alignment horizontal="center" vertical="top"/>'));
  const border = [...styles.matchAll(/<border>(.*?)<\/border>/gs)][Number(/borderId="(\d+)"/.exec(name)[1])][1];
  assert.equal([...border.matchAll(/style="thin"/g)].length, 4);
});

test("a large sheet is written in pieces, and too large a one is refused with the reason", () => {
  const rows = Array.from({ length: 1201 }, (_, i) => [`g${i}`, i]);
  const data = workbookParts([{ name: "s", rows }]).find((p) => p.name === "xl/worksheets/sheet1.xml").data;
  assert.ok(Array.isArray(data) && data.length >= 4);
  assert.equal((data.join("").match(/<row /g) ?? []).length, 1201);
  assert.throws(() => workbookParts([{ name: "s", rows: { length: 1048577, reduce: () => 1 } }]), /an Excel sheet holds 1048576/);
});

test("the workbook is a zip of its parts", async () => {
  const bytes = await toXlsx([{ name: "IfcDoor", rows: [["GlobalId"], ["g1"]] }], { created: new Date(2026, 10, 10) });
  const files = unzip(bytes);
  assert.equal(files[0].name, "[Content_Types].xml");
  assert.ok(files.find((f) => f.name === "xl/worksheets/sheet1.xml").text.includes(">g1</t>"));
});
