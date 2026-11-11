"""The Ritning tab's export and its mall, put to the real IfcCSV.

The app writes its table in IfcCSV's terms and makes a mall - a template, in the layout the quantity
pipeline's own templates have - from which tools/table_from_mall.py makes the same table from an IFC
file; and the app has no IfcCSV and no Python (docs/BESLUT.md 2, 25). This script is what makes "the
same table" true rather than hoped. Run it when IfcCSV or IfcOpenShell has a new version, and when
viewer/src/sheet/ifccsv.js, mall.js, rows.js `compareValues` or tools/table_from_mall.py changes.

    pip install ifcopenshell ifccsv openpyxl          (and node on the path)

    python tools/check_ifccsv.py
        On a model made here:
        - the spellings (viewer/test/fixtures/ifccsv-names.json, which the unit tests hold the code
          to): every awkward set and property name, read back through ifcopenshell's selector;
        - the class queries, one class and several, and IfcCSV's own words for an element's class,
          storey and building;
        - the code against the script: the app's own code (node) writes a table, its CSV and its mall
          from rows that say what the model says - the walls and the whole building, a row an
          element and grouped several ways; each
          mall is read the way the pipeline's own script reads a template (the sheet the workbook
          opens on, B1, rows 4 to 6 across the sheet's whole width); the script makes each table
          again from the IFC with the mall, and the two must be the same file - the CSV byte for
          byte, the workbook cell for cell;
        - a folder of malls, made in one run;
        - what a mall changed by hand can ask for (AVERAGE, MIN, VARIES, a heading for the count, a
          column of the pipeline's own kind, a column without a type, `scale` and other formats),
          against values worked out here;
        - the language READ by the app (viewer/src/sheet/selector.js, format.js; docs/BESLUT.md 26):
          queries against filter_elements, attribute paths against get_element_value, formats against
          the script's - and every mall the app writes, one changed by hand and one as the pipeline
          writes them, opened in the app's table: the table it then writes is the script's, the CSV
          byte for byte, and the mall it writes again says what it said.

    python tools/check_ifccsv.py model.ifc table.xlsx [table.csv] [--mall mall.xlsx] [--elements flat.xlsx]
        An export of the app against the script: the table is made again from the IFC, with the mall
        (or with the sheet the table itself carries), and compared with what the app wrote: the
        headings, the rows IN THEIR ORDER, and every cell, its kind (number or text) and its value.
        --elements names an export of the same class with a row an element, for a grouped table: the
        app lists what is drawn, IfcCSV every element, and the comparison is of the elements both have.

Exits 1 when anything differs.
"""

import base64
import csv
import io
import json
import math
import pathlib
import shutil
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
    return bool(condition)


def from_code(script, given=None):
    """Runs a module script in viewer/ (the app's own code) and gives what it prints, as JSON. `given` is its input."""
    run = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT / "viewer", capture_output=True, text=True,
                         encoding="utf-8", input=json.dumps(given))
    if run.returncode != 0:
        raise SystemExit("node failed:\n" + run.stderr)
    return json.loads(run.stdout)


def run_script(*arguments):
    """The script as a pipeline runs it: a process of its own."""
    return subprocess.run([sys.executable, str(SCRIPT), *[str(argument) for argument in arguments]], capture_output=True, text=True,
                          encoding="utf-8", errors="replace")


def sheet_rows(path, sheet=0):
    """The rows of one sheet of a workbook, nothing as "", without what is empty at the end of a row and
    of the sheet. Closed again: the file is in a folder that goes."""
    book = openpyxl.load_workbook(path, read_only=True)
    try:
        rows = [["" if value is None else value for value in row] for row in book.worksheets[sheet].iter_rows(values_only=True)]
    finally:
        book.close()
    for row in rows:
        while row and row[-1] == "":
            row.pop()
    while rows and not rows[-1]:
        rows.pop()
    return rows


def group_rows(path, problems=None):
    """The app's table as a table: of a workbook whose groups fold out (rows at an outline level, closed, under
    their group's), the rows that are not folded in, without the columns only the folded rows fill. Any other
    sheet as sheet_rows gives it. `problems` takes what is wrong with the folding itself: the rows under a group
    are as many as the group says it holds, and a column the group adds up is their sum."""
    book = openpyxl.load_workbook(path)
    try:
        sheet = book.worksheets[0]
        levels = [sheet.row_dimensions[r].outlineLevel or 0 for r in range(1, sheet.max_row + 1)]
        if not any(levels):
            return sheet_rows(path)
        rows = [["" if cell.value is None else cell.value for cell in row] for row in sheet.iter_rows()]
        closed = all(sheet.row_dimensions[r + 1].hidden for r, level in enumerate(levels) if level)
    finally:
        book.close()
    groups = [row for row, level in zip(rows, levels) if level == 0]
    width = max((len([v for v in row]) - next((i for i, v in enumerate(reversed(row)) if v != ""), len(row))) for row in groups[1:]) if len(groups) > 1 else len(groups[0])
    if problems is not None:
        if not closed:
            problems.append("a folded row is not closed")
        header = rows[0]
        count = next((c for c in range(width) if header[c] in ("st", "count")), None)
        under = []
        head = None
        for row, level in list(zip(rows, levels))[1:] + [(None, 0)]:
            if level == 0:
                if head is not None:
                    if count is not None and head[count] != len(under):
                        problems.append("a group says %r and has %d rows under it" % (head[count], len(under)))
                    for c in range(width):
                        numbers = [r[c] for r in under if maker.is_number(r[c])]
                        if c != count and maker.is_number(head[c]) and numbers and len(numbers) == len(under):
                            total = math.fsum(sorted(numbers))
                            if not (math.isclose(head[c], total, rel_tol=1e-9, abs_tol=1e-9) or head[c] in numbers):
                                problems.append("%s of a group is %r, its rows give %r" % (header[c], head[c], total))
                head, under = row, []
            else:
                under.append(row)
    out = [row[:width] for row in groups]
    for row in out:
        while row and row[-1] == "":
            row.pop()
    while out and not out[-1]:
        out.pop()
    return out


def sheet_names(path):
    book = openpyxl.load_workbook(path, read_only=True)
    try:
        return list(book.sheetnames)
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
        wrong += abs(len(ours) - len(theirs))
    for r, (mine, other) in enumerate(zip(ours, theirs)):
        count = width or max(len(mine), len(other))
        for c in range(count):
            a = mine[c] if c < len(mine) else ""
            b = other[c] if c < len(other) else ""
            if not same(a, b):
                wrong += 1
                first = first or (r + 1, c + 1, a, b)
    if first:
        check(False, "%s: %d cells differ, the first in row %d column %d: the app %r (%s), the script %r (%s)"
              % (what, wrong, first[0], first[1], first[2], kind_of(first[2]), first[3], kind_of(first[3])))
    return wrong


def as_the_pipeline_reads(path):
    """A template read the way the quantity pipeline's own script reads one. These are its lines, for
    the cells they read: the sheet the workbook opens on, the query in B1, and rows 4, 5 and 6 across
    the sheet's WHOLE width - so one cell to the right of the last column gives it a column without a
    name, and it joins the names with spaces."""
    workbook = openpyxl.load_workbook(path)
    worksheet = workbook.active
    types = [cell.value for cell in worksheet[4]]
    names = [cell.value for cell in worksheet[5]]
    formats = [cell.value for cell in worksheet[6]]
    query = worksheet["B1"].value
    workbook.close()
    return query, types, names, formats


