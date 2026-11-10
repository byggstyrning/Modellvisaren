"""The Ritning tab's export and its mall, put to the real IfcCSV.

The app writes its table in IfcCSV's terms and makes a mall from which tools/table_from_mall.py makes
the same table from an IFC file - and the app has no IfcCSV and no Python (docs/BESLUT.md 2, 25). This
script is what makes "the same table" true rather than hoped. Run it when IfcCSV or IfcOpenShell has a
new version, and when viewer/src/sheet/ifccsv.js, mall.js, rows.js `compareValues` or
tools/table_from_mall.py changes.

    pip install ifcopenshell ifccsv openpyxl          (and node on the path)

    python tools/check_ifccsv.py
        On a model made here:
        - the spellings (viewer/test/fixtures/ifccsv-names.json, which the unit tests hold the code
          to): every awkward set and property name, read back through ifcopenshell's selector;
        - the class queries;
        - the code against the script: the app's own code (node) writes a table, its CSV and its mall
          from rows that say what the model says, ungrouped and grouped several ways; the script makes
          each table again from the IFC with the mall, and the two must be the same file - the CSV
          byte for byte, the workbook cell for cell;
        - what a mall changed by hand can ask for (AVERAGE, MIN, MAX, CONCAT, a last row of sums, a
          format), against values worked out here.

    python tools/check_ifccsv.py model.ifc table.xlsx [table.csv] [--mall mall.xlsx] [--elements flat.xlsx]
        An export of the app against the script: the table is made again from the IFC, with the mall
        (or with the sheet the table itself carries), and compared with what the app wrote: the
        headings, the rows IN THEIR ORDER, and every cell, its kind (number or text) and its value.
        --elements names an ungrouped export of the same class, for a grouped table: the app lists
        what is drawn, IfcCSV every element, and the comparison is of the elements both have.

Exits 1 when anything differs.
"""

import base64
import collections
import csv
import io
import json
import math
import pathlib
import subprocess
import sys
import tempfile

import ifcopenshell
import ifcopenshell.api
import ifcopenshell.util.selector as selector
import openpyxl

import ifccsv

ROOT = pathlib.Path(__file__).resolve().parent.parent
NAMES = ROOT / "viewer" / "test" / "fixtures" / "ifccsv-names.json"
SCRIPT = ROOT / "tools" / "table_from_mall.py"

sys.path.insert(0, str(ROOT / "tools"))
import table_from_mall as maker  # noqa: E402

failures = []


def check(condition, message):
    if not condition:
        failures.append(message)
        print("   FAIL:", message)
    return condition


def from_code(script, given=None):
    """Runs a module script in viewer/ (the app's own code) and gives what it prints, as JSON. `given` is its input."""
    run = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT / "viewer", capture_output=True, text=True,
                         encoding="utf-8", input=json.dumps(given))
    if run.returncode != 0:
        raise SystemExit("node failed:\n" + run.stderr)
    return json.loads(run.stdout)


def sheet_rows(path, sheet=0):
    """The rows of one sheet of a workbook, nothing as "". Closed again: the file is in a folder that goes."""
    book = openpyxl.load_workbook(path, read_only=True)
    try:
        return [["" if value is None else value for value in row] for row in book.worksheets[sheet].iter_rows(values_only=True)]
    finally:
        book.close()


def kind_of(value):
    if value is None or value == "":
        return "empty"
    return "number" if maker.is_number(value) else "text"


def same(a, b):
    ka, kb = kind_of(a), kind_of(b)
    if ka != kb:
        return False
    if ka == "number":
        return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)
    return ka == "empty" or a == b


def same_rows(what, ours, theirs, width=None):
    """Two tables, row for row and cell for cell. Says where they first differ; gives how many cells do."""
    wrong = 0
    first = None
    if len(ours) != len(theirs):
        check(False, "%s: %d rows from the app, %d from the script" % (what, len(ours), len(theirs)))
    for r, (mine, other) in enumerate(zip(ours, theirs)):
        count = width or max(len(mine), len(other))
        for c in range(count):
            a = mine[c] if c < len(mine) else ""
            b = other[c] if c < len(other) else ""
            if not same(a, b):
                wrong += 1
                first = first or (r + 1, c + 1, a, b)
    if wrong:
        check(False, "%s: %d cells differ, the first in row %d column %d: the app %r (%s), the script %r (%s)"
              % (what, wrong, first[0], first[1], first[2], kind_of(first[2]), first[3], kind_of(first[3])))
    return wrong


