/**
 * The table written out, and its mall (docs/BESLUT.md 25).
 *
 *   xlsx   the table as the person has set it up, as an Excel workbook: the
 *          table, and a second sheet that says what the table is
 *   csv    the table alone, as IfcCSV writes a CSV
 *   mall   the same workbook WITHOUT the values: the table's headings, and the
 *          sheet that says what the table is. From it the table is made again
 *          from an IFC file, in a pipeline (tools/table_from_mall.py).
 *
 * "What the table is" is its design in IfcCSV's terms (ifccsv.js `designOf`):
 * which elements (the query), and for every column its IfcCSV attribute, where
 * in the IFC that stands, and how the column is grouped, summed and ordered.
 * That sheet is written to be read by a person AND by the script: the words in
 * its first column and in the row over the columns are the script's, and the
 * values beside them can be changed in Excel.
 *
 * Pure but for the clock handed in: `buildExport` is given everything and
 * gives back a file's name and bytes.
 */

import { CHECKED_WITH, GROUPINGS, SORTS, SUMMARIES, designOf, queryOf, tableOf, toCsv } from "./ifccsv.js";
import { columnName, toXlsx } from "./xlsx.js";

/** The mall's own format, for the script that reads it: raised when the script must read it another way. */
export const MALL_FORMAT = 1;

/**
 * The words the script looks for (tools/table_from_mall.py): the settings by
 * the word in column A, the columns by the words in the row above them. They
 * are IfcCSV's own names for the same things, never translated.
 */
export const COLUMN_WORDS = ["attribute", "header", "group", "varies_value", "summary", "sort", "sort_rank", "formatting", "ifc", "ifc_set", "ifc_name"];

/** A name Windows takes for a file: none of its reserved characters, no dot or space at the end, not too long. */
export function fileName(text) {
  return String(text).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 120) || "tabell";
}

const two = (n) => String(n).padStart(2, "0");
const dayOf = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;

/**
 * Everything the three exports share, worked out once from what the page
 * hands in:
 *
 *   t             `(sv, en) => text`, and `lang` "sv" or "en"
 *   className     the IFC class of the table (IfcDoor)
 *   subclassed    the schema has classes under it (engine/schema.js)
 *   columns, rows, sort, groupColumns, search   the table as arranged (table.js `arrangement`)
 *   total         every row of the class, before the sheet's box and the search
 *   onSheet       the sheet the rows were held to, its name, or null
 *   models        the names of the open IFC files (for a table with no rows to say it)
 *   app           the app's name and version, for the files' "made with"
 *   now           a Date
 */
function gather(x) {
  const { t, className, rows } = x;
  const design = designOf({
    columns: x.columns,
    groupColumns: x.groupColumns ?? [],
    rows,
    sort: x.sort,
    varies: t("Varierar", "Varies"),
  });
  const table = tableOf(design, rows);
  // What IfcCSV gives of the design: the mall is these columns, and the table made from an IFC has no others.
  const given = { ...design, columns: design.columns.filter((spec) => spec.attribute !== null) };
  const query = queryOf(className, { subclassed: x.subclassed });
  const listed = [...new Set(rows.flatMap((row) => row.files ?? []))];
  const files = listed.length > 0 ? listed : [...(x.models ?? [])];
  const names = x.lang === "en" ? { mall: "template", sheet: "Template" } : { mall: "mall", sheet: "Mall" };
  // How many of the class the table holds, and why not all, when not all.
  const held = [];
  if (x.onSheet) {
    held.push(t(`bara de på ritningen ${x.onSheet}`, `only those on the sheet ${x.onSheet}`));
  }
  if (x.search) {
    held.push(t(`sökning: ${x.search}`, `search: ${x.search}`));
  }
  const elements = rows.length === x.total
    ? t(`${rows.length} ${className}`, `${rows.length} ${className}`)
    : t(`${rows.length} av ${x.total} ${className}${held.length > 0 ? ` (${held.join("; ")})` : ""}`,
      `${rows.length} of ${x.total} ${className}${held.length > 0 ? ` (${held.join("; ")})` : ""}`);
  return { ...x, design, given, table, query, files, names, elements, grouped: !design.includeGlobalId };
}

/**
 * The table's own sheet: its headings, which stay when it is scrolled and
 * filter, and its rows. For the mall: `given` columns only and no rows - the
 * table as a pipeline makes it, before it has made it.
 */