def check_mall(what, path):
    """A mall the app wrote is one the pipeline's script reads, and reads as this repository's script does."""
    query, types, names, formats = as_the_pipeline_reads(path)
    book, sheet, script_query, columns = maker.read_mall(path)
    lone = len(book.worksheets) == 1
    deep = sheet.max_row
    book.close()
    good = check(maker.PREFIX in path.name and path.suffix == ".xlsx", "%s: the mall is named %r; the pipeline looks for %r in an .xlsx's name" % (what, path.name, maker.PREFIX))
    good &= check(lone and deep <= maker.FORMATS_ROW, "%s: the mall is to be one sheet of six rows; it has other sheets or more rows (%d)" % (what, deep))
    good &= check(isinstance(query, str) and query and query == script_query, "%s: the query in B1 reads %r" % (what, query))
    good &= check(all(isinstance(name, str) and name.strip() for name in names),
                  "%s: read as the pipeline reads it, a column has no name (it joins the names): %r" % (what, names))
    good &= check(all(kind in maker.TYPES for kind in types), "%s: a type that is none of the template's words: %r" % (what, types))
    good &= check(all(form is None for form in formats), "%s: the formats' row is to be empty: %r" % (what, formats))
    good &= check(list(zip(types, names)) == [(spec["type"], spec["name"]) for spec in columns],
                  "%s: the pipeline's reading and the script's differ:\n      pipeline: %r\n      script  : %r"
                  % (what, list(zip(types, names)), [(spec["type"], spec["name"]) for spec in columns]))
    return good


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
#: The storey each of them stands on, in the building Hus A. A slab is on a storey of the same name in
#: another building, Hus B; and a wall of another class is in no storey at all.
STOREYS = ["Plan 1", "Plan 1", "Plan 2", "Plan 2", "Plan 10", "Plan 2"]
WALLS_BUILDING = "Hus A"
SLAB = {"name": "Platta", "area": 20.5, "width": 250.0, "storey": "Plan 1", "building": "Hus B"}
CLASSES = ["IfcWall", "IfcWallStandardCase", "IfcSlab"]


def make_model(names):
    """Walls that say what WALLS says, on storeys of a building, one of them with every awkward name once as a
    set and once as a property; a wall of a class under IfcWall, in no storey; and a slab in a second building.
    Gives `(model, walls, others)`, `others` what the whole building has beside the walls."""
    model = ifcopenshell.api.run("project.create_file", version="IFC4")
    project = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcProject", name="check")
    site = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcSite", name="Tomt")
    ifcopenshell.api.run("aggregate.assign_object", model, products=[site], relating_object=project)
    storeys = {}
    for building_name, storey_names in ((WALLS_BUILDING, sorted(set(STOREYS))), (SLAB["building"], [SLAB["storey"]])):
        building = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcBuilding", name=building_name)
        ifcopenshell.api.run("aggregate.assign_object", model, products=[building], relating_object=site)
        for storey_name in storey_names:
            storey = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcBuildingStorey", name=storey_name)
            ifcopenshell.api.run("aggregate.assign_object", model, products=[storey], relating_object=building)
            storeys[building_name, storey_name] = storey
    types = {}
    walls = []
    for (name, kind, area, width, fire, littera, external), storey_name in zip(WALLS, STOREYS):
        wall = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcWall", name=name)
        ifcopenshell.api.run("spatial.assign_container", model, products=[wall], relating_structure=storeys[WALLS_BUILDING, storey_name])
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
    other_wall = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcWallStandardCase", name="Another class")
    slab = ifcopenshell.api.run("root.create_entity", model, ifc_class="IfcSlab", name=SLAB["name"])
    ifcopenshell.api.run("spatial.assign_container", model, products=[slab], relating_structure=storeys[SLAB["building"], SLAB["storey"]])
    pset = ifcopenshell.api.run("pset.add_pset", model, product=slab, name="Kinds")
    ifcopenshell.api.run("pset.edit_pset", model, pset=pset, properties={"Area": SLAB["area"], "Width": SLAB["width"]})
    others = [
        {"guid": other_wall.GlobalId, "klass": "IfcWallStandardCase", "name": "Another class"},
        {"guid": slab.GlobalId, "klass": "IfcSlab", **SLAB},
    ]
    # What IfcOpenShell's predefined type and Tag are made of, for the selector: the type's own where it says one,
    # the element's ObjectType where that is USERDEFINED, and a wall that says nothing.
    types["IV 70"].PredefinedType = "SOLIDWALL"
    types["YV 200"].PredefinedType = "NOTDEFINED"
    walls[0].PredefinedType = "PARTITIONING"
    walls[0].Tag = "0101"
    walls[2].PredefinedType = "USERDEFINED"
    walls[2].ObjectType = "Special"
    walls[4].PredefinedType = "MOVABLE"
    first = walls[0]
    for n, entry in enumerate(names):
        pset = ifcopenshell.api.run("pset.add_pset", model, product=first, name=entry["name"])
        ifcopenshell.api.run("pset.edit_pset", model, pset=pset, properties={"Value": "set:%d" % n})
    plain = ifcopenshell.api.run("pset.add_pset", model, product=first, name="Pset_Plain")
    ifcopenshell.api.run("pset.edit_pset", model, pset=plain, properties={entry["name"]: "prop:%d" % n for n, entry in enumerate(names)})
    return model, walls, others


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
        # Several classes are every element of any of them: the whole building's query (ifccsv.js queryOf).
        ("IfcSlab, IfcWall, IfcWallStandardCase", sorted(every + ["Another class", SLAB["name"]])),
        ("IfcSlab, IfcWallStandardCase", sorted(["Another class", SLAB["name"]])),
    ]:
        got = sorted(e.Name for e in selector.filter_elements(model, query))
        check(got == wanted, "query %r gives %r, wanted %r" % (query, got, wanted))
        print("  ", query, "->", len(got), "elements")

    print("== IfcCSV's own words for where and what an element is")
    slab = next(iter(selector.filter_elements(model, "IfcSlab")))
    another = next(iter(selector.filter_elements(model, "IfcWallStandardCase")))
    for element, said in [
        (wall, {"class": "IfcWall", "storey.Name": STOREYS[0], "building.Name": WALLS_BUILDING}),
        (slab, {"class": "IfcSlab", "storey.Name": SLAB["storey"], "building.Name": SLAB["building"]}),
        # In no storey: nothing, which the table has as an empty cell.
        (another, {"class": "IfcWallStandardCase", "storey.Name": None, "building.Name": None}),
    ]:
        got = {word: selector.get_element_value(element, word) for word in said}
        check(got == said, "%s %r says %r, wanted %r" % (element.is_a(), element.Name, got, said))
        print("  ", element.Name, "->", got)