# ------------------------------------------------------------------ a model made here

#: name, type, area, width, fire rating, littera, external. Chosen to trip things: an area that is a
#: sum with noise, two widths that are one number to twelve digits, Swedish letters at the front,
#: digits that are numbers, a wall without a type and values that are not there.
WALLS = [
    ("Vägg 9", "IV 70", 13.35, 1010.0, "EI30", "0101", True),
    ("Vägg 10", "IV 70", 0.1 + 0.2, 1009.9999999999957, "EI60", "0102", False),
    ("Ångvägg", "YV 200", 2.5, 2500.0, "EI60", "0103", True),
    ("ärlig vägg", "YV 200", None, 2500.0, "EI60", None, True),
    ("Zeta", None, 7.0, 900.0, None, "0105", False),
    ("vägg 2", "IV 70", 1.25, 1010.0, "EI30", "0106", True),
]


def make_model(names):
    """Walls that say what WALLS says, and one of them with every awkward name once as a set and once as a property."""
    model = ifcopenshell.api.run("project.create_file", version="IFC4")
    ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcProject", name="check")
    types = {}
    walls = []
    for name, kind, area, width, fire, littera, external in WALLS:
        wall = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcWall", name=name)
        if kind:
            if kind not in types:
                types[kind] = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcWallType", name=kind)
            ifcopenshell.api.run("type.assign_type", model, related_objects=[wall], relating_type=types[kind])
        values = {"Width": width, "IsExternal": external}
        if area is not None:
            values["Area"] = area
        if fire is not None:
            values["Fire Rating"] = fire
        if littera is not None:
            values["Littera"] = littera
        pset = ifcopenshell.api.run("pset.add_pset", model, product=wall, name="Kinds")
        ifcopenshell.api.run("pset.edit_pset", model, pset=pset, properties=values)
        walls.append(wall)
    ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcWallStandardCase", name="Another class")
    first = walls[0]
    for n, entry in enumerate(names):
        pset = ifcopenshell.api.run("pset.add_pset", model, product=first, name=entry["name"])
        ifcopenshell.api.run("pset.edit_pset", model, pset=pset, properties={"Value": "set:%d" % n})
    plain = ifcopenshell.api.run("pset.add_pset", model, product=first, name="Pset_Plain")
    ifcopenshell.api.run("pset.edit_pset", model, pset=plain, properties={entry["name"]: "prop:%d" % n for n, entry in enumerate(names)})
    return model, walls


def check_spellings(model, wall, names):
    print("== the spellings:", len(names), "names, each as a set and as a property")

    def ask(query):
        try:
            return selector.get_element_value(wall, query)
        except Exception as error:  # noqa: BLE001
            return "!" + type(error).__name__

    right = 0
    asked = 0
    for n, entry in enumerate(names):
        asked += 1
        right += check(ask(entry["spelled"] + ".Value") == "set:%d" % n,
                       "set %r spelled %s reads %r" % (entry["name"], entry["spelled"], ask(entry["spelled"] + ".Value")))
        as_property = ask("Pset_Plain." + entry["spelled"])
        if entry.get("property", True):
            asked += 1
            right += check(as_property == "prop:%d" % n, "property %r spelled %s reads %r" % (entry["name"], entry["spelled"], as_property))
        else:
            # Said in ifccsv.js: this one IfcCSV cannot read. If it can now, the code is behind.
            check(as_property is None, "property %r is readable now (%r): attributeOf can stop leaving it out" % (entry["name"], as_property))
    print("   read back right:", right, "of", asked)

    print("== the class queries")
    every = sorted(name for name, *_ in WALLS)
    for query, wanted in [
        ("IfcWall", sorted(every + ["Another class"])),
        ("IfcWall, query:class=IfcWall", every),
        ("IfcWallStandardCase, query:class=IfcWallStandardCase", ["Another class"]),
    ]:
        got = sorted(e.Name for e in selector.filter_elements(model, query))
        check(got == wanted, "query %r gives %r, wanted %r" % (query, got, wanted))
        print("  ", query, "->", len(got), "elements")


