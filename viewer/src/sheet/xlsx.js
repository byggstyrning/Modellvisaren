/**
 * An Excel workbook (.xlsx), written by hand: the few XML parts Excel asks
 * for, in a zip (zip.js).
 *
 * No library, for the reason zip.js gives; what a table needs of the format is
 * small. A cell is a number or a text and nothing else: no formula is ever
 * written, so a value that begins with `=` is the text it is. Text is written
 * in the cell itself (inline), not in a shared table: one pass, and Excel,
 * pandas and openpyxl all read it.
 *
 * A sheet: `{ name, rows, widths?, freeze?, filter?, texts?, lists? }`
 *   rows     lists of cells; a cell is a number, a text, null or "" for none,
 *            or `{ value, style }` with a style of STYLES
 *   widths   the columns' widths, in characters (the rest are Excel's own)
 *   freeze   the top rows that stay when the sheet is scrolled
 *   filter   the first row is a heading with a filter on every column
 *   texts    numbers kept as text are meant so (Tag "3496806"): no warning
 *   lists    cells that take one of a few words, each `{ ref: "C18:C40", values: [...], open? }`:
 *            Excel offers the words in the cell, and refuses another unless the list is `open`
 */

import { zip } from "./zip.js";

/** The looks a cell can have, by name: their place in styles.xml's cellXfs. */
export const STYLES = { plain: 0, head: 1, title: 2, bold: 3, code: 4, muted: 5, italic: 6, name: 7 };

const MAX_ROWS = 1048576;
const MAX_COLUMNS = 16384;
const MAX_TEXT = 32767;

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";

/**
 * Text as XML holds it: without the characters XML 1.0 has no place for (a
 * property can hold anything), and with two things said so that they read
 * back. A carriage return is written as the reference `&#13;`: left as it is,
 * XML reads CR LF as one LF and the value is no longer the model's (a two-line
 * BSAB code in a real file). Not Excel's own `_x000D_`: Excel reads both, but
 * openpyxl and pandas - IfcCSV's readers - hand `_x000D_` back as those seven
 * characters, and the reference is what openpyxl itself writes. And a text
 * that holds `_x0041_` gets its underscore escaped, or Excel shows the letter A.
 */
function xml(text) {
  return String(text)
    .replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/_x([0-9A-Fa-f]{4})_/g, "_x005F_x$1_")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\r/g, "&#13;");
}