#: The app's own code, given rows that say what the model says: one export of each kind for every set-up.
CODE = """
import { ATTRIBUTES, BUILDING_COLUMN, CLASS_COLUMN, COUNT_COLUMN, ID_COLUMN, STOREY_COLUMN, TYPE_COLUMN, columnKey } from "./src/sheet/rows.js";
import { buildExport } from "./src/sheet/mall.js";
const given = JSON.parse(await new Promise((done) => { let text = ""; process.stdin.on("data", (d) => { text += d; }).on("end", () => done(text)); }));
const column = (group, name) => ({ key: columnKey(group, name), group, name });
const C = {
  name: column(ATTRIBUTES, "Name"), type: column(ATTRIBUTES, TYPE_COLUMN), klass: column(ATTRIBUTES, CLASS_COLUMN),
  storey: column(ATTRIBUTES, STOREY_COLUMN), building: column(ATTRIBUTES, BUILDING_COLUMN), area: column("Kinds", "Area"), width: column("Kinds", "Width"),
  fire: column("Kinds", "Fire Rating"), littera: column("Kinds", "Littera"), external: column("Kinds", "IsExternal"),
  spaced: column("With space", "Value"), counted: column("count", "Value"), dotted: column("Pset_Plain", "Anm."), typed: column("Pset_Plain", "type"),
  // The two a table shows only when they are chosen: here they are, the GlobalId in a table of elements and the
  // count in a grouped one, so that what reads the mall makes the table the app writes.
  guid: { ...column(ATTRIBUTES, ID_COLUMN), kind: "id", opt: true }, count: { ...column(ATTRIBUTES, COUNT_COLUMN), kind: "count", opt: true },
};
// As the viewer hands a number over: twelve digits (engine/props.js `show`).
const tidy = (n) => (Number.isInteger(n) ? n : Number(n.toPrecision(12)));
const rowOf = (w) => {
  const values = {};
  const put = (c, v) => { if (v !== null && v !== undefined) { values[c.key] = typeof v === "number" ? tidy(v) : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : v; } };
  put(C.name, w.name); put(C.type, w.type); put(C.klass, w.klass); put(C.storey, w.storey); put(C.building, w.building);
  put(C.area, w.area); put(C.width, w.width); put(C.fire, w.fire); put(C.littera, w.littera); put(C.external, w.external);
  for (const [key, value] of Object.entries(w.odd ?? {})) { put(C[key], value); }
  put(C.guid, w.guid); values[C.count.key] = 1;
  return { guid: w.guid, category: String(w.klass ?? "IfcWall").toUpperCase(), files: ["check.ifc"], values };
};
/** The GlobalIds a set-up puts out with the eye (`out`), of the rows it lists. */
const putOut = (out, rows) => {
  const guids = new Set();
  if (!out) { return guids; }
  rows.slice(0, out.first ?? 0).forEach((row) => guids.add(row.guid));
  rows.slice(rows.length - (out.last ?? 0)).forEach((row) => guids.add(row.guid));
  if (out.where) {
    const key = C[out.where[0]].key;
    const value = out.where[1] === "first" ? rows.find((row) => typeof row.values[key] === "string" && row.values[key] !== "")?.values[key] : out.where[1];
    rows.filter((row) => row.values[key] === value).forEach((row) => guids.add(row.guid));
  }
  if (out.class) {
    const category = rows.find((row) => !row.category.startsWith("IFCWALL"))?.category;
    rows.filter((row) => row.category === category).forEach((row) => guids.add(row.guid));
  }
  return guids;
};
const walls = given.walls.map(rowOf);
// The whole building: the walls and what else the model holds, of other classes.
const everything = [...walls, ...(given.others ?? []).map(rowOf)];
const out = {};
for (const [name, setup] of Object.entries(given.setups)) {
  const x = {
    t: (sv) => sv, lang: "sv", className: setup.whole ? "Alla klasser" : "IfcWall", classes: setup.whole ? given.classes : null,
    subclassed: !setup.whole, columns: [...setup.columns.map((key) => C[key]), setup.group ? C.count : C.guid], rows: setup.whole ? everything : walls,
    groupColumns: (setup.group ?? []).map((key) => C[key]), models: ["check.ifc"], app: "check", now: new Date(2026, 10, 11),
  };
  x.hidden = putOut(setup.out, x.rows);
  if (setup.out && x.hidden.size === 0) { throw new Error(`${name}: nothing was put out`); }
  out[name] = {};
  for (const kind of ["xlsx", "csv", "mall"]) {
    const file = await buildExport(kind, x);
    out[name][kind] = Buffer.from(file.bytes).toString("base64");
    out[name][kind + "Name"] = file.name;
  }
}
console.log(JSON.stringify(out));
"""

SETUPS = {
    "a row an element": {"columns": ["name", "type", "storey", "area", "width", "fire", "littera", "external", "spaced", "counted", "dotted", "typed"]},
    "a row an element, a number first": {"columns": ["area", "littera", "name"]},
    "grouped on the type": {"columns": ["name", "type", "area", "width", "fire", "external"], "group": ["type"]},
    "grouped on the type, which is not shown": {"columns": ["area", "fire"], "group": ["type"]},
    "grouped on a number with noise in it": {"columns": ["name", "area"], "group": ["width"]},
    "grouped on two": {"columns": ["name", "area", "width"], "group": ["fire", "type"]},
    "grouped on yes and no": {"columns": ["littera", "area", "width"], "group": ["external"]},
    # Plan 10 after Plan 2: the digits of a storey's name as a number.
    "grouped on the storey": {"columns": ["name", "area"], "group": ["storey"]},
    "the whole building, a row an element": {"whole": True, "columns": ["klass", "name", "type", "building", "storey", "area", "width"]},
    "the whole building, grouped on the class": {"whole": True, "columns": ["name", "area", "width"], "group": ["klass"]},
    "the whole building, by building and storey": {"whole": True, "columns": ["klass", "area"], "group": ["building", "storey"]},
    # Rows put out with the eye are in no export, and the mall's query leaves them out: the table made from it is the same.
    # "first": the value the first row with one has in that column; "class": the class of the first that is no wall.
    "a row an element, two put out": {"columns": ["name", "type", "area"], "out": {"first": 2}},
    "grouped on the type, a type put out": {"columns": ["name", "area", "width"], "group": ["type"], "out": {"where": ["type", "first"]}},
    "grouped on the type, part of a group put out": {"columns": ["area", "fire"], "group": ["type"], "out": {"first": 1}},
    "grouped on the storey, a storey and a wall put out": {"columns": ["name", "area"], "group": ["storey"], "out": {"where": ["storey", "first"], "last": 1}},
    "grouped on a property with a space in its name, a value put out": {"columns": ["area", "width"], "group": ["fire"], "out": {"where": ["fire", "first"]}},
    "the whole building, a class put out": {"whole": True, "columns": ["name", "area", "width"], "group": ["klass"], "out": {"class": True}},
    "the whole building, a class and a storey put out": {"whole": True, "columns": ["klass", "area"], "group": ["storey"], "out": {"class": True, "where": ["storey", "first"]}},
}


def walls_given(walls, names=None):
    by_name = {entry["name"]: n for n, entry in enumerate(names or [])}
    return [
        {"guid": wall.GlobalId, "klass": "IfcWall", "storey": storey, "building": WALLS_BUILDING,
         "name": name, "type": kind, "area": area, "width": width, "fire": fire, "littera": littera, "external": external,
         "odd": {"spaced": "set:%d" % by_name["With space"], "counted": "set:%d" % by_name["count"],
                 "dotted": "prop:%d" % by_name["Anm."], "typed": "prop:%d" % by_name["type"]} if names and n == 0 else {}}
        for n, (wall, (name, kind, area, width, fire, littera, external), storey) in enumerate(zip(walls, WALLS, STOREYS))
    ]