#: The app's own code, given rows that say what the model says: one export of each kind for every set-up.
CODE = """
import { ATTRIBUTES, TYPE_COLUMN, columnKey } from "./src/sheet/rows.js";
import { buildExport } from "./src/sheet/mall.js";
const given = JSON.parse(await new Promise((done) => { let text = ""; process.stdin.on("data", (d) => { text += d; }).on("end", () => done(text)); }));
const column = (group, name) => ({ key: columnKey(group, name), group, name });
const C = {
  name: column(ATTRIBUTES, "Name"), type: column(ATTRIBUTES, TYPE_COLUMN), area: column("Kinds", "Area"), width: column("Kinds", "Width"),
  fire: column("Kinds", "Fire Rating"), littera: column("Kinds", "Littera"), external: column("Kinds", "IsExternal"),
  spaced: column("With space", "Value"), counted: column("count", "Value"), dotted: column("Pset_Plain", "Anm."), typed: column("Pset_Plain", "type"),
};
// As the viewer hands a number over: twelve digits (engine/props.js `show`).
const tidy = (n) => (Number.isInteger(n) ? n : Number(n.toPrecision(12)));
const rows = given.walls.map((w) => {
  const values = {};
  const put = (c, v) => { if (v !== null && v !== undefined) { values[c.key] = typeof v === "number" ? tidy(v) : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : v; } };
  put(C.name, w.name); put(C.type, w.type); put(C.area, w.area); put(C.width, w.width); put(C.fire, w.fire); put(C.littera, w.littera); put(C.external, w.external);
  for (const [key, value] of Object.entries(w.odd ?? {})) { put(C[key], value); }
  return { guid: w.guid, files: ["check.ifc"], values };
});
const out = {};
for (const [name, setup] of Object.entries(given.setups)) {
  const columns = setup.columns.map((key) => C[key]);
  const x = {
    t: (sv) => sv, lang: "sv", className: "IfcWall", subclassed: true, columns, rows,
    sort: setup.sort ? { column: C[setup.sort[0]].key, desc: setup.sort[1] === "desc" } : null,
    groupColumns: (setup.group ?? []).map((key) => C[key]),
    search: "", total: rows.length, onSheet: null, models: ["check.ifc"], app: "check", now: new Date(2026, 10, 10),
  };
  out[name] = {};
  for (const kind of ["xlsx", "csv", "mall"]) {
    out[name][kind] = Buffer.from((await buildExport(kind, x)).bytes).toString("base64");
  }
}
console.log(JSON.stringify(out));
"""

SETUPS = {
    "as it comes": {"columns": ["name", "type", "area", "width", "fire", "littera", "external", "spaced", "counted", "dotted", "typed"]},
    "sorted on a number, falling": {"columns": ["name", "type", "area", "littera"], "sort": ["area", "desc"]},
    "sorted on a text": {"columns": ["littera", "name", "width"], "sort": ["name", "asc"]},
    "grouped on the type": {"columns": ["name", "type", "area", "width", "fire", "external"], "group": ["type"]},
    "grouped on the type, by their area": {"columns": ["type", "area", "fire"], "group": ["type"], "sort": ["area", "desc"]},
    "grouped on a number with noise in it": {"columns": ["name", "area"], "group": ["width"], "sort": ["width", "desc"]},
    "grouped on two": {"columns": ["name", "area", "width"], "group": ["fire", "type"], "sort": ["area", "asc"]},
}


