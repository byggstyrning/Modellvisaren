"""The Ritning tab's export, put to the real IfcCSV.

The app writes its table "as IfcCSV writes it" and makes a mall (a template) IfcCSV reads, without
having IfcCSV: viewer/src/sheet/ifccsv.js spells everything itself (docs/BESLUT.md 25). This script
is what makes that true rather than hoped: it runs the spellings, the template and the mall's own
script through ifcopenshell and ifccsv. Run it when either of them has a new version, and when
ifccsv.js or mall.js changes.

    pip install ifcopenshell ifccsv pandas openpyxl

    python tools/check_ifccsv.py
        The spellings (viewer/test/fixtures/ifccsv-names.json, which the unit tests hold the code
        to): every awkward set and property name, read back through ifcopenshell's selector from
        a model made here. The class queries. And the mall's script with a template the code
        makes, on that model, as CSV and as Excel.

    python tools/check_ifccsv.py model.ifc mall.zip table.xlsx [table.csv]
        An export of the app against IfcCSV's own: unpacks the mall, runs ITS script with ITS
        template on the IFC, and compares with the table the app wrote - the headings, which
        elements, and every cell, its kind (number or text) and its value.

Needs node on the path (it asks the code itself for the script and a template). Exits 1 when
anything differs.
"""

import collections
import csv
import io
import json
import math
import pathlib
import subprocess
import sys
import tempfile
import zipfile

import ifcopenshell
import ifcopenshell.api
import ifcopenshell.util.selector as selector

import ifccsv

ROOT = pathlib.Path(__file__).resolve().parent.parent
NAMES = ROOT / "viewer" / "test" / "fixtures" / "ifccsv-names.json"

failures = []


def check(condition, message):
    if not condition:
        failures.append(message)
        print("   FAIL:", message)
    return condition


def from_code(script):
    """Runs a module script in viewer/ and gives what it prints, as JSON."""
    run = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT / "viewer", capture_output=True, text=True, encoding="utf-8")
    if run.returncode != 0:
        raise SystemExit("node failed:\n" + run.stderr)
    return json.loads(run.stdout)


# ------------------------------------------------------------------ the spellings


def make_model(names):
    """A wall with every awkward name once as a set (holding `Value`) and once as a property (in Pset_Plain)."""
    model = ifcopenshell.api.run("project.create_file", version="IFC4")
    ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcProject", name="check")
    wall = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcWall", name="Wall 1")
    other = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcWallStandardCase", name="Wall 2")
    kind = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcWallType", name="IV 70")
    ifcopenshell.api.run("type.assign_type", model, related_objects=[wall], relating_type=kind)
    for n, entry in enumerate(names):
        pset = ifcopenshell.api.run("pset.add_pset", model, product=wall, name=entry["name"])
        ifcopenshell.api.run("pset.edit_pset", model, pset=pset, properties={"Value": "set:%d" % n})
    plain = ifcopenshell.api.run("pset.add_pset", model, product=wall, name="Pset_Plain")
    ifcopenshell.api.run("pset.edit_pset", model, pset=plain, properties={entry["name"]: "prop:%d" % n for n, entry in enumerate(names)})
    # What the table's kinds of value are: a number, a text of digits, yes and no, nothing; one on the type only.
    kinds = ifcopenshell.api.run("pset.add_pset", model, product=wall, name="Kinds")
    ifcopenshell.api.run("pset.edit_pset", model, pset=kinds, properties={
        "Count": 3, "Area": 12.5, "Littera": "0101", "IsExternal": True, "LoadBearing": False, "Two lines": "44.C\r\n44.C",
    })
    typed = ifcopenshell.api.run("pset.add_pset", model, product=kind, name="Kinds")
    ifcopenshell.api.run("pset.edit_pset", model, pset=typed, properties={"Count": 99, "FromType": "EI30"})
    return model, wall, other