def check_code_against_script(model, walls, others, names):
    print("== the code against the script:", len(SETUPS), "set-ups: the walls' table, and the whole building's")
    made = from_code(CODE, {"setups": SETUPS, "walls": walls_given(walls, names), "others": others, "classes": CLASSES})
    with tempfile.TemporaryDirectory() as folder:
        folder = pathlib.Path(folder)
        ifc_path = folder / "check.ifc"
        model.write(str(ifc_path))
        malls = []
        for n, (name, files) in enumerate(made.items()):
            sub = folder / ("setup%d" % n)
            sub.mkdir()
            mall = sub / files["mallName"]
            mall.write_bytes(base64.b64decode(files["mall"]))
            malls.append(mall)
            app_table = sub / files["xlsxName"]
            app_table.write_bytes(base64.b64decode(files["xlsx"]))
            app_csv = base64.b64decode(files["csv"])
            read_right = check_mall(name, mall)
            check(sheet_rows(app_table, 1) == sheet_rows(mall), "%s: the sheet the table carries is not its mall" % name)

            # No table named: it goes beside the mall under the mall's name without "Template ", as the pipeline's does.
            beside = sub / mall.name.replace(maker.PREFIX, "")
            run = run_script(mall, ifc_path)
            if not check(run.returncode == 0 and beside.is_file(), "%s: the script failed, or wrote no %s: %s" % (name, beside.name, (run.stderr or run.stdout).strip()[-500:])):
                continue
            check(not run.stderr.strip(), "%s: the script had something to say of a mall the app wrote: %s" % (name, run.stderr.strip()[-300:]))
            run = run_script(mall, ifc_path, sub / "made.csv")
            if not check(run.returncode == 0, "%s: the script failed on the CSV: %s" % (name, (run.stderr or run.stdout).strip()[-500:])):
                continue
            their_csv = (sub / "made.csv").read_bytes()
            bytes_same = check(their_csv == app_csv, "%s: the script's CSV is not the app's, byte for byte:\n      app   : %r\n      script: %r"
                               % (name, app_csv[:300], their_csv[:300]))
            folding = []
            ours = group_rows(app_table, folding)
            check(not folding, "%s: the rows folded in under the groups: %s" % (name, "; ".join(folding[:3])))
            wrong = same_rows(name, ours, sheet_rows(beside))
            # The table made from the mall is the table first and the mall after it, as the app's own is.
            check(sheet_names(beside) == sheet_names(app_table), "%s: the script's workbook has the sheets %r, the app's %r" % (name, sheet_names(beside), sheet_names(app_table)))
            check(sheet_rows(beside, 1) == sheet_rows(mall), "%s: the mall the script kept in its workbook is not the mall it read" % name)
            print("   %-40s %d rows x %d columns | mall %s | CSV %s | workbook %s"
                  % (name, len(ours) - 1, len(ours[0]), "read as the pipeline reads" if read_right else "DIFFERS",
                     "the same bytes" if bytes_same else "DIFFERS", "the same cells" if not wrong else "DIFFERS"))

        print("== a folder of malls, in one run")
        many = folder / "many"
        out = folder / "out"
        many.mkdir()
        out.mkdir()
        shutil.copy(malls[0], many / (maker.PREFIX + "Alla.xlsx"))
        shutil.copy(malls[2], many / (maker.PREFIX + "Per typ.xlsx"))
        # What a folder also holds: Excel's lock on an open template, a workbook that is no template, a table made earlier.
        (many / ("~$" + maker.PREFIX + "Alla.xlsx")).write_bytes(b"locked")
        shutil.copy(malls[1], many / "Annat.xlsx")
        run = run_script(many, ifc_path, out)
        if check(run.returncode == 0, "the script failed on a folder: %s" % (run.stderr or run.stdout).strip()[-500:]):
            wrote = sorted(path.name for path in out.iterdir())
            check(wrote == ["Alla.xlsx", "Per typ.xlsx"], "a folder of two malls gave %r" % wrote)
            for name, mall in (("Alla.xlsx", malls[0]), ("Per typ.xlsx", malls[2])):
                if (out / name).is_file():
                    check(sheet_rows(out / name) == sheet_rows(mall.parent / mall.name.replace(maker.PREFIX, "")),
                          "%s made from the folder is not the table made from its mall alone" % name)
            print("   2 malls (and a lock, another workbook) ->", ", ".join(wrote))


CHANGED_SETUP = {"changed": {"columns": ["type", "area", "width", "fire", "name"], "group": ["type"]}}


def change_by_hand(mall):
    """The app's mall of CHANGED_SETUP, changed as a person would in Excel (openpyxl, so its texts are shared
    strings): other types, one in small letters, formats, a heading for the count, columns typed in."""
    book = openpyxl.load_workbook(mall)
    sheet = book.active
    at = {sheet.cell(maker.NAMES_ROW, c).value: c for c in range(1, sheet.max_column + 1)}
    # No Name, though the table shows it: every wall has its own, and a grouped table leaves such a column out.
    if not check(list(at) == ["type.Name", "Kinds.Area", "Kinds.Width", 'Kinds."Fire Rating"', "st"], "the mall's columns are %r" % list(at)):
        book.close()
        return False
    check([sheet.cell(maker.TYPES_ROW, c).value for c in at.values()] == ["GROUP", "SUM", "MAX", "CONCAT", "COUNT"],
          "the mall's types are %r" % [sheet.cell(maker.TYPES_ROW, c).value for c in at.values()])
    sheet.cell(maker.TYPES_ROW, at["Kinds.Area"], "AVERAGE")
    # In small letters: a word typed by hand.
    sheet.cell(maker.TYPES_ROW, at["Kinds.Width"], "min")
    sheet.cell(maker.FORMATS_ROW, at["Kinds.Width"], "scale({{value}},0.001, 2)")
    sheet.cell(maker.TYPES_ROW, at['Kinds."Fire Rating"'], "VARIES")
    # The count's name is only its heading.
    sheet.cell(maker.NAMES_ROW, at["st"], "Antal")
    # Typed in by hand: the names the app left out, gathered and in capitals; a column of the pipeline's own
    # kind, as its template has one; and a column without a type.
    last = sheet.max_column
    sheet.cell(maker.TYPES_ROW, last + 1, "CONCAT")
    sheet.cell(maker.NAMES_ROW, last + 1, "Name")
    sheet.cell(maker.FORMATS_ROW, last + 1, "upper({{value}})")
    sheet.cell(maker.TYPES_ROW, last + 2, "Link")
    sheet.cell(maker.NAMES_ROW, last + 2, "GlobalId")
    sheet.cell(maker.FORMATS_ROW, last + 2, "https://example.test/objekt/{{value}}?goto=true")
    sheet.cell(maker.NAMES_ROW, last + 3, "Kinds.Littera")
    book.save(mall)
    book.close()
    return True


def pipeline_mall(path):
    """A mall as the quantity pipeline's own are written, by openpyxl: a query in single quotes, a column worked out
    from a pattern, a scale, a COUNT, the pipeline's Link and a format the language does not read."""
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "Template"
    sheet["A1"] = maker.LABEL
    # A text with a space in single quotes, as theirs: IfcOpenShell reads it only with them as double ones. (Without
    # a space, 'EI60' is read as it stands, quotes and all, by IfcOpenShell and the app alike, and matches nothing.)
    sheet["B1"] = "IfcProduct, query:\"storey.Name\" = 'Plan 2' + IfcWall, Kinds.Littera = '0105'"
    sheet["A3"] = "IFC Excel Table:"
    for c, (kind, name, form) in enumerate([
        ("GROUP", "type.Name", None), ("SUM", "Kinds.Area", "scale({{value}},10, 0)"), ("MAX", "/Kin.*/.Width", "metric_length({{value}}, 0.5, 1)"),
        ("CONCAT", "class", "lower({{value}})"), ("COUNT", "st", None), ("Link", "GlobalId", "https://example.test/{{value}}"),
        ("CONCAT", "storey.Name", "concat({{value}}, \" (plan)\")"),
    ], start=1):
        sheet.cell(maker.TYPES_ROW, c, kind)
        sheet.cell(maker.NAMES_ROW, c, name)
        if form:
            sheet.cell(maker.FORMATS_ROW, c, form)
    book.save(path)
    book.close()