def check_code_against_script(model, walls, names):
    print("== the code against the script:", len(SETUPS), "set-ups of one table")
    by_name = {entry["name"]: n for n, entry in enumerate(names)}
    given = {
        "setups": SETUPS,
        "walls": [
            {"guid": wall.GlobalId, "name": name, "type": kind, "area": area, "width": width, "fire": fire, "littera": littera, "external": external,
             "odd": {"spaced": "set:%d" % by_name["With space"], "counted": "set:%d" % by_name["count"],
                     "dotted": "prop:%d" % by_name["Anm."], "typed": "prop:%d" % by_name["type"]} if n == 0 else {}}
            for n, (wall, (name, kind, area, width, fire, littera, external)) in enumerate(zip(walls, WALLS))
        ],
    }
    made = from_code(CODE, given)
    with tempfile.TemporaryDirectory() as folder:
        folder = pathlib.Path(folder)
        ifc_path = folder / "check.ifc"
        model.write(str(ifc_path))
        for n, (name, files) in enumerate(made.items()):
            mall = folder / ("mall%d.xlsx" % n)
            mall.write_bytes(base64.b64decode(files["mall"]))
            app_table = folder / ("app%d.xlsx" % n)
            app_table.write_bytes(base64.b64decode(files["xlsx"]))
            app_csv = base64.b64decode(files["csv"])
            check(len(sheet_rows(mall, 1)) == 1, "%s: the mall's table holds rows; it is to hold the headings alone" % name)
            ok = True
            for ending in (".csv", ".xlsx"):
                target = folder / ("made%d%s" % (n, ending))
                # The script as it is run in a pipeline: a process of its own, the mall, the IFC, where to write.
                run = subprocess.run([sys.executable, str(SCRIPT), str(mall), str(ifc_path), str(target)], capture_output=True, text=True)
                if not check(run.returncode == 0, "%s: the script failed: %s" % (name, (run.stderr or run.stdout).strip()[-500:])):
                    ok = False
                    break
            if not ok:
                continue
            their_csv = (folder / ("made%d.csv" % n)).read_bytes()
            bytes_same = check(their_csv == app_csv, "%s: the script's CSV is not the app's, byte for byte:\n      app   : %r\n      script: %r"
                               % (name, app_csv[:300], their_csv[:300]))
            ours = sheet_rows(app_table)
            theirs = sheet_rows(folder / ("made%d.xlsx" % n))
            wrong = same_rows(name, ours, theirs)
            # The table made from the mall carries the sheet that says what it is, as the app's own does.
            book = openpyxl.load_workbook(folder / ("made%d.xlsx" % n), read_only=True)
            kept = len(book.sheetnames) == 2 and book.sheetnames[0] == "IfcWall"
            book.close()
            check(kept, "%s: the table the script wrote is not the table first and its mall after it" % name)
            print("   %-38s %d rows x %d columns | CSV %s | workbook %s"
                  % (name, len(ours) - 1, len(ours[0]), "the same bytes" if bytes_same else "DIFFERS", "the same cells" if not wrong else "DIFFERS"))


def check_changed_mall(model, walls):
    """A mall changed by hand can ask for more than the app writes; the script follows, and what it makes is worked out here."""
    print("== a mall changed by hand")
    areas = {"IV 70": [13.35, 0.3, 1.25], "YV 200": [2.5], "": [7.0]}
    made = from_code(CODE, {
        "setups": {"changed": {"columns": ["type", "area", "width", "fire", "name"], "group": ["type"]}},
        "walls": [{"guid": wall.GlobalId, "name": name, "type": kind, "area": area, "width": width, "fire": fire, "littera": littera, "external": external}
                  for wall, (name, kind, area, width, fire, littera, external) in zip(walls, WALLS)],
    })["changed"]
    with tempfile.TemporaryDirectory() as folder:
        folder = pathlib.Path(folder)
        ifc_path = folder / "check.ifc"
        model.write(str(ifc_path))
        mall = folder / "mall.xlsx"
        mall.write_bytes(base64.b64decode(made["mall"]))
        book, design, _table, _settings, _columns = maker.read_mall(mall)
        words = next(row for row in range(1, design.max_row + 1) if design.cell(row, 1).value == "attribute")
        place = {design.cell(words, c).value: c for c in range(1, design.max_column + 1) if design.cell(words, c).value}
        # The table's columns: the rows under the words, down to the first empty one (the script reads no further either).
        rows = {}
        for r in range(words + 1, design.max_row + 1):
            if not design.cell(r, 1).value:
                break
            rows[design.cell(r, 1).value] = r

        def say(attribute, word, value):
            design.cell(rows[attribute], place[word], value)

        say("Kinds.Area", "group", "AVERAGE")
        say("Kinds.Area", "summary", "MAX")
        say("Kinds.Width", "group", "MIN")
        say('Kinds."Fire Rating"', "group", "CONCAT")
        say("Name", "group", "CONCAT")
        say("Name", "formatting", "upper({{value}})")
        say("count", "summary", "SUM")
        say("type.Name", "header", "Typ")
        book.save(mall)
        book.close()
        target = folder / "made.xlsx"
        run = subprocess.run([sys.executable, str(SCRIPT), str(mall), str(ifc_path), str(target)], capture_output=True, text=True)
        if not check(run.returncode == 0, "the script failed on the changed mall: %s" % (run.stderr or run.stdout).strip()[-500:]):
            return
        got = sheet_rows(target)
        mean = lambda values: maker.tidy(sum(values) / len(values))  # noqa: E731
        wanted = [
            ["Typ", "count", "Kinds.Area", "Kinds.Width", 'Kinds."Fire Rating"', "Name"],
            # The names in the one order of values, then in capitals: a format makes a text of what it is given.
            ["IV 70", 3, mean(areas["IV 70"]), 1010, "EI30, EI60", "VÄGG 2, VÄGG 9, VÄGG 10"],
            ["YV 200", 2, 2.5, 2500, "EI60", "ÅNGVÄGG, ÄRLIG VÄGG"],
            ["", 1, 7, 900, "", "ZETA"],
            ["", "Sum: 6", "Max: 7"],
        ]
        same_rows("the changed mall", wanted, got)
        print("   AVERAGE, MIN, CONCAT, a format, a heading of one's own and a last row:", "as worked out" if not failures else "see above")
        # And as a CSV: the last row is there too.
        target_csv = folder / "made.csv"
        subprocess.run([sys.executable, str(SCRIPT), str(mall), str(ifc_path), str(target_csv)], capture_output=True, text=True)
        text = target_csv.read_bytes().decode("utf-8")
        check(text.endswith(",Sum: 6,Max: 7,,,\r\n"), "the CSV's last row is %r" % text.splitlines()[-1])