/** A column's letters: 0 is A, 26 is AA. */
export function columnName(index) {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/**
 * Names Excel takes for sheets: at most 31 characters, none of `\ / ? * [ ] :`,
 * no apostrophe at either end, none empty and no two alike (it compares them
 * without case).
 */
export function sheetNames(names) {
  const taken = new Set();
  return names.map((wanted, i) => {
    const base = String(wanted ?? "").replace(/[\\/?*[\]:]/g, "_").replace(/^'+|'+$/g, "").trim().slice(0, 31) || `Sheet${i + 1}`;
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    taken.add(name.toLowerCase());
    return name;
  });
}

/** One sheet's XML, in pieces of some hundred rows: a large table is never one string. */
function sheetXml(sheet) {
  const rows = sheet.rows;
  if (rows.length > MAX_ROWS) {
    throw new Error(`${rows.length} rows: an Excel sheet holds ${MAX_ROWS}`);
  }
  const columns = rows.reduce((most, row) => Math.max(most, row.length), 0);
  if (columns > MAX_COLUMNS) {
    throw new Error(`${columns} columns: an Excel sheet holds ${MAX_COLUMNS}`);
  }
  const last = `${columnName(Math.max(0, columns - 1))}${Math.max(1, rows.length)}`;
  const letters = Array.from({ length: columns }, (_, i) => columnName(i));

  // `levels`: how deep each row is folded in (0: not at all), row by row. A row at a level is closed to
  // begin with, under the row above it that is at a lesser one: Excel's own outline, its + in the margin.
  const levels = sheet.levels ?? [];
  const deepest = levels.reduce((most, level) => Math.max(most, level || 0), 0);
  let head = `${HEAD}<worksheet xmlns="${MAIN}">${deepest > 0 ? '<sheetPr><outlinePr summaryBelow="0"/></sheetPr>' : ""}<dimension ref="A1:${last}"/>`;
  head += sheet.freeze
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sheet.freeze}" topLeftCell="A${sheet.freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  head += `<sheetFormatPr defaultRowHeight="15"${deepest > 0 ? ` outlineLevelRow="${deepest}"` : ""}/>`;
  if (sheet.widths?.length > 0) {
    head += `<cols>${sheet.widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>`;
  }
  head += "<sheetData>";

  const pieces = [head];
  let piece = "";
  rows.forEach((row, r) => {
    let cells = "";
    row.forEach((given, c) => {
      const styled = given !== null && typeof given === "object";
      const value = styled ? given.value : given;
      const style = styled && STYLES[given.style] ? ` s="${STYLES[given.style]}"` : "";
      if (typeof value === "number" && Number.isFinite(value)) {
        cells += `<c r="${letters[c]}${r + 1}"${style}><v>${value}</v></c>`;
      } else if (value !== null && value !== undefined && value !== "") {
        cells += `<c r="${letters[c]}${r + 1}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(String(value).slice(0, MAX_TEXT))}</t></is></c>`;
      }
    });
    const level = levels[r] || 0;
    const fold = `${level > 0 ? ` outlineLevel="${level}" hidden="1"` : ""}${(levels[r + 1] || 0) > level ? ' collapsed="1"' : ""}`;
    piece += `<row r="${r + 1}"${fold}>${cells}</row>`;
    if ((r + 1) % 500 === 0) {
      pieces.push(piece);
      piece = "";
    }
  });
  let tail = `${piece}</sheetData>`;
  if (sheet.filter && rows.length > 0 && columns > 0) {
    tail += `<autoFilter ref="A1:${last}"/>`;
  }
  if (sheet.lists?.length > 0) {
    // The words in the formula itself, in quotes: no other cells to point at, and at most 255 characters.
    tail += `<dataValidations count="${sheet.lists.length}">${sheet.lists.map((list) =>
      `<dataValidation type="list" allowBlank="1"${list.open ? "" : ' showErrorMessage="1"'} sqref="${list.ref}"><formula1>${xml(`"${list.values.join(",")}"`)}</formula1></dataValidation>`).join("")}</dataValidations>`;
  }
  if (sheet.texts && rows.length > 0 && columns > 0) {
    tail += `<ignoredErrors><ignoredError sqref="A1:${last}" numberStoredAsText="1"/></ignoredErrors>`;
  }
  pieces.push(`${tail}</worksheet>`);
  return pieces;
}

/**
 * The looks of STYLES, in their order: the heading of a table (bold on grey,
 * a line under it), a title, bold, code (a fixed-width face), muted (grey),
 * italic, and a name: bold italic, centred, in a box - the look of the row of
 * attribute names in the mall (mall.js), which is the look of the template it
 * follows.
 */
const STYLES_XML = `${HEAD}<styleSheet xmlns="${MAIN}">`
  + '<fonts count="7">'
  + '<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>'
  + '<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>'
  + '<font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font>'
  + '<font><sz val="10"/><name val="Consolas"/><family val="3"/></font>'
  + '<font><sz val="11"/><color rgb="FF707070"/><name val="Calibri"/><family val="2"/></font>'
  + '<font><i/><sz val="11"/><name val="Calibri"/><family val="2"/></font>'
  + '<font><b/><i/><sz val="11"/><name val="Calibri"/><family val="2"/></font>'
  + "</fonts>"
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFE7E6E6"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border>'
  + '<border><left/><right/><top/><bottom style="thin"><color rgb="FF808080"/></bottom><diagonal/></border>'
  + '<border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right>'
  + '<top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="8">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>'
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="0" fontId="6" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">'
  + '<alignment horizontal="center" vertical="top"/></xf>'
  + "</cellXfs>"
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + "</styleSheet>";

/**
 * The workbook's parts: `[{ name, data }]`, zip.js's files. `creator` and
 * `created` (a Date) go into the file's properties.
 */
export function workbookParts(sheets, { creator = "", created = new Date() } = {}) {
  const names = sheetNames(sheets.map((sheet) => sheet.name));
  const stamp = created.toISOString().replace(/\.\d+Z$/, "Z");
  return [
    {
      // First in the zip: what every other part is.
      name: "[Content_Types].xml",
      data: `${HEAD}<Types xmlns="${PACKAGE}/content-types">`
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        + names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")
        + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        + '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
        + "</Types>",
    },
    {
      name: "_rels/.rels",
      data: `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">`
        + `<Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/>`
        + `<Relationship Id="rId2" Type="${PACKAGE}/relationships/metadata/core-properties" Target="docProps/core.xml"/>`
        + `<Relationship Id="rId3" Type="${RELS}/extended-properties" Target="docProps/app.xml"/>`
        + "</Relationships>",
    },
    {
      name: "docProps/core.xml",
      data: `${HEAD}<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"`
        + ' xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        + `<dc:creator>${xml(creator)}</dc:creator>`
        + `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created>`
        + `<dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified>`
        + "</cp:coreProperties>",
    },
    {
      name: "docProps/app.xml",
      data: `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">`
        + `<Application>${xml(creator)}</Application></Properties>`,
    },
    {
      name: "xl/workbook.xml",
      data: `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><bookViews><workbookView/></bookViews><sheets>`
        + names.map((name, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")
        + "</sheets></workbook>",
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">`
        + names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")
        + `<Relationship Id="rId${names.length + 1}" Type="${RELS}/styles" Target="styles.xml"/>`
        + "</Relationships>",
    },
    { name: "xl/styles.xml", data: STYLES_XML },
    ...sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(sheet) })),
  ];
}

/** The workbook's bytes. */
export function toXlsx(sheets, options = {}) {
  return zip(workbookParts(sheets, options), { date: options.created ?? new Date() });
}