#: A mall opened in the app's table, and the table set up from it written out again (viewer/src/sheet/mall.js
#: readMall, tableFromMall, buildExport), as the page does: its columns shown, grouped as the mall says.
MALL_IN_APP_CODE = """
import { readFileSync } from "node:fs";
import { tableBuilder } from "./src/sheet/rows.js";
import { show } from "./src/engine/props.js";
import { contextOf, readQuery, selectRows } from "./src/sheet/selector.js";
import { buildExport, readMall, tableFromMall } from "./src/sheet/mall.js";
const given = JSON.parse(await new Promise((done) => { let text = ""; process.stdin.on("data", (d) => { text += d; }).on("end", () => done(text)); }));
const named = ([name, raw]) => ({ name, value: show(raw), ...(typeof raw === "number" ? { number: true } : {}), ...(typeof raw === "boolean" ? { boolean: true } : {}) });
const items = () => given.items.map((item) => ({
  ...item, attributes: item.attributes.map(named), typeAttributes: item.typeAttributes.map(named),
  groups: item.groups.map((g) => ({ ...g, properties: g.properties.map(named).sort((a, b) => a.name.localeCompare(b.name)) })),
}));
const classNames = new Map(given.classes.map((name) => [name.toUpperCase(), name]));
const out = {};
for (const path of given.malls) {
  const mall = await readMall(readFileSync(path), path.split(/[\\\\/]/).pop());
  const built = tableBuilder({ classes: classNames }).add(items()).table();
  const ctx = contextOf(built.columns, { classNames });
  const rows = selectRows(readQuery(mall.query), built.rows, ctx);
  const set = tableFromMall(mall, { columns: built.columns, rows }, ctx);
  const hidden = new Set(set.layout.hiddenColumns);
  const chosen = new Set(set.layout.chosen);
  const columns = set.columns.filter((c) => (c.opt ? chosen.has(c.key) : !hidden.has(c.key)));
  const x = {
    t: (sv) => sv, lang: "sv", className: mall.name, classes: [...new Set(rows.map((r) => classNames.get(r.category)))],
    columns, rows, groupColumns: set.layout.groupBy.map((key) => set.columns.find((c) => c.key === key)),
    formats: set.layout.formats, types: set.layout.types, countName: set.layout.countName, mall: { query: mall.query },
    models: ["check.ifc"], app: "check", now: new Date(2026, 10, 11),
  };
  out[path] = {
    rows: rows.length, missing: set.missing, read: mall,
    csv: Buffer.from((await buildExport("csv", x)).bytes).toString("base64"),
    mall: Buffer.from((await buildExport("mall", x)).bytes).toString("base64"),
  };
}
console.log(JSON.stringify(out));
"""


def check_malls_in_app(model, walls, others, names):
    """Every mall the app writes, one changed by hand and one as the pipeline writes them, opened in the app's
    table: the table it writes out is the script's, byte for byte, and the mall it writes again says what it said."""
    print("== malls opened in the app's table: the table it then writes is the one the script makes from the IFC")
    made = from_code(CODE, {"setups": {**SETUPS, **CHANGED_SETUP}, "walls": walls_given(walls, names), "others": others, "classes": CLASSES})
    items = items_of(model)
    with tempfile.TemporaryDirectory() as folder:
        folder = pathlib.Path(folder)
        ifc_path = folder / "check.ifc"
        model.write(str(ifc_path))
        malls = {}
        for n, (name, files) in enumerate(made.items()):
            path = folder / ("%d %s" % (n, files["mallName"]))
            path.write_bytes(base64.b64decode(files["mall"]))
            if name == "changed" and not change_by_hand(path):
                continue
            malls[name if name != "changed" else "changed by hand"] = path
        malls["as the pipeline writes one"] = folder / ("%s%s.xlsx" % (maker.PREFIX, "Pipeline"))
        pipeline_mall(malls["as the pipeline writes one"])
        ours = from_code(MALL_IN_APP_CODE, {"items": items, "classes": sorted({e.is_a() for e in model.by_type("IfcElement")}),
                                            "malls": [str(path) for path in malls.values()]})
        for name, path in malls.items():
            mine = ours[str(path)]
            _book, _sheet, query, columns = maker.read_mall(path)
            _book.close()
            read = mine["read"]
            check(read["query"] == query and [(c["type"], c["name"], c["format"]) for c in read["columns"]]
                  == [(c["said"], c["name"], c["format"]) for c in columns],
                  "%s: the app reads the mall otherwise than the script:\n      app   : %r\n      script: %r" % (name, read, (query, columns)))
            check(not mine["missing"], "%s: the app could not read the columns %r" % (name, mine["missing"]))
            target = folder / ("made %s.csv" % name)
            maker.make_table(path, ifc_path, target, model=model, notes=[])
            app_csv = base64.b64decode(mine["csv"])
            same_bytes = check(app_csv == target.read_bytes(), "%s: the app's CSV is not the script's:\n      app   : %r\n      script: %r"
                               % (name, app_csv[:400], target.read_bytes()[:400]))
            again = folder / ("again %s.xlsx" % name)
            again.write_bytes(base64.b64decode(mine["mall"]))
            _book, _sheet, query_again, columns_again = maker.read_mall(again)
            _book.close()
            said = [(c["said"], c["name"], c["format"]) for c in columns]
            said_again = [(c["said"], c["name"], c["format"]) for c in columns_again]
            same_mall = check(query_again == query and said_again == said, "%s: the mall written again says otherwise:\n      before: %r %r\n      after : %r %r"
                              % (name, query, said, query_again, said_again))
            print("   %-60s %d elements | CSV %s | mall written again %s" % (name, mine["rows"], "the same bytes" if same_bytes else "DIFFERS",
                                                                          "says the same" if same_mall else "DIFFERS"))


def check_changed_mall(model, walls):
    """A mall changed by hand can ask for more than the app writes; the script follows, and what it makes is worked out here."""
    print("== a mall changed by hand")
    made = from_code(CODE, {"setups": CHANGED_SETUP, "walls": walls_given(walls)})["changed"]
    with tempfile.TemporaryDirectory() as folder:
        folder = pathlib.Path(folder)
        ifc_path = folder / "check.ifc"
        model.write(str(ifc_path))
        mall = folder / made["mallName"]
        mall.write_bytes(base64.b64decode(made["mall"]))
        if not change_by_hand(mall):
            return

        target = folder / "made.xlsx"
        run = run_script(mall, ifc_path, target)
        if not check(run.returncode == 0, "the script failed on the changed mall: %s" % (run.stderr or run.stdout).strip()[-500:]):
            return
        check("'Link'" in run.stderr, "the script does not say that Link is no type it knows: %r" % run.stderr[-300:])

        # The first element of a group is the one with the least GlobalId.
        first = {}
        for wall, (name, kind, area, width, fire, littera, external) in zip(walls, WALLS):
            if kind not in first or wall.GlobalId < first[kind][0]:
                first[kind] = (wall.GlobalId, littera or "")
        link = "https://example.test/objekt/%s?goto=true"
        wanted = [
            ["type.Name", "Kinds.Area", "Kinds.Width", 'Kinds."Fire Rating"', "Antal", "Name", "GlobalId", "Kinds.Littera"],
            # The mean of three areas; the least width in metres, to two decimals; ratings that differ; how many; the
            # names in the one order of values and then in capitals; the first element's link and its littera.
            ["IV 70", (13.35 + 0.3 + 1.25) / 3, 1.01, "Varies", 3, "VÄGG 2, VÄGG 9, VÄGG 10", link % first["IV 70"][0], first["IV 70"][1]],
            ["YV 200", 2.5, 2.5, "EI60", 2, "ÅNGVÄGG, ÄRLIG VÄGG", link % first["YV 200"][0], first["YV 200"][1]],
            ["", 7, 0.9, "", 1, "ZETA", link % first[None][0], first[None][1]],
        ]
        before = len(failures)
        same_rows("the changed mall", wanted, sheet_rows(target))
        target_csv = folder / "made.csv"
        run_script(mall, ifc_path, target_csv)
        lines = list(csv.reader(io.StringIO(target_csv.read_bytes().decode("utf-8"), newline="")))
        check(lines[1][:3] == ["IV 70", "4.96666666667", "1.01"] and lines[3][:3] == ["", "7", "0.9"], "the CSV of the changed mall begins %r" % lines[1:])

        # No column with any of the words: a row an element.
        book = openpyxl.load_workbook(mall)
        sheet = book.active
        for c in range(1, sheet.max_column + 1):
            sheet.cell(maker.TYPES_ROW, c).value = None
        book.save(mall)
        book.close()
        run = run_script(mall, ifc_path, target)
        if check(run.returncode == 0, "the script failed on a mall without types: %s" % (run.stderr or run.stdout).strip()[-500:]):
            rows = sheet_rows(target)
            # Six walls, six rows; and "Antal" is then a name like any other, which no wall has.
            check(len(rows) == 1 + len(WALLS) and all(row[4] == "" for row in rows[1:]), "a mall without types gave %d rows: %r" % (len(rows) - 1, rows[1:3]))
        print("   AVERAGE, MIN, VARIES, scale and upper, a heading for the count, a column typed in, Link, a column without a type, no types at all:",
              "as worked out" if len(failures) == before else "see above")