# ------------------------------------------------------------------ an export against the script


def ifccsv_grouping(model, settings, columns):
    """The same table grouped by IfcCSV itself, for telling how far plain IfcCSV gets. None when it stops."""
    engine = ifccsv.IfcCsv()
    try:
        engine.export(
            model, selector.filter_elements(model, maker.as_text(settings["query"])), [spec["attribute"] for spec in columns],
            output=None, format=None, include_global_id=False, null="", empty="", bool_true="TRUE", bool_false="FALSE",
            sort=[{"name": spec["attribute"], "order": "ASC"} for spec in columns if spec["group"] == "GROUP"],
            groups=[{"name": spec["attribute"], "type": spec["group"], "varies_value": spec["varies_value"]} for spec in columns if spec["group"] != "NONE"],
        )
    except Exception as error:  # noqa: BLE001
        return "%s: %s" % (type(error).__name__, str(error)[:120])
    return [list(row) for row in engine.results]


def check_export(ifc_path, table_path, csv_path=None, mall_path=None, elements_path=None):
    print("==", table_path.name, "against", ifc_path.name)
    book, design, table, settings, columns = maker.read_mall(mall_path or table_path)
    book.close()
    if mall_path:
        _, _, _, table_settings, table_columns = maker.read_mall(table_path)
        check(table_columns == columns and {k: v for k, v in table_settings.items()} == {k: v for k, v in settings.items()},
              "the mall and the sheet the table carries do not say the same")
        check(len(sheet_rows(mall_path, 1)) == 1, "the mall's table holds rows; it is to hold the headings alone")
    ours = sheet_rows(table_path)
    lead = maker.as_flag(settings.get("include_global_id", True))
    grouped = any(spec["group"] != "NONE" for spec in columns)
    print("   query:", maker.as_text(settings["query"]), "| columns:", len(columns), "| grouped" if grouped else "| a row an element",
          "| order:", ", ".join("%s %s" % (spec["attribute"], spec["sort"]) for spec in sorted(columns, key=lambda s: s["sort_rank"]) if spec["sort"] != "NONE"))

    model = ifcopenshell.open(str(ifc_path))
    lines = maker.fetch(model, settings, columns)
    drawn = None
    if elements_path:
        if elements_path.suffix.lower() == ".csv":
            drawn = {row[0] for row in csv.reader(io.StringIO(elements_path.read_bytes().decode("utf-8"), newline=""))}
        else:
            drawn = {row[0] for row in sheet_rows(elements_path)}
    elif lead and not grouped:
        drawn = {row[0] for row in ours[1:]}
    undrawn = 0
    if drawn is not None:
        undrawn = sum(1 for line in lines if line[0] not in drawn)
        missing = drawn - {line[0] for line in lines} - {"GlobalId"}
        check(not missing, "%d elements of the app's table IfcCSV does not give: %r" % (len(missing), sorted(missing)[:5]))
        lines = [line for line in lines if line[0] in drawn]
    headers, rows, last = maker.build(lines, columns, lead)

    width = len(headers)
    check(ours[0][:width] == headers, "the headings differ:\n      app   : %r\n      script: %r" % (ours[0][:width], headers))
    if len(ours[0]) > width:
        print("   columns only the app has (not in the IFC):", ours[0][width:])
    wrong = same_rows(table_path.name, ours[1:], rows, width)
    print("   %d elements%s -> %d rows; %d cells compared in their order, %d differ"
          % (len(lines), " (and %d only IfcCSV has: without a drawn shape)" % undrawn if undrawn else "", len(rows), len(rows) * width, wrong))

    if csv_path:
        app_csv = csv_path.read_bytes()
        check(not app_csv.startswith(b"\xef\xbb\xbf"), "the CSV starts with a byte order mark; IfcCSV's does not")
        if len(ours[0]) == width:
            with tempfile.TemporaryDirectory() as folder:
                made = pathlib.Path(folder) / "made.csv"
                maker.write_csv(made, headers, rows, last)
                identical = made.read_bytes() == app_csv
            check(identical, "%s is not what the script writes, byte for byte" % csv_path.name)
            print("   %s: %s" % (csv_path.name, "the same bytes as the script's" if identical else "DIFFERS"))
        else:
            mine = list(csv.reader(io.StringIO(app_csv.decode("utf-8"), newline="")))
            check([row[:width] for row in mine[1:]] == [[maker.as_cell_text(v) for v in row] for row in rows], "%s differs from the script's" % csv_path.name)

    if grouped:
        own = ifccsv_grouping(model, settings, columns)
        if isinstance(own, str):
            print("   IfcCSV's own grouping stops on this table (%s)" % own)
        else:
            keyed = [c for c, spec in enumerate(columns) if spec["group"] == "GROUP"]
            theirs = {tuple(maker.as_cell_text(maker.clean(row[c])) for c in keyed): row for row in own}
            cells = differing = 0
            for row in rows:
                other = theirs.get(tuple(maker.as_cell_text(row[c]) for c in keyed))
                for c, value in enumerate(row):
                    cells += 1
                    differing += other is None or not same(value, maker.clean(other[c]))
            print("   for telling: IfcCSV's own grouping makes %d rows where this makes %d, and %d of %d cells are the same"
                  % (len(own), len(rows), cells - differing, cells) + (" (it counts the %d undrawn too)" % undrawn if undrawn else ""))

    # And the script as a pipeline runs it: a process of its own, writing the workbook.
    with tempfile.TemporaryDirectory() as folder:
        target = pathlib.Path(folder) / "made.xlsx"
        run = subprocess.run([sys.executable, str(SCRIPT), str(mall_path or table_path), str(ifc_path), str(target)], capture_output=True, text=True)
        if check(run.returncode == 0, "the script failed: %s" % (run.stderr or run.stdout).strip()[-500:]):
            written = sheet_rows(target)
            check(written[0] == headers, "the workbook the script wrote has other headings")
            if not undrawn:
                same_rows("the workbook the script wrote", ours[1:], written[1:], width)
            print("   the script, run by itself:", run.stdout.strip().split(" -> ")[0], "->", len(written) - 1, "rows")


if __name__ == "__main__":
    arguments = sys.argv[1:]
    print("ifccsv", getattr(ifccsv, "__version__", "?"), "| ifcopenshell", ifcopenshell.version)
    if not arguments:
        fixture = json.loads(NAMES.read_text(encoding="ascii"))
        made_model, made_walls = make_model(fixture)
        check_spellings(made_model, made_walls[0], fixture)
        check_code_against_script(made_model, made_walls, fixture)
        check_changed_mall(made_model, made_walls)
    else:
        named = {}
        plain = []
        while arguments:
            argument = arguments.pop(0)
            if argument in ("--mall", "--elements"):
                named[argument] = pathlib.Path(arguments.pop(0))
            else:
                plain.append(pathlib.Path(argument))
        if len(plain) < 2:
            raise SystemExit(__doc__)
        check_export(plain[0], plain[1], plain[2] if len(plain) > 2 else None, named.get("--mall"), named.get("--elements"))
    print()
    print("ALL THE SAME" if not failures else "%d FAILED" % len(failures))
    sys.exit(1 if failures else 0)
