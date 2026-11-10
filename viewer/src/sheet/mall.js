/**
 * The table written out, and the mall: what lets someone else make the same
 * table from an IFC file (docs/BESLUT.md 25).
 *
 * Three things a person can ask for:
 *   xlsx   the table as an Excel workbook: the table as IfcCSV writes it, and
 *          a second sheet, "Mall", that says what every column is in the IFC
 *   csv    the table as IfcCSV's CSV, byte for byte its form
 *   mall   a zip to hand to someone: the same explanation (Excel), the
 *          template IfcCSV's own tools read (the .json Bonsai loads), a script
 *          that makes the table from an IFC with it, and a note on which is which
 *
 * Pure but for the clock handed in: `buildExport` is given everything and
 * gives back a file's name and bytes. ifccsv.js says the table in IfcCSV's
 * terms; this module is the words around it and the files.
 */

import { CHECKED_WITH, orderOf, queryOf, templateOf, toCsv, writeTable } from "./ifccsv.js";
import { toXlsx } from "./xlsx.js";
import { zip } from "./zip.js";

/**
 * The script of the mall: makes a template's table from an IFC file with
 * IfcCSV. The same for every mall - the template beside it says what the table
 * is - and it does what Bonsai's own export does with a template
 * (bonsai/bim/module/csv/operator.py, ExportIfcCsv). Run as it stands against
 * the real IfcCSV by tools/check_ifccsv.py.
 */
export const MAKE_TABLE = `"""Makes the table of an IfcCSV template from an IFC file.

    python make_table.py model.ifc [template.json] [table.xlsx]

Needs Python with IfcOpenShell and IfcCSV:

    pip install ifcopenshell ifccsv pandas openpyxl

The template is the .json beside this script, unless another is named. The
table is written beside the IFC file, as Excel; name a file ending in .csv or
.ods for those instead. The template is the one Bonsai saves and loads (Save /
Load CSV Settings in its spreadsheet panel), so the same table can be made
there without this script.
"""

import json
import pathlib
import sys

import ifcopenshell
import ifcopenshell.util.selector

import ifccsv


def main(arguments):
    if not arguments or arguments[0] in ("-h", "--help"):
        raise SystemExit(__doc__)
    ifc_path = pathlib.Path(arguments[0])
    rest = [pathlib.Path(argument) for argument in arguments[1:]]
    template_path = next((path for path in rest if path.suffix.lower() == ".json"), None)
    if template_path is None:
        beside = sorted(pathlib.Path(__file__).resolve().parent.glob("*.json"))
        if len(beside) != 1:
            raise SystemExit("Name the template (.json): there is not exactly one beside this script.")
        template_path = beside[0]
    template = json.loads(template_path.read_text(encoding="utf-8"))
    settings = template["settings"]
    columns = template["attributes"]

    output = next((path for path in rest if path.suffix.lower() != ".json"), None)
    if output is None:
        kind = settings.get("format") if settings.get("format") in ("csv", "ods", "xlsx") else "xlsx"
        output = ifc_path.with_name(ifc_path.stem + " - " + template_path.stem + "." + kind)
    kind = output.suffix.lstrip(".").lower()
    if kind not in ("csv", "ods", "xlsx"):
        raise SystemExit("The table is written as .xlsx, .csv or .ods, not as " + output.suffix)

    model = ifcopenshell.open(str(ifc_path))
    elements = ifcopenshell.util.selector.filter_elements(model, template["query"])
    delimiter = settings.get("csv_delimiter", ",")
    if delimiter == "CUSTOM":
        delimiter = settings.get("csv_custom_delimiter") or ","
    ifccsv.IfcCsv().export(
        model,
        elements,
        [column["name"] for column in columns],
        headers=[column.get("header") or column["name"] for column in columns],
        output=str(output),
        format=kind,
        should_preserve_existing=settings.get("should_preserve_existing", False),
        delimiter=delimiter,
        include_global_id=settings.get("include_global_id", True),
        null=settings.get("null_value", ""),
        empty=settings.get("empty_value", ""),
        bool_true=settings.get("true_value", "TRUE"),
        bool_false=settings.get("false_value", "FALSE"),
        concat=settings.get("concat_value", ", "),
        sort=[{"name": c["name"], "order": c["sort"]} for c in columns if c.get("sort", "NONE") != "NONE"] or None,
        groups=[
            {"name": c["name"], "type": c["group"], "varies_value": c.get("varies_value", "Varies")}
            for c in columns
            if c.get("group", "NONE") != "NONE"
        ],
        summaries=[{"name": c["name"], "type": c["summary"]} for c in columns if c.get("summary", "NONE") != "NONE"],
        formatting=[
            {"name": c["name"], "format": c["formatting"]}
            for c in columns
            if c.get("formatting", "{{value}}") != "{{value}}" and "{{value}}" in c["formatting"]
        ],
    )
    print(str(len(elements)) + " elements -> " + str(output))


if __name__ == "__main__":
    main(sys.argv[1:])
`;