# ------------------------------------------------------------------ the selector and the formats, read by the app

#: The app's selector (viewer/src/sheet/selector.js) over the rows the app makes of the model's elements.
SELECTOR_CODE = """
import { tableBuilder } from "./src/sheet/rows.js";
import { show } from "./src/engine/props.js";
import { contextOf, parsePath, readQuery, selectRows, unreadOf, valueAt } from "./src/sheet/selector.js";
const given = JSON.parse(await new Promise((done) => { let text = ""; process.stdin.on("data", (d) => { text += d; }).on("end", () => done(text)); }));
// As engine/props.js describes a value: text, with what the model holds it as.
const named = ([name, raw]) => ({ name, value: show(raw), ...(typeof raw === "number" ? { number: true } : {}), ...(typeof raw === "boolean" ? { boolean: true } : {}) });
const items = given.items.map((item) => ({
  ...item, attributes: item.attributes.map(named), typeAttributes: item.typeAttributes.map(named),
  groups: item.groups.map((g) => ({ ...g, properties: g.properties.map(named).sort((a, b) => a.name.localeCompare(b.name)) })),
}));
const classNames = new Map(given.classes.map((name) => [name.toUpperCase(), name]));
const built = tableBuilder({ classes: classNames }).add(items).table();
const ctx = contextOf(built.columns, { classNames });
const plain = (value) => {
  if (Array.isArray(value)) { return value.map(plain); }
  if (value && typeof value === "object") { return value.dict ? "DICT" : "ENTITY"; }
  return value ?? null;
};
const out = { queries: {}, paths: {} };
for (const query of given.queries) {
  try {
    const parsed = readQuery(query);
    const unread = unreadOf(parsed);
    out.queries[query] = unread.length > 0 ? "UNREAD" : selectRows(parsed, built.rows, ctx).map((row) => row.guid).sort();
  } catch (error) {
    out.queries[query] = "ERROR";
  }
}
for (const path of given.paths) {
  out.paths[path] = {};
  for (const row of built.rows) {
    try {
      out.paths[path][row.guid] = plain(valueAt(row, parsePath(path), ctx));
    } catch (error) {
      out.paths[path][row.guid] = error.constructor.name === "QueryError" && /not read by the table|not known/.test(error.message) ? "UNREAD" : "ERROR";
    }
  }
}
console.log(JSON.stringify(out));
"""

#: Queries put to both, each meant to try one thing: the grammar's corners, Python's comparisons, what the table holds.
SELECTOR_QUERIES = [
    "IfcWall", "IfcWall, query:class=IfcWall", "IfcWALL", "IfcSlab + IfcWallStandardCase", "IfcSlab + IfcWall +", "! IfcWall",
    "IfcWall, ! IfcWallStandardCase", "IfcWall /* the walls */, Name != Zeta",
    "IfcWall, Name=Zeta", 'IfcWall, Name *= "vägg"', 'IfcWall, Name != "Zeta"', 'IfcWall, Name = "Vägg 9"', "IfcWall, Name = Vägg 9",
    "IfcWall, Name=/V.*/", "IfcWall, Name=/[vV]ägg \\d+/", "IfcWall, Name=/.*\\bvägg/", "IfcWall, Name != NULL", "IfcWall, Description = NULL",
    'IfcWall, Tag = "0101"', "IfcWall, Tag = 0101", "IfcWall, PredefinedType = SOLIDWALL", "IfcWall, PredefinedType = Special",
    "IfcWall, PredefinedType = MOVABLE", "IfcWall, PredefinedType = PARTITIONING", "IfcWall, ObjectType = Special",
    "IfcWall, Kinds.IsExternal = TRUE", "IfcWall, Kinds.IsExternal != TRUE", 'IfcWall, Kinds.IsExternal = "TRUE"',
    'IfcWall, Kinds.IsExternal != "TRUE"', "IfcWall, Kinds.IsExternal = 1", "IfcWall, Kinds.IsExternal = FALSE",
    "IfcWall, Kinds.Width > 1000", "IfcWall, Kinds.Width >= 1010", "IfcWall, Kinds.Width < 2500", "IfcWall, Kinds.Width *= 900",
    "IfcWall, Kinds.Width = 900.0", "IfcWall, Kinds.Width = -1.5", "IfcWall, Kinds.Width = abc", "IfcWall, Kinds.Area < 2",
    'IfcWall, Kinds."Fire Rating" = EI60', 'IfcWall, Kinds."Fire Rating" = NULL', 'IfcWall, Kinds."Fire Rating" != NULL',
    'IfcWall, Kinds."Fire Rating" > EI30', 'IfcWall, Kinds."Fire Rating" *= 6', 'IfcWall, Kinds."Fire Rating" !*= 6',
    'IfcWall, Kinds.Littera = "0101"', "IfcWall, Kinds.Littera = 0101", "IfcWall, Kinds.Littera *= 01",
    "IfcWall, /Kin.*/.Width > 1000", "IfcWall, Kinds./Fire.*/ = EI30", 'IfcWall, /K.*/./L.*/ = "0103"', "IfcWall, Nothing.Width > 1",
    "IfcWall, Kinds.Width = /1.*/",
    'IfcWall, type = "IV 70"', 'IfcWall, type != "IV 70"', "IfcWall, type = NULL",
    'IfcWall, query:type.Name = "YV 200"', 'IfcWall, query:"type.Name" = "YV 200"', 'IfcWall, query:"storey.Name" = "Plan 2"',
    'IfcWall, query:"storey.Name" != "Plan 2"', 'query:"storey.Name" = "Plan 1"', 'IfcWall, query:"building.Name" = "Hus A"',
    'IfcWall, query:"Kinds.Width" > 1000', 'IfcWall, query:"materials.Name" = X', 'IfcWall, query:"materials.Name" != X',
    'IfcWall, query:"Kinds.IsExternal" = TRUE', "IfcWall, query:count = 1", "IfcWall, query:class = IfcWall",
    'IfcWall, query:"predefined_type" = SOLIDWALL', 'IfcWall, query:"/Kin.*/.Width" > 1000', 'IfcWall, query:"Name.Foo" = Zeta',
    "Kinds.Area > 5", "IfcWall + IfcSlab, Kinds.Area > 10", "IfcWall, Name != Zeta, Kinds.Width < 2000",
    "IfcProduct, Kinds.Width = 250", "IfcProduct, Kinds.Width = '250'", "IfcWall, Kinds.Littera = '0101'",
    'IfcWall, material = "Gips"', 'IfcWall, location = "Plan 1"',
]

SELECTOR_PATHS = [
    "Name", "Tag", "Description", "type.Name", "storey.Name", "building.Name", "class", "predefined_type", "count", "Kinds.Width",
    "Kinds.IsExternal", 'Kinds."Fire Rating"', "Kinds.Littera", "/Kin.*/.Width", "Kinds./.*i.*/", "Kinds", "Name.Foo", "type",
    "materials.Name", "Nothing.Width", "PredefinedType", "ObjectType", "GlobalId", "storey", "container.Name",
]