function tableSheet(g, mall = false) {
  const headers = mall
    ? [...(g.design.includeGlobalId ? ["GlobalId"] : []), ...g.given.columns.map((spec) => spec.header)]
    : g.table.headers;
  const rows = mall ? [] : g.table.rows;
  const widths = headers.map((header, c) => {
    let longest = header.length;
    for (let r = 0; r < Math.min(rows.length, 300); r++) {
      longest = Math.max(longest, String(rows[r][c]).length);
    }
    return Math.max(8, Math.min(60, longest + 2));
  });
  return {
    name: g.className,
    rows: [headers.map((value) => ({ value, style: "head" })), ...rows],
    widths,
    freeze: 1,
    filter: true,
    texts: true,
  };
}

/** Where in the IFC a column's value stands: in words, and as the set and the name it is found under. */
function sourceOf(g, spec) {
  const { t, className } = g;
  switch (spec.from) {
    case "attribute":
      return { ifc: t(`Attributet ${spec.column.name} på elementet (${className})`, `The attribute ${spec.column.name} of the element (${className})`), set: "", name: spec.column.name };
    case "type":
      return {
        ifc: t("Namnet på elementets typ: Name på det typobjekt (IfcTypeObject) som IfcRelDefinesByType knyter till elementet",
          "The name of the element's type: Name of the type object (IfcTypeObject) that IfcRelDefinesByType ties to the element"),
        set: "",
        name: "Name",
      };
    case "count":
      return { ifc: t("IfcCSV:s eget: 1 för varje element. Summerat är det antalet element i gruppen", "IfcCSV's own: 1 for every element. Summed, it is how many elements the group holds"), set: "", name: "" };
    default:
      return {
        ifc: t(`Egenskapen ${spec.column.name} i uppsättningen ${spec.column.group} (IfcPropertySet eller IfcElementQuantity), på elementet eller på dess typ`,
          `The property ${spec.column.name} in the set ${spec.column.group} (IfcPropertySet or IfcElementQuantity), on the element or on its type`),
        set: spec.column.group,
        name: spec.column.name,
      };
  }
}

/**
 * The sheet that says what the table is. Read by a person and by
 * tools/table_from_mall.py alike:
 *
 *   - a block of settings, a word in column A and its value in column B
 *   - the columns of the table, a row each, under a row of words (COLUMN_WORDS)
 *
 * The script finds both by those words, wherever they stand, and takes every
 * other row for what it is: explanation. `mall`: the table has not been made
 * (the mall), so `made` is left to whoever makes it.
 */