/**
 * JSON in ASCII alone, every other character as an escape. Bonsai opens the
 * file without naming an encoding, so on Windows it is read in the machine's
 * own code page, and a set named with an a-ring would be another set. Bonsai's
 * own saved templates are ASCII for the same reason (Python's json.dump).
 */
export function asciiJson(value) {
  // Without the u flag: each half of a pair above U+FFFF by itself, which is how JSON escapes them.
  return JSON.stringify(value, null, 2).replace(/[^\x00-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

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
 *   t           `(sv, en) => text`, and `lang` "sv" or "en"
 *   className   the IFC class of the table (IfcDoor)
 *   subclassed  the schema has classes under it (engine/schema.js)
 *   columns, rows, sort, groupBy, search   the table as arranged (table.js `arrangement`)
 *   total       every row of the class, before the sheet's box and the search
 *   onSheet     the sheet the rows were held to, its name, or null
 *   models      the names of the open IFC files (for a table with no rows to say it)
 *   app         the app's name and version, for the files' "made with"
 *   now         a Date
 */
function gather(x) {
  const { t, className, columns, rows } = x;
  const written = writeTable({ columns, rows });
  const query = queryOf(className, { subclassed: x.subclassed });
  const listed = [...new Set(rows.flatMap((row) => row.files ?? []))];
  const files = listed.length > 0 ? listed : [...(x.models ?? [])];
  const names = x.lang === "en"
    ? { mall: "template", sheet: "Template", script: "make_table.py", readme: "README.txt" }
    : { mall: "mall", sheet: "Mall", script: "skapa_tabell.py", readme: "LÄS MIG.txt" };
  const example = (w) => {
    const at = written.columns.indexOf(w);
    const found = written.rows.find((row) => row[at] !== "");
    return found ? found[at] : "";
  };
  const explain = (w) => {
    switch (w.from) {
      case "id":
        return t("Elementets GlobalId: dess identitet i IFC-filen.", "The element's GlobalId: its identity in the IFC file.");
      case "attribute":
        return t(`Attributet ${w.column.name} på elementet (${className}).`, `The attribute ${w.column.name} of the element (${className}).`);
      case "type":
        return t("Namnet på elementets typ: Name på det typobjekt (IfcTypeObject) som IfcRelDefinesByType knyter till elementet.",
          "The name of the element's type: Name of the type object (IfcTypeObject) that IfcRelDefinesByType ties to the element.");
      case "set":
        return t(`Egenskapen ${w.column.name} i uppsättningen ${w.column.group} (IfcPropertySet eller IfcElementQuantity), på elementet eller på dess typ.`,
          `The property ${w.column.name} in the set ${w.column.group} (IfcPropertySet or IfcElementQuantity), on the element or on its type.`);
      case "file":
        return t("Står inte i IFC-filen: namnet på filen som raden kommer från. IfcCSV ger inte kolumnen.",
          "Not in the IFC file: the name of the file the row is from. IfcCSV does not give the column.");
      default:
        return t("IfcCSV kan inte läsa en egenskap som heter id. Kolumnen finns bara i Modellvisarens export.",
          "IfcCSV cannot read a property named id. The column is only in Modellvisaren's export.");
    }
  };
  const template = templateOf({
    query,
    columns: written.columns,
    order: orderOf({ columns: written.columns, rows, sort: x.sort, groupBy: x.groupBy }),
    about: {
      table: className,
      made_with: x.app,
      made: dayOf(x.now),
      from: files,
      checked_with: CHECKED_WITH,
      what: "A template for IfcCSV (IfcOpenShell): the query says which elements of the IFC file, each attribute is a column."
        + ` Bonsai loads it with Load CSV Settings; ${names.script} makes the table from an IFC file with it.`,
    },
    explain,
  });
  // How many of the class the file holds, and why not all, when not all.
  const held = [];
  if (x.onSheet) {
    held.push(t(`bara de på ritningen ${x.onSheet}`, `only those on the sheet ${x.onSheet}`));
  }
  if (x.search) {
    held.push(t(`sökning: ${x.search}`, `search: ${x.search}`));
  }
  const count = rows.length === x.total
    ? t(`${rows.length}: alla ${className} som ritas i modellen.`, `${rows.length}: every ${className} drawn in the model.`)
    : t(`${rows.length} av ${x.total}${held.length > 0 ? ` (${held.join("; ")})` : ""}. Mallen ger alla ${className} i IFC-filen.`,
      `${rows.length} of ${x.total}${held.length > 0 ? ` (${held.join("; ")})` : ""}. The template gives every ${className} in the IFC file.`);
  return { ...x, written, query, files, template, explain, example, count, names };
}

/** The table's own sheet: IfcCSV's table, with a heading that stays and filters. `withRows` false: the heading alone. */
function tableSheet(g, withRows = true) {
  const headers = g.written.columns.map((w) => w.header);
  const rows = withRows ? g.written.rows : [];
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

/** The sheet that explains: what the table is, what every column is in the IFC, and how the table is made from an IFC. */
function mallSheet(g) {
  const { t, className, names } = g;
  const cell = (value, style) => ({ value, style });
  const rows = [
    [cell(t(`Mall: ${className} ur en IFC-fil`, `Template: ${className} from an IFC file`), "title")],
    [t("Tabellen är skapad ur en IFC-modell. Varje kolumn är ett värde som står i IFC-filen: ett attribut på elementet, namnet på dess typ,",
      "The table is made from an IFC model. Every column is a value that stands in the IFC file: an attribute of the element, the name of its type,")],
    [t("eller en egenskap eller kvantitet i en uppsättning (IfcPropertySet, IfcElementQuantity). Samma tabell kan därför skapas direkt ur en",
      "or a property or quantity in a set (IfcPropertySet, IfcElementQuantity). The same table can therefore be made straight from an")],
    [t("IFC-fil med IfcCSV (IfcOpenShell, https://docs.ifcopenshell.org/ifccsv.html), utan Modellvisaren.",
      "IFC file with IfcCSV (IfcOpenShell, https://docs.ifcopenshell.org/ifccsv.html), without Modellvisaren.")],
    [],
    [cell(t("Skapad", "Made"), "bold"), `${dayOf(g.now)} · ${g.app}`],
    [cell(t("IFC-fil", "IFC file"), "bold"), g.files.join(", ")],
    [cell(t("IFC-klass", "IFC class"), "bold"), className],
    [cell(t("IfcCSV-fråga (query)", "IfcCSV query"), "bold"), cell(g.query, "code")],
  ];
  if (g.subclassed) {
    rows.push(["", cell(t(`query:class=${className} tar bara med klassen själv. Utan den ger IfcCSV även dess underklasser (IfcWall ger också IfcWallStandardCase).`,
      `query:class=${className} keeps to the class itself. Without it IfcCSV gives its subclasses too (IfcWall gives IfcWallStandardCase as well).`), "muted")]);
  }
  rows.push(
    [cell(t("Rader", "Rows"), "bold"), g.count],
    [],
    [cell(t("Kolumnerna", "The columns"), "title")],
    [t("Rubriken är kolumnens IfcCSV-attribut: vägen till värdet i IFC-filen. Det är vad IfcCSV själv skriver som rubrik.",
      "The heading is the column's IfcCSV attribute: the path to the value in the IFC file. It is what IfcCSV itself writes as the heading.")],
    [
      cell(t("Kolumn (rubrik och IfcCSV-attribut)", "Column (heading and IfcCSV attribute)"), "head"),
      cell(t("Var värdet står i IFC-filen", "Where the value stands in the IFC file"), "head"),
      cell(t("Uppsättning", "Set"), "head"),
      cell(t("Egenskap / attribut", "Property / attribute"), "head"),
      cell(t("Exempel", "Example"), "head"),
    ],
  );
  for (const w of g.written.columns) {
    rows.push([
      cell(w.header, w.attribute === null ? "muted" : "code"),
      g.explain(w),
      w.from === "set" || w.from === "unreadable" ? w.column.group : "",
      w.column ? w.column.name : "GlobalId",
      g.example(w),
    ]);
  }
  rows.push(
    [],
    [cell(t("Värdena", "The values"), "title")],
    [t("Tal står som tal och text som text, som i IFC-filen: ett littera 0101 är text och behåller sin nolla. Ja och nej står som TRUE och FALSE.",
      "A number is a number and a text a text, as in the IFC file: a mark 0101 is text and keeps its zero. Yes and no stand as TRUE and FALSE.")],
    [t("Ett värde som saknas är en tom cell. Tal är avrundade till tolv siffror här (2510, inte 2510,000000000012); IfcCSV skriver dem som de står i filen.",
      "A value that is not there is an empty cell. Numbers are rounded to twelve digits here (2510, not 2510.000000000012); IfcCSV writes them as they stand in the file.")],
    [t("Tabellen tar upp de element som ritas i modellen. IfcCSV tar också upp element utan geometri, om IFC-filen har sådana av klassen.",
      "The table lists the elements that are drawn in the model. IfcCSV also lists elements without geometry, if the IFC file has such of the class.")],
    [],
    [cell(t("Skapa tabellen ur en IFC-fil", "Make the table from an IFC file"), "title")],
    [t(`Mallen som filer (Exportera > Mall i Modellvisaren): ${className}-${names.mall}.json, som IfcCSV läser, och skriptet ${names.script}.`,
      `The template as files (Export > Template in Modellvisaren): ${className}-${names.mall}.json, which IfcCSV reads, and the script ${names.script}.`)],
    [cell(t("Med Python", "With Python"), "bold"), cell("pip install ifcopenshell ifccsv pandas openpyxl", "code")],
    ["", cell(t(`python ${names.script} modell.ifc`, `python ${names.script} model.ifc`), "code")],
    ["", t("Tabellen skrivs bredvid IFC-filen, som Excel.", "The table is written beside the IFC file, as Excel.")],
    [cell(t("Med Bonsai (Blender)", "With Bonsai (Blender)"), "bold"),
      t("Panelen Spreadsheet Import/Export (tidigare IFC CSV Import/Export) under IFC Collaboration: läs in .json-filen med Load CSV Settings,",
        "The panel Spreadsheet Import/Export (earlier IFC CSV Import/Export) under IFC Collaboration: load the .json file with Load CSV Settings,")],
    ["", t("välj IFC-filen och exportera till XLSX.", "choose the IFC file and export to XLSX.")],
    [cell(t("För hand i IfcCSV", "By hand in IfcCSV"), "bold"),
      t("Frågan ovan som query och kolumnernas rubriker som attributes; null och empty tomma, TRUE och FALSE för ja och nej.",
        "The query above as query and the columns' headings as attributes; null and empty left empty, TRUE and FALSE for yes and no.")],
    [],
    [cell(t(`Stavningen av attributen är kontrollerad mot ${CHECKED_WITH}.`, `The spelling of the attributes was checked against ${CHECKED_WITH}.`), "muted")],
  );
  return { name: names.sheet, rows, widths: [44, 70, 30, 30, 34] };
}

/** The note in the mall's zip: what the files are and how the table is made with them. */
function readme(g) {
  const { t, className, names } = g;
  const base = `${className}-${names.mall}`;
  const lines = t(
    `Mall för tabellen ${className}
${"=".repeat(18 + className.length)}

Skapad ${dayOf(g.now)} i ${g.app}, ur ${g.files.join(", ")}.

Mallen beskriver en tabell som skapas direkt ur en IFC-fil: vilka element (IFC-klassen)
och vilka värden i IFC-filen som är dess kolumner. Med den skapas samma tabell ur en
IFC-fil med IfcCSV (IfcOpenShell, https://docs.ifcopenshell.org/ifccsv.html), utan
Modellvisaren.

Filerna
  ${base}.xlsx
      Förklaringen: varje kolumn, och var i IFC-filen dess värde står.
  ${base}.json
      Mallen som IfcCSV läser: frågan (vilka element) och attributen (kolumnerna).
  ${names.script}
      Skapar tabellen ur en IFC-fil med mallen.

Skapa tabellen med Python
  pip install ifcopenshell ifccsv pandas openpyxl
  python ${names.script} modell.ifc
  Tabellen skrivs bredvid IFC-filen, som Excel.

Skapa tabellen med Bonsai (Blender)
  I panelen Spreadsheet Import/Export (tidigare IFC CSV Import/Export) under
  IFC Collaboration: läs in ${base}.json med Load CSV Settings, välj
  IFC-filen och exportera till XLSX.

Frågan: ${g.query}
Kolumner: ${g.template.attributes.length} (och GlobalId först)
`,
    `Template for the table ${className}
${"=".repeat(23 + className.length)}

Made ${dayOf(g.now)} in ${g.app}, from ${g.files.join(", ")}.

The template describes a table that is made straight from an IFC file: which elements
(the IFC class) and which values of the IFC file are its columns. With it the same table
is made from an IFC file with IfcCSV (IfcOpenShell,
https://docs.ifcopenshell.org/ifccsv.html), without Modellvisaren.

The files
  ${base}.xlsx
      The explanation: every column, and where in the IFC file its value stands.
  ${base}.json
      The template IfcCSV reads: the query (which elements) and the attributes (the columns).
  ${names.script}
      Makes the table from an IFC file with the template.

Make the table with Python
  pip install ifcopenshell ifccsv pandas openpyxl
  python ${names.script} model.ifc
  The table is written beside the IFC file, as Excel.

Make the table with Bonsai (Blender)
  In the panel Spreadsheet Import/Export (earlier IFC CSV Import/Export) under
  IFC Collaboration: load ${base}.json with Load CSV Settings, choose the
  IFC file and export to XLSX.

The query: ${g.query}
Columns: ${g.template.attributes.length} (and the GlobalId first)
`,
  );
  // A byte order mark and CRLF: Notepad's, on any Windows.
  return `${String.fromCharCode(0xfeff)}${lines.replace(/\n/g, "\r\n")}`;
}

/**
 * One export as a file: `{ name, bytes, type }`. `kind` is "xlsx", "csv" or
 * "mall"; `x` is described at `gather`.
 */
export async function buildExport(kind, x) {
  const g = gather(x);
  const stem = g.files.length === 1 ? `${g.files[0].replace(/\.ifc$/i, "")} - ${g.className}` : g.className;
  const made = { creator: g.app, created: g.now };
  if (kind === "csv") {
    return {
      name: `${fileName(stem)}.csv`,
      bytes: new TextEncoder().encode(toCsv(g.written.columns.map((w) => w.header), g.written.rows)),
      type: "text/csv",
    };
  }
  if (kind === "xlsx") {
    return {
      name: `${fileName(stem)}.xlsx`,
      bytes: await toXlsx([tableSheet(g), mallSheet(g)], made),
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    };
  }
  if (kind === "mall") {
    const base = `${fileName(g.className)}-${g.names.mall}`;
    return {
      name: `${fileName(stem)}-${g.names.mall}.zip`,
      bytes: await zip([
        { name: g.names.readme, data: readme(g) },
        // The explanation first in the workbook here: this file is for reading, and its table is only the headings.
        { name: `${base}.xlsx`, data: await toXlsx([mallSheet(g), tableSheet(g, false)], made) },
        { name: `${base}.json`, data: `${asciiJson(g.template)}\n` },
        { name: g.names.script, data: MAKE_TABLE.replace(/make_table\.py/g, g.names.script) },
      ], { date: g.now }),
      type: "application/zip",
    };
  }
  throw new Error(`unknown export: ${kind}`);
}

/** For tests and the check against IfcCSV: the parts an export is put together from. */
export const parts = { gather, tableSheet, mallSheet, readme };