def items_of(model):
    """The model's walls and slab as the viewer's Items (engine/props.js describe), each value raw with its kind:
    what the app reads of them."""
    import ifcopenshell.util.element as element_util

    def plain_attributes(entity):
        out = []
        for name, value in entity.get_info(recursive=False).items():
            if name in ("id", "type") or value is None or isinstance(value, (ifcopenshell.entity_instance, tuple, list)):
                continue
            out.append([name, value])
        return out

    def properties(definitions):
        out = []
        for set_name, props in definitions.items():
            props = {name: value for name, value in props.items() if name != "id" and value is not None}
            out.append({"name": set_name, "props": props})
        return out

    items = []
    for element in model.by_type("IfcElement"):
        kind = element_util.get_type(element)
        groups = []
        if kind:
            for found in properties(element_util.get_psets(kind)):
                groups.append({"name": found["name"], "origin": "type", "properties": [[n, v] for n, v in found["props"].items()]})
        for found in properties(element_util.get_psets(element, should_inherit=False)):
            groups.append({"name": found["name"], "origin": "instance", "properties": [[n, v] for n, v in found["props"].items()]})
        storey = element_util.get_parent(element, ifc_class="IfcBuildingStorey")
        building = element_util.get_parent(element, ifc_class="IfcBuilding")
        items.append({
            "guid": element.GlobalId, "category": element.is_a().upper(), "model": 1, "file": "check.ifc",
            "attributes": plain_attributes(element), "type": kind.Name if kind else None,
            "typeAttributes": plain_attributes(kind) if kind else [], "groups": groups,
            "storey": storey.Name if storey else None, "building": building.Name if building else None,
        })
    return items


def plain(value):
    """A value of get_element_value as the comparison has it: a number to twelve digits, a set or an entity by its kind."""
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    if isinstance(value, dict):
        return "DICT"
    if isinstance(value, ifcopenshell.entity_instance):
        return "ENTITY"
    if isinstance(value, float):
        return maker.tidy(value)
    return value


#: Where the app and IfcOpenShell are known to part, and why: a row holds a number to twelve digits (engine/props.js
#: `show`), so a width of 1009.9999999999957 IS 1010 to the table and is not to IfcOpenShell.
NOISE = {"IfcWall, Kinds.Width >= 1010"}
#: And a pattern that matches SEVERAL properties of a set gives them in the order of their names, the order the viewer
#: has them in (engine/props.js `group` sorts them), where IfcOpenShell gives them in the model's: the same values.
IN_NAME_ORDER = {"Kinds./.*i.*/"}


def check_selector(model):
    print("== the selector, read by the app: queries against filter_elements, paths against get_element_value")
    items = items_of(model)
    drawn = {item["guid"] for item in items}
    by_guid = {element.GlobalId: element for element in model.by_type("IfcElement")}
    made = from_code(SELECTOR_CODE, {"items": items, "classes": sorted({e.is_a() for e in by_guid.values()}),
                                     "queries": SELECTOR_QUERIES, "paths": SELECTOR_PATHS})
    agreed = refused = noise = 0
    for query in SELECTOR_QUERIES:
        try:
            theirs = sorted(e.GlobalId for e in selector.filter_elements(model, query) if getattr(e, "GlobalId", None) in drawn)
        except Exception:  # noqa: BLE001
            theirs = "ERROR"
        ours = made["queries"][query]
        if ours == "UNREAD":
            refused += 1
            continue
        if query in NOISE:
            noise += 1
            check(ours != theirs, "%r: the app and IfcOpenShell now agree on a width with noise; NOISE can go" % query)
            continue
        if check(ours == theirs, "query %r: the app selects %s, IfcOpenShell %s" % (
                query, ours if isinstance(ours, str) else [by_guid[g].Name for g in ours],
                theirs if isinstance(theirs, str) else [by_guid[g].Name for g in theirs])):
            agreed += 1
    print("   %d queries the same, %d refused by name (facets the table cannot follow), %d known to differ (noise in a number)"
          % (agreed, refused, noise))
    paths_same = paths_refused = 0
    for path in SELECTOR_PATHS:
        for guid, element in by_guid.items():
            ours = made["paths"][path].get(guid)
            if ours == "UNREAD":
                paths_refused += 1
                continue
            try:
                theirs = plain(selector.get_element_value(element, path))
            except Exception:  # noqa: BLE001
                theirs = "ERROR"
            if path in IN_NAME_ORDER and isinstance(ours, list) and isinstance(theirs, list):
                spelled = lambda v: repr(float(v)) if maker.is_number(v) else repr(v)  # noqa: E731
                ours, theirs = sorted(map(spelled, ours)), sorted(map(spelled, theirs))
            if check(ours == theirs, "path %r of %s %r: the app %r, IfcOpenShell %r" % (path, element.is_a(), element.Name, ours, theirs)):
                paths_same += 1
    print("   %d path values the same, %d refused by name" % (paths_same, paths_refused))


#: Formats put to both: (format, values). Every function of the language, Python's printing of numbers, its rounding,
#: a text where a number was wanted, and what is no format of the language at all.
FORMATS = [
    ("upper({{value}})", ["Vägg 9", "ärlig vägg", 2510, "say \"hi\"", "back\\slash", "two\nlines"]),
    ("lower({{value}})", ["ABC Å", 3.5]),
    ("title({{value}})", ["hello world's 1st", "ÅNG vägg"]),
    ("round({{value}}, 0.01)", [2.345, 2.355, 2510.000000000012, -1.005, "abc", 0, 1e-9, 123456789.125, "12.5 m"]),
    ("round({{value}}, 5)", [12, 12.5, 17.5, -12.5, 1e30]),
    ("round({{value}}, 0.10)", [2.345]),
    ("round({{value}}, 1e-2)", [2.345]),
    ("{{value}} * 0.001", [2510, 1010.5, "x", 0.1]),
    ("{{value}} / 3", [10, 9, 0]),
    ("{{value}} / 0", [10]),
    ("{{value}} + 1", [1, "a", 0.2, "None"]),
    ("{{value}} - 0.1", [0.3, "a"]),
    ("{{value}}*1000", [0.1, 1e-7, 123456789012345680]),
    ("{{value}} * -2", [3]),
    ("{{value}} - -2", [3]),
    ("int({{value}})", [2.9, -2.9, "7", "x"]),
    ("number({{value}})", [1234567, 1234.5, "1234567.25", 1e16, 0.0001]),
    ("number({{value}}, \",\")", [1234.5, 12]),
    ("number({{value}}, \",\", \" \")", [1234567.891, 1234567]),
    ("metric_length({{value}}, 0.001, 3)", [2.5, 1.0005, 0.0025, -0.0004, 1234.56789]),
    ("metric_length({{value}}, 0.5, 1)", [1.25, 1.75, 2.25]),
    ("imperial_length({{value}}, 4)", [1.5, 3.0, 2.1, 0.03]),
    ("imperial_length({{value}}, 8, \"inch\", \"foot\")", [17.5, 24, 5.0625]),
    ("imperial_length({{value}}, 16, \"inch\", \"inch\", false)", [17.5, 24]),
    ("concat({{value}}, \" m²\")", ["12", 3.5]),
    ("concat(\"[\", {{value}}, \"]\", {{value}})", ["a"]),
    ("concat({{value}}, {{x}})", ["a"]),
    ("substr({{value}}, 0, 3)", ["Ångvägg", "ab"]),
    ("substr({{value}}, -2)", ["Ångvägg"]),
    ("sort({{value}})", ["cba"]),
    ("reverse({{value}})", ["abc"]),
    ("join(\"-\", sort({{value}}))", ["cab"]),
    ("upper(  {{value}}  )", ["x"]),
    ("upper ({{value}})", ["x"]),
    ("upper({{value}}) + lower({{value}})", ["Ab"]),
    ("(({{value}}))", ["x"]),
    ("{{value}}", [3]),
    ("{{value}} m", [5]),
    ("https://example.test/objekt/{{value}}?goto=true", ["2O2Fr$t4X7Zf8NOew3FLOH"]),
    ("scale({{value}},0.001, 1)", [2510, 1049.95, "x"]),
    ("scale({{value}}, 1e-3, 2)", [2675]),
]