function designSheet(g, mall = false) {
  const { t, className, names } = g;
  const cell = (value, style) => ({ value, style });
  const columns = g.given.columns;
  const left = g.design.columns.filter((spec) => spec.attribute === null);
  const yes = "TRUE";
  const no = "FALSE";

  const rows = [
    [cell(t(`Mall för tabellen ${className}`, `Template for the table ${className}`), "title")],
    [t("Tabellens uppställning utan dess värden: vilka element som är rader, vilka kolumner den har och var i IFC-filen varje kolumns värde står,",
      "The table as it is set up, without its values: which elements are rows, which columns it has and where in the IFC file each column's value stands,")],
    [t("och hur raderna grupperas, summeras och ordnas. Skriven med IfcCSV:s ord (IfcOpenShell, https://docs.ifcopenshell.org/ifccsv.html), så att",
      "and how the rows are grouped, summed and ordered. Written in IfcCSV's words (IfcOpenShell, https://docs.ifcopenshell.org/ifccsv.html), so that")],
    [t("samma tabell kan byggas ur en IFC-fil i en pipeline: skriptet table_from_mall.py läser det här bladet. Värdena här kan ändras i Excel.",
      "the same table can be made from an IFC file in a pipeline: the script table_from_mall.py reads this sheet. The values here can be changed in Excel.")],
    [],
    [cell(t("Inställning", "Setting"), "head"), cell(t("Värde", "Value"), "head"), cell(t("Förklaring", "What it is"), "head")],
    [cell("mall", "code"), MALL_FORMAT, t("Mallens format, för skriptet som läser den.", "The template's format, for the script that reads it.")],
    [cell("query", "code"), cell(g.query, "code"), g.subclassed
      ? t(`Vilka element i IFC-filen som är rader: IFC-klassen. query:class=${className} tar bara med klassen själv; utan den ger IfcCSV även dess underklasser.`,
        `Which elements of the IFC file are rows: the IFC class. query:class=${className} keeps to the class itself; without it IfcCSV gives its subclasses too.`)
      : t("Vilka element i IFC-filen som är rader: IFC-klassen.", "Which elements of the IFC file are rows: the IFC class.")],
    [cell("include_global_id", "code"), g.design.includeGlobalId ? yes : no, g.design.includeGlobalId
      ? t("TRUE: tabellens första kolumn är elementets GlobalId. En rad är ett element.", "TRUE: the table's first column is the element's GlobalId. A row is an element.")
      : t("FALSE: ingen GlobalId-kolumn. Tabellen är grupperad, så en rad är flera element.", "FALSE: no GlobalId column. The table is grouped, so a row is several elements.")],
    [cell("null", "code"), "", t("Det som skrivs när värdet saknas i IFC-filen. Tomt: en tom cell.", "What is written when the IFC file has no value. Empty: an empty cell.")],
    [cell("empty", "code"), "", t("Det som skrivs för en tom text.", "What is written for an empty text.")],
    [cell("bool_true", "code"), yes, t("Det som skrivs för ja.", "What is written for yes.")],
    [cell("bool_false", "code"), no, t("Det som skrivs för nej.", "What is written for no.")],
    [cell("concat", "code"), ", ", t("Det som står mellan värdena när ett värde är en lista.", "What stands between the values when a value is a list.")],
    [cell("designed", "code"), `${dayOf(g.now)} · ${g.app} · ${g.files.join(", ")}`, t("När, i vad och ur vilken modell uppställningen gjordes.", "When, in what and from which model the table was set up.")],
    [cell("made", "code"), mall ? "" : `${dayOf(g.now)} · ${g.app} · ${g.elements} · ${g.files.join(", ")}`,
      t("När, av vad och ur vilken IFC-fil tabellen i den här filen skapades. Tomt i mallen: den som skapar tabellen fyller i det.",
        "When, by what and from which IFC file the table in this file was made. Empty in the template: whoever makes the table fills it in.")],
    [],
    [cell(t("Kolumnerna, i tabellens ordning", "The columns, in the table's order"), "title")],
    [
      cell(t("IfcCSV-attribut", "IfcCSV attribute"), "head"), cell(t("Rubrik", "Heading"), "head"), cell(t("Gruppering", "Grouping"), "head"),
      cell(t("Vid olika värden", "When they differ"), "head"), cell(t("Summering", "Summary"), "head"), cell(t("Sortering", "Sort"), "head"),
      cell(t("Ordning", "Rank"), "head"), cell(t("Format", "Format"), "head"), cell(t("Var värdet står i IFC-filen", "Where the value stands in the IFC file"), "head"),
      cell(t("Uppsättning", "Set"), "head"), cell(t("Egenskap / attribut", "Property / attribute"), "head"),
    ],
    COLUMN_WORDS.map((word) => cell(word, "muted")),
  ];
  const first = rows.length + 1;
  for (const spec of columns) {
    const source = sourceOf(g, spec);
    rows.push([
      cell(spec.attribute, "code"), spec.header, spec.group, spec.variesValue, spec.summary, spec.sort, spec.sortRank ?? "", spec.formatting,
      source.ifc, source.set, source.name,
    ]);
  }
  const last = Math.max(first, rows.length);
  rows.push(
    [],
    [cell(t("Orden i tabellen ovan", "The words in the table above"), "title")],
    [cell(t("Gruppering", "Grouping"), "bold"), t("NONE: en rad för varje element. Med en gruppering blir det en rad för varje grupp:", "NONE: a row for every element. With a grouping there is a row for every group:")],
    ["", t("GROUP: raderna som har samma värde här blir en rad. SUM, AVERAGE, MIN, MAX: gruppens tal läggs ihop, deras medelvärde, det minsta, det största.",
      "GROUP: the rows that have the same value here become one row. SUM, AVERAGE, MIN, MAX: the group's numbers added, their mean, the least, the greatest.")],
    ["", t("VARIES: värdet om hela gruppen har samma, annars texten i nästa kolumn. CONCAT: gruppens olika värden uppräknade.",
      "VARIES: the value when the whole group has the same, else the text in the next column. CONCAT: the group's different values listed.")],
    [cell("count", "code"), t("IfcCSV:s eget attribut: 1 för varje element. Summerat (SUM) är det antalet element i gruppen.",
      "IfcCSV's own attribute: 1 for every element. Summed (SUM), it is how many elements the group holds.")],
    [cell(t("Sortering", "Sort"), "bold"), t("ASC stigande, DESC fallande, NONE ingen. Ordning säger vilken kolumn raderna ordnas efter först (1), sedan (2). En rad utan värde står sist.",
      "ASC rising, DESC falling, NONE none. Rank says which column the rows are ordered by first (1), then (2). A row without a value is last.")],
    [cell(t("Summering", "Summary"), "bold"), t("SUM, AVERAGE, MIN eller MAX ger en sista rad med kolumnens summa, som IfcCSV skriver den (Sum: 12.5). NONE: ingen.",
      "SUM, AVERAGE, MIN or MAX gives a last row with the column's sum, as IfcCSV writes it (Sum: 12.5). NONE: none.")],
    [cell(t("Format", "Format"), "bold"), t("{{value}} är värdet som det är. Ett av IfcCSV:s formatuttryck gör värdet till text, till exempel upper({{value}}).",
      "{{value}} is the value as it is. One of IfcCSV's format expressions makes the value a text, for example upper({{value}}).")],
    [],
    [cell(t("Värdena", "The values"), "title")],
    [t("Tal står som tal och text som text, som i IFC-filen: ett littera 0101 är text och behåller sin nolla. Tal är avrundade till tolv siffror.",
      "A number is a number and a text a text, as in the IFC file: a mark 0101 is text and keeps its zero. Numbers are rounded to twelve digits.")],
    [t("Modellvisaren tar upp de element som ritas i modellen. IfcCSV tar också upp element utan geometri, om IFC-filen har sådana av klassen.",
      "Modellvisaren lists the elements that are drawn in the model. IfcCSV also lists elements without geometry, if the IFC file has such of the class.")],
  );
  if (left.length > 0) {
    rows.push([t(`Inte i mallen, för de står inte i IFC-filen så att IfcCSV kan läsa dem: ${left.map((spec) => spec.header).join(", ")}.`,
      `Not in the template, since they do not stand in the IFC file so that IfcCSV can read them: ${left.map((spec) => spec.header).join(", ")}.`)]);
  }
  rows.push(
    [],
    [cell(t("Bygg tabellen ur en IFC-fil", "Make the table from an IFC file"), "title")],
    [cell("pip install ifcopenshell ifccsv openpyxl", "code")],
    [cell(t("python table_from_mall.py <den här filen> modell.ifc", "python table_from_mall.py <this file> model.ifc"), "code")],
    [t("Skriptet (Modellvisaren, tools/table_from_mall.py) läser bladet, hämtar värdena med IfcCSV och skriver tabellen i en kopia av den här filen.",
      "The script (Modellvisaren, tools/table_from_mall.py) reads the sheet, fetches the values with IfcCSV and writes the table into a copy of this file.")],
    [cell(t(`Stavningen av attributen är kontrollerad mot ${CHECKED_WITH}.`, `The spelling of the attributes was checked against ${CHECKED_WITH}.`), "muted")],
  );
  const range = (word) => {
    const letter = columnName(COLUMN_WORDS.indexOf(word));
    return `${letter}${first}:${letter}${last}`;
  };
  return {
    name: names.sheet,
    rows,
    widths: [36, 36, 13, 16, 12, 11, 9, 14, 70, 28, 28],
    // In Excel the three columns of words offer their words, and take no other.
    lists: columns.length > 0
      ? [{ ref: range("group"), values: GROUPINGS }, { ref: range("summary"), values: SUMMARIES }, { ref: range("sort"), values: SORTS }]
      : [],
  };
}