def check_spellings():
    names = json.loads(NAMES.read_text(encoding="ascii"))
    model, wall, other = make_model(names)
    print("== the spellings:", len(names), "names, each as a set and as a property")

    def ask(query):
        try:
            return selector.get_element_value(wall, query)
        except Exception as error:  # noqa: BLE001
            return "!" + type(error).__name__

    wrong = 0
    for n, entry in enumerate(names):
        as_set = ask(entry["spelled"] + ".Value")
        if not check(as_set == "set:%d" % n, "set %r spelled %s reads %r" % (entry["name"], entry["spelled"], as_set)):
            wrong += 1
        as_property = ask("Pset_Plain." + entry["spelled"])
        if entry.get("property", True):
            if not check(as_property == "prop:%d" % n, "property %r spelled %s reads %r" % (entry["name"], entry["spelled"], as_property)):
                wrong += 1
        else:
            # Said in ifccsv.js: this one IfcCSV cannot read. If it can now, the code is behind.
            check(as_property is None, "property %r is readable now (%r): attributeOf can stop leaving it out" % (entry["name"], as_property))
    print("   read back right:", len(names) * 2 - 1 - wrong, "of", len(names) * 2 - 1)

    print("== the class queries")
    for query, wanted in [
        ("IfcWall", ["Wall 1", "Wall 2"]),
        ("IfcWall, query:class=IfcWall", ["Wall 1"]),
        ("IfcWallStandardCase, query:class=IfcWallStandardCase", ["Wall 2"]),
    ]:
        got = sorted(e.Name for e in selector.filter_elements(model, query))
        check(got == wanted, "query %r gives %r, wanted %r" % (query, got, wanted))
        print("  ", query, "->", got)

    print("== the code's own template and script, on that model")
    made = from_code("""
      import { ATTRIBUTES, TYPE_COLUMN, columnKey } from "./src/sheet/rows.js";
      import { orderOf, queryOf, templateOf, writeTable } from "./src/sheet/ifccsv.js";
      import { MAKE_TABLE, asciiJson } from "./src/sheet/mall.js";
      const column = (group, name) => ({ key: columnKey(group, name), group, name });
      const columns = [column(ATTRIBUTES, "Name"), column(ATTRIBUTES, TYPE_COLUMN), column("Kinds", "Count"), column("Kinds", "Area"),
        column("Kinds", "Littera"), column("Kinds", "IsExternal"), column("Kinds", "LoadBearing"), column("Kinds", "FromType"),
        column("Kinds", "Two lines"), column("Kinds", "Missing"), column("With space", "Value"), column("count", "Value"),
        column("Pset_Plain", "Anm."), column("Pset_Plain", "type")];
      const written = writeTable({ columns, rows: [] });
      const template = templateOf({
        query: queryOf("IfcWall", { subclassed: true }),
        columns: written.columns,
        order: orderOf({ columns: written.columns, rows: [], sort: null, groupBy: [] }),
      });
      console.log(JSON.stringify({ script: MAKE_TABLE, template: asciiJson(template), headers: written.columns.map((w) => w.header) }));
    """)
    check(all(ord(c) < 128 for c in made["template"]), "the template is not ASCII")
    names_by_name = {entry["name"]: n for n, entry in enumerate(names)}
    expected = ["Wall 1", "IV 70", 3, 12.5, "0101", "TRUE", "FALSE", "EI30", "44.C\r\n44.C", "",
                "set:%d" % names_by_name["With space"], "set:%d" % names_by_name["count"],
                "prop:%d" % names_by_name["Anm."], "prop:%d" % names_by_name["type"]]
    with tempfile.TemporaryDirectory() as folder:
        folder = pathlib.Path(folder)
        ifc_path = folder / "check.ifc"
        model.write(str(ifc_path))
        (folder / "make_table.py").write_text(made["script"], encoding="utf-8")
        (folder / "check-mall.json").write_text(made["template"], encoding="ascii")
        for kind in ("csv", "xlsx"):
            target = folder / ("table." + kind)
            run = subprocess.run([sys.executable, str(folder / "make_table.py"), str(ifc_path), str(target)], capture_output=True, text=True)
            if kind == "xlsx" and run.returncode != 0 and "No module named" in run.stderr:
                print("   xlsx: NOT RUN, IfcCSV's Excel writer needs pandas and openpyxl:", run.stderr.strip().splitlines()[-1])
                continue
            if not check(run.returncode == 0, "the mall's script failed for %s: %s" % (kind, run.stderr.strip()[-600:])):
                continue
            if kind == "csv":
                rows = list(csv.reader(io.StringIO(target.read_bytes().decode("utf-8"), newline="")))
                got = [float(v) if n in (2, 3) else v for n, v in enumerate(rows[1][1:])]
            else:
                rows, _ = sheet_rows(target)
                got = ["" if v is None else v for v in rows[1][1:]]
            check(rows[0] == made["headers"], "%s: the headings are %r, the code's are %r" % (kind, rows[0], made["headers"]))
            check(len(rows) == 2 and rows[1][0] == wall.GlobalId, "%s: not the one wall of the query" % kind)
            check(got == expected, "%s: the row is %r, wanted %r" % (kind, got, expected))
            print("  ", kind + ":", run.stdout.strip().split(" -> ")[0], "| the row as wanted" if got == expected else "")


# ------------------------------------------------------------------ an export against IfcCSV's own


def sheet_rows(path, sheet=0):
    """The rows of one sheet of a workbook, and the names of all of them. Closed again: the file is in a folder that goes."""
    import openpyxl

    book = openpyxl.load_workbook(path, read_only=True)
    try:
        return [list(row) for row in book.worksheets[sheet].iter_rows(values_only=True)], book.sheetnames
    finally:
        book.close()


def kind_of(value):
    if value is None or value == "":
        return "empty"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return "number"
    return "text"