FORMAT_CODE = """
import { formatterOf } from "./src/sheet/format.js";
const given = JSON.parse(await new Promise((done) => { let text = ""; process.stdin.on("data", (d) => { text += d; }).on("end", () => done(text)); }));
console.log(JSON.stringify(given.map(([form, values]) => {
  const made = formatterOf(form);
  return values.map((value) => (made === null ? value : made.apply(value)));
})));
"""


def check_formats():
    print("== the formats (row 6), read by the app: against IfcOpenShell's format language and the script")
    ours = from_code(FORMAT_CODE, FORMATS)
    same_count = 0
    for (form, values), mine in zip(FORMATS, ours):
        made = maker.formatter({"format": form, "letter": "A", "name": "x"}, [])
        theirs = [value if made is None else made(value) for value in values]
        # The same values, and each the same kind: a number stays one (scale), a text is one.
        if check(mine == theirs and all(maker.is_number(a) == maker.is_number(b) for a, b in zip(mine, theirs)),
                 "format %r: the app %r, the script %r" % (form, mine, theirs)):
            same_count += 1
    print("   %d of %d formats give the same, value for value" % (same_count, len(FORMATS)))


# ------------------------------------------------------------------ an export against the script

STOCK =("GROUP", "SUM", "AVERAGE", "MIN", "MAX", "CONCAT", "VARIES")


def ifccsv_grouping(model, query, columns):
    """The same table grouped by IfcCSV itself, for telling how far plain IfcCSV gets. A text when it stops."""
    # IfcCSV's own way to count: its attribute `count`, summed.
    asked = [("count", "SUM") if spec["type"] == "COUNT" else (spec["name"], spec["type"]) for spec in columns]
    if any(kind not in STOCK for _, kind in asked) or len({name for name, _ in asked}) != len(asked):
        return "it has no word for one of the types"
    engine = ifccsv.IfcCsv()
    try:
        engine.export(
            model, selector.filter_elements(model, query), [name for name, _ in asked],
            output=None, format=None, include_global_id=False, null="", empty="", bool_true="TRUE", bool_false="FALSE",
            sort=[{"name": name, "order": "ASC"} for name, kind in asked if kind == "GROUP"],
            groups=[{"name": name, "type": kind, "varies_value": maker.VARIES} for name, kind in asked],
        )
    except Exception as error:  # noqa: BLE001
        return "%s: %s" % (type(error).__name__, str(error)[:120])
    return [list(row) for row in engine.results]


def check_export(ifc_path, table_path, csv_path=None, mall_path=None, elements_path=None):
    print("==", table_path.name, "against", ifc_path.name)
    book, _sheet, query, columns = maker.read_mall(mall_path or table_path)
    book.close()
    if mall_path:
        other, _, table_query, table_columns = maker.read_mall(table_path)
        other.close()
        check(table_columns == columns and table_query == query, "the mall and the sheet the table carries do not say the same")
        check_mall(mall_path.name, mall_path)
    folding = []
    ours = group_rows(table_path, folding)
    check(not folding, "the rows folded in under the groups: %s" % "; ".join(folding[:3]))
    names = [spec["name"] for spec in columns]
    # A row an element is a table grouped on the GlobalId too.
    each = any(spec["type"] == "GROUP" and spec["name"] == "GlobalId" for spec in columns)
    print("   query:", query, "| columns:", len(columns), "| a row an element" if each else "| grouped on " + ", ".join(
        spec["name"] for spec in columns if spec["type"] == "GROUP"))

    def ids_of(rows):
        at = rows[0].index("GlobalId")
        return {row[at] for row in rows[1:] if len(row) > at}

    model = ifcopenshell.open(str(ifc_path))
    lines = maker.fetch(model, query, columns)
    drawn = None
    if elements_path:
        if elements_path.suffix.lower() == ".csv":
            drawn = ids_of(list(csv.reader(io.StringIO(elements_path.read_bytes().decode("utf-8"), newline=""))))
        else:
            drawn = ids_of(sheet_rows(elements_path))
    elif each:
        drawn = ids_of(ours)
    undrawn = 0
    if drawn is not None:
        undrawn = sum(1 for line in lines if line[0] not in drawn)
        missing = drawn - {line[0] for line in lines}
        check(not missing, "%d elements of the app's table IfcCSV does not give: %r" % (len(missing), sorted(missing)[:5]))
        lines = [line for line in lines if line[0] in drawn]
    notes = []
    headers, rows = maker.build(lines, columns, notes)
    check(not notes, "the script had something to say of the mall: %s" % "; ".join(notes))

    width = len(headers)
    check(ours[0][:width] == headers, "the headings differ:\n      app   : %r\n      script: %r" % (ours[0][:width], headers))
    if len(ours[0]) > width:
        print("   columns only the app has (not in the IFC):", ours[0][width:])
    # The workbook's cells are what Excel can hold: a text longer than that is cut, by the app and by the script alike.
    wrong = same_rows(table_path.name, ours[1:], [[maker.as_excel_holds(value) for value in row] for row in rows], width)
    print("   %d elements%s -> %d rows; %d cells compared in their order, %d differ"
          % (len(lines), " (and %d only IfcCSV has: without a drawn shape)" % undrawn if undrawn else "", len(rows), len(rows) * width, wrong))

    if csv_path:
        app_csv = csv_path.read_bytes()
        check(not app_csv.startswith(b"\xef\xbb\xbf"), "the CSV starts with a byte order mark; IfcCSV's does not")
        if len(ours[0]) == width:
            with tempfile.TemporaryDirectory() as folder:
                made = pathlib.Path(folder) / "made.csv"
                maker.write_csv(made, headers, rows)
                identical = made.read_bytes() == app_csv
            check(identical, "%s is not what the script writes, byte for byte" % csv_path.name)
            print("   %s: %s" % (csv_path.name, "the same bytes as the script's" if identical else "DIFFERS"))
        else:
            mine = list(csv.reader(io.StringIO(app_csv.decode("utf-8"), newline="")))
            check([row[:width] for row in mine[1:]] == [[maker.as_cell_text(v) for v in row] for row in rows], "%s differs from the script's" % csv_path.name)

    if not each:
        own = ifccsv_grouping(model, query, columns)
        if isinstance(own, str):
            print("   IfcCSV's own grouping stops on this table (%s)" % own)
        else:
            keyed = [c for c, spec in enumerate(columns) if spec["type"] == "GROUP"]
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
        run = run_script(mall_path or table_path, ifc_path, target)
        if check(run.returncode == 0, "the script failed: %s" % (run.stderr or run.stdout).strip()[-500:]):
            written = sheet_rows(target)
            check(written[0] == names, "the workbook the script wrote has other headings")
            if not undrawn:
                same_rows("the workbook the script wrote", ours[1:], written[1:], width)
            print("   the script, run by itself:", run.stdout.strip().split(" -> ")[0], "->", len(written) - 1, "rows")


if __name__ == "__main__":
    arguments = sys.argv[1:]
    print("ifccsv", getattr(ifccsv, "__version__", "?"), "| ifcopenshell", ifcopenshell.version)
    if not arguments:
        fixture = json.loads(NAMES.read_text(encoding="ascii"))
        made_model, made_walls, made_others = make_model(fixture)
        check_spellings(made_model, made_walls[0], fixture)
        check_selector(made_model)
        check_formats()
        check_code_against_script(made_model, made_walls, made_others, fixture)
        check_changed_mall(made_model, made_walls)
        check_malls_in_app(made_model, made_walls, made_others, fixture)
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