/**
 * One export as a file: `{ name, bytes, type }`. `kind` is "xlsx", "csv" or
 * "mall"; `x` is described at `gather`.
 */
export async function buildExport(kind, x) {
  const g = gather(x);
  const stem = fileName(g.files.length === 1 ? `${g.files[0].replace(/\.ifc$/i, "")} - ${g.className}` : g.className);
  const made = { creator: g.app, created: g.now };
  const workbook = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (kind === "csv") {
    return { name: `${stem}.csv`, bytes: new TextEncoder().encode(toCsv(g.table.headers, g.table.rows)), type: "text/csv" };
  }
  if (kind === "xlsx") {
    // The table first: that is the sheet a program reads when it is handed the file.
    return { name: `${stem}.xlsx`, bytes: await toXlsx([tableSheet(g), designSheet(g)], made), type: workbook };
  }
  if (kind === "mall") {
    // What the table is first: this file is for reading, and its table is only the headings.
    return { name: `${stem}-${g.names.mall}.xlsx`, bytes: await toXlsx([designSheet(g, true), tableSheet(g, true)], made), type: workbook };
  }
  throw new Error(`unknown export: ${kind}`);
}

/** For tests and the check against IfcCSV: the parts an export is put together from. */
export const parts = { gather, tableSheet, designSheet };