def same(a, b):
    ka, kb = kind_of(a), kind_of(b)
    if ka != kb:
        return False
    if ka == "number":
        # The app rounds a number to twelve digits (2510, not 2510.000000000012); IfcCSV writes it as it stands.
        return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)
    return ka == "empty" or a == b


def check_export(ifc_path, mall_path, tables):
    print("==", ifc_path.name, "with", mall_path.name)
    with tempfile.TemporaryDirectory() as folder:
        folder = pathlib.Path(folder)
        with zipfile.ZipFile(mall_path) as packed:
            check(packed.testzip() is None, "the mall's zip is damaged")
            print("   the mall holds:", packed.namelist())
            packed.extractall(folder)
        script = next(folder.glob("*.py"))
        template_path = next(folder.glob("*.json"))
        raw = template_path.read_bytes()
        check(all(byte < 128 for byte in raw), "the template is not ASCII")
        template = json.loads(raw.decode("ascii"))
        print("   query:", template["query"], "| columns:", len(template["attributes"]))
        own_rows, own_sheets = sheet_rows(next(folder.glob("*.xlsx")), 1)
        check(len(own_sheets) == 2 and len(own_rows) == 1 and own_rows[0][1:] == [a["header"] for a in template["attributes"]],
              "the mall's own workbook is not its explanation and then the table's headings: %r" % own_sheets)

        for table in tables:
            suffix = table.suffix.lower()
            made = folder / ("ifccsv" + suffix)
            run = subprocess.run([sys.executable, str(script), str(ifc_path), str(template_path), str(made)], capture_output=True, text=True)
            if not check(run.returncode == 0, "the mall's script failed: " + run.stderr.strip()[-600:]):
                continue
            if suffix == ".xlsx":
                ours, _ = sheet_rows(table)
                theirs, _ = sheet_rows(made)
            else:
                ours = list(csv.reader(io.StringIO(table.read_bytes().decode("utf-8"), newline="")))
                theirs = list(csv.reader(io.StringIO(made.read_bytes().decode("utf-8"), newline="")))
                check(not table.read_bytes().startswith(b"\xef\xbb\xbf"), "the CSV starts with a byte order mark; IfcCSV's does not")

                def number(value):
                    try:
                        return float(value)
                    except ValueError:
                        return value

                # In a CSV a number and a text of digits are the same characters: compared as numbers where both are.
                ours = [ours[0]] + [[row[0]] + [number(v) for v in row[1:]] for row in ours[1:]]
                theirs = [theirs[0]] + [[row[0]] + [number(v) for v in row[1:]] for row in theirs[1:]]
            width = len(theirs[0])
            check(ours[0][:width] == theirs[0], "%s: the headings differ: %r / %r" % (table.name, ours[0][:width], theirs[0]))
            if len(ours[0]) > width:
                print("   columns only the app has (not in the IFC):", ours[0][width:])
            by_ours = {row[0]: row for row in ours[1:]}
            by_theirs = {row[0]: row for row in theirs[1:]}
            only_ours = sorted(set(by_ours) - set(by_theirs))
            only_theirs = sorted(set(by_theirs) - set(by_ours))
            check(not only_ours, "%s: %d elements IfcCSV does not give: %r" % (table.name, len(only_ours), only_ours[:5]))
            wrong = collections.Counter()
            examples = {}
            cells = 0
            for guid, row in by_ours.items():
                other = by_theirs.get(guid)
                if other is None:
                    continue
                for c in range(1, width):
                    cells += 1
                    a = row[c] if c < len(row) else None
                    b = other[c] if c < len(other) else None
                    if not same(a, b):
                        wrong[ours[0][c]] += 1
                        examples.setdefault(ours[0][c], (guid, a, b))
            print("   %s: %d rows, IfcCSV %d (%d only IfcCSV has: without a drawn shape); %d cells compared, %d differ"
                  % (table.name, len(by_ours), len(by_theirs), len(only_theirs), cells, sum(wrong.values())))
            for heading, count in wrong.most_common():
                guid, a, b = examples[heading]
                check(False, "%s: %s differs in %d rows, e.g. %s ours %r (%s), IfcCSV %r (%s)"
                      % (table.name, heading, count, guid, a, kind_of(a), b, kind_of(b)))


if __name__ == "__main__":
    arguments = [pathlib.Path(argument) for argument in sys.argv[1:]]
    print("ifccsv", getattr(ifccsv, "__version__", "?"), "| ifcopenshell", ifcopenshell.version)
    if not arguments:
        check_spellings()
    elif len(arguments) >= 3:
        check_export(arguments[0], arguments[1], arguments[2:])
    else:
        raise SystemExit(__doc__)
    print()
    print("ALL AS IFCCSV HAS IT" if not failures else "%d FAILED" % len(failures))
    sys.exit(1 if failures else 0)
