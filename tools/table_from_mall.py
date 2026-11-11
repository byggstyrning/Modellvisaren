"""Makes a table from an IFC file as a mall says it is to be.

    python tools/table_from_mall.py <mall.xlsx> <model.ifc> [<table.xlsx> | <table.csv> | <folder>]
    python tools/table_from_mall.py <folder of malls> <model.ifc> [<folder>]

    pip install ifcopenshell ifccsv openpyxl

A mall is a template: a workbook whose sheet says which elements a table is of and what its columns
are, and holds no values. Modellvisaren's Ritning tab writes one with Exportera > Mall, of the table as
it is set up there, and one can as well be written by hand. Its layout is the one the quantity
pipeline's own templates have ("Template 4401 Gipsväggar.xlsx" and the script that reads it,
docs/BESLUT.md 25), and this script reads the same cells that one does:

         A                  B                               C
    1    IFC Query:         IfcWall, query:class=IfcWall           which elements: IfcOpenShell's selector
    2
    3    IFC Excel Table:
    4    GROUP              SUM                             COUNT  what each column is to a group
    5    type.Name          Qto_WallBaseQuantities.Length   st     the column: an IfcCSV attribute, its heading too
    6                       scale({{value}},0.001, 1)              a format for its values, where one is wanted

What a column can be (row 4):

    GROUP      the elements that agree in every GROUP column are one row
    SUM  AVERAGE  MIN  MAX     of the group's numbers
    CONCAT     the group's values, each once
    VARIES     the value they all share, or the word Varies
    COUNT      how many elements the group holds; its name (row 5) is only its heading
    nothing, or a word that is none of these (the pipeline's Link):
               the value of the group's first element, by GlobalId

A table with a row for every element is said the same way: every column GROUP, the GlobalId among
them. A mall where no column has any of the words is read as a row an element too.

What a format can be (row 6), with {{value}} where the value goes:

    scale({{value}}, 0.001, 1)   the number times 0.001, to one decimal; it stays a number
    upper({{value}}), round({{value}}, 2), ...   anything IfcCSV's own format language takes; a text
    anything else                the value put where {{value}} stands, as text (a web address)

`scale` is the pipeline's word and not IfcCSV's. That pipeline's own IfcCSV could not be read when this
was written, so what `scale` and COUNT do here is how its template reads, not something held against
it; neither does this script write that pipeline's last row of sums.

A query IfcOpenShell cannot read as it stands is tried once more with its single quotes as double
quotes, and the script says so: the pipeline's templates write BIP.ContractID = '4401 Gipsväggar' (their
query goes through a command line, inside double quotes), and IfcOpenShell 0.9.0 knows only "...".

The table goes where the third argument says: an .xlsx (the table, and after it the mall it was made
from) or a .csv (the table alone, as IfcCSV writes a CSV). Without one it is written beside the mall
under the mall's name without "Template ", which is where the pipeline puts it. With a folder of malls
every "Template *.xlsx" in it is made, the IFC opened once.

The rows are ordered by their cells from the left. Grouping and order are done HERE, not by IfcCSV,
though they mean what IfcCSV's own mean. IfcCSV groups on a number as it is printed, so 1010.0 and
1009.9999999999957 - one door width in a Revit export - are two groups; it sorts a column that mixes
numbers and missing values by comparing a number with a text, and stops; and its CONCAT comes out in
another order every run. So the values are taken from IfcCSV ungrouped, every number rounded to twelve
digits as Modellvisaren shows it, and then grouped and ordered by the rules below, which are the ones
Modellvisaren's own table follows (viewer/src/sheet/ifccsv.js `tableOf`, viewer/src/sheet/rows.js
`compareValues`). tools/check_ifccsv.py holds the two to one another on real models.
"""

import csv
import functools
import math
import pathlib
import re
import sys

import openpyxl
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

import ifcopenshell
import ifcopenshell.util.selector

import ifccsv

#: Where a mall says what: the query's cell, and the rows of types, names and formats.
QUERY_CELL = "B1"
TYPES_ROW, NAMES_ROW, FORMATS_ROW = 4, 5, 6
#: What a mall's sheet begins with (A1), and what a mall's file name holds: the pipeline finds its templates by it.
LABEL = "IFC Query:"
PREFIX = "Template "
#: What a column can be to a group. COUNT is the template's own word; the others are IfcCSV's.
TYPES = ("GROUP", "SUM", "AVERAGE", "MIN", "MAX", "CONCAT", "VARIES", "COUNT")
#: The most text an Excel cell holds. A CONCAT of a name every element has its own of gets there.
MAX_TEXT = 32767
#: What VARIES says of a group whose values differ.
VARIES = "Varies"
#: A format that is the pipeline's own: the value times a factor, to so many decimals.
SCALE = re.compile(r"\s*scale\(\s*\{\{value\}\}\s*,\s*([^,()]+?)\s*,\s*([0-9]+)\s*\)\s*\Z")


class MallError(Exception):
    """The mall cannot be read, or says something that cannot be done."""


# ------------------------------------------------------------------ reading the mall


def as_text(value):
    """A cell as the text it stands for: nothing is "", and Excel's own yes and no are the words."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def mall_sheet(book):
    """The sheet that is the mall: the first that begins "IFC Query:", or the one the workbook opens on.

    The pipeline's script reads the sheet the workbook opens on. A table Modellvisaren wrote with its
    values opens on the table and carries its mall as the second sheet, so the label is looked for first.
    """
    for sheet in book.worksheets:
        if as_text(sheet["A1"].value).strip().lower().startswith(LABEL.lower().rstrip(":")):
            return sheet
    return book.active


def read_mall(path):
    """The mall at `path`: `(workbook, sheet, query, columns)`.

    A column is `{type, said, name, format, letter}`: what rows 4, 5 and 6 say in one column of the
    sheet. `type` is in capitals, "" for none, and `said` is the word as it stands there. Only a column
    with a name is a column of the table.
    """
    book = openpyxl.load_workbook(path)
    sheet = mall_sheet(book)
    query = as_text(sheet[QUERY_CELL].value).strip()
    if not query:
        raise MallError("%s: %s of the sheet %r holds no query: which elements are the rows?" % (path, QUERY_CELL, sheet.title))
    columns = []
    for c in range(1, sheet.max_column + 1):
        kind = as_text(sheet.cell(TYPES_ROW, c).value).strip()
        name = as_text(sheet.cell(NAMES_ROW, c).value).strip()
        form = as_text(sheet.cell(FORMATS_ROW, c).value).strip()
        letter = get_column_letter(c)
        if not name:
            if kind or form:
                raise MallError("%s: column %s of the sheet %r has %s and no name in row %d"
                                % (path, letter, sheet.title, "a type" if kind else "a format", NAMES_ROW))
            continue
        columns.append({"type": kind.upper(), "said": kind, "name": name, "format": form, "letter": letter})
    if not columns:
        raise MallError("%s: row %d of the sheet %r names no columns" % (path, NAMES_ROW, sheet.title))
    return book, sheet, query, columns


def notes_on(columns):
    """What of a mall this script does in its own way: said aloud, because a misspelt type is one of them."""
    notes = []
    for spec in columns:
        if spec["type"] and spec["type"] not in TYPES:
            notes.append("column %s (%s): the type %r is not one of %s; the column gets the value of the group's first element"
                         % (spec["letter"], spec["name"], spec["said"], ", ".join(TYPES)))
    return notes


# ------------------------------------------------------------------ the values, from IfcCSV


def tidy(number):
    """A number without the noise of how it is stored or added: twelve digits, as Modellvisaren has every number."""
    if isinstance(number, int) or number.is_integer() or number != number or number in (math.inf, -math.inf):
        return number
    return float("%.12g" % number)


def clean(value):
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, (int, float)):
        return tidy(value)
    if value is None:
        return ""
    return value if isinstance(value, str) else str(value)


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def elements_of(model, query, notes):
    """The elements the query asks for. One that IfcOpenShell cannot read is tried again with its
    single quotes as double quotes, which is how the pipeline's own templates write a text with a space."""
    try:
        return ifcopenshell.util.selector.filter_elements(model, query)
    except Exception as error:  # noqa: BLE001
        if "'" in query:
            again = query.replace("'", '"')
            try:
                found = ifcopenshell.util.selector.filter_elements(model, again)
            except Exception:  # noqa: BLE001
                pass
            else:
                notes.append("the query's single quotes were read as double quotes, the only ones IfcOpenShell knows: %s" % again)
                return found
        raise MallError("IfcOpenShell does not read the query %r: %s: %s" % (query, type(error).__name__, str(error)[:300])) from None


def fetch(model, query, columns, notes=None):
    """A row an element, in the order of their GlobalIds: `[GlobalId, value, ...]`, a value for every
    column of the mall, as IfcCSV gives it and then tidied. A COUNT column's value is 1: an element.
    `notes` is a list that gets what is worth saying of how it went."""
    asked = []
    for spec in columns:
        if spec["type"] != "COUNT" and spec["name"] not in asked:
            asked.append(spec["name"])
    elements = elements_of(model, query, [] if notes is None else notes)
    engine = ifccsv.IfcCsv()
    try:
        engine.export(
            model,
            elements,
            # A list of its own: IfcCSV puts the GlobalId into the one it is handed.
            list(asked),
            output=None,
            format=None,
            include_global_id=True,
            null="",
            empty="",
            bool_true="TRUE",
            bool_false="FALSE",
            concat=", ",
            # Named, and by a column that is always text: left to itself IfcCSV orders by the first column,
            # and stops when that one mixes numbers with the text of a missing value.
            sort=[{"name": "GlobalId", "order": "ASC"}],
        )
    except Exception as error:  # noqa: BLE001
        raise MallError("IfcCSV stopped on the mall's names (%s): %s: %s"
                        % (", ".join(asked), type(error).__name__, str(error)[:300])) from None
    place = {name: n + 1 for n, name in enumerate(asked)}
    lines = [[row[0]] + [1 if spec["type"] == "COUNT" else clean(row[place[spec["name"]]]) for spec in columns]
             for row in engine.results]
    # By the GlobalId as it is written: IfcCSV's own order takes two ids that differ in case alone as one.
    lines.sort(key=lambda line: line[0])
    return lines


# ------------------------------------------------------------------ the one order of values

_SWEDISH = {ord("å"): "{", ord("ä"): "|", ord("ö"): "}"}
_text_keys = {}


def _units(text):
    """A text as JavaScript compares it: by its UTF-16 units."""
    return text.encode("utf-16-be", "surrogatepass")


def _text_key(text):
    key = _text_keys.get(text)
    if key is None:
        key = re.split("([0-9]+)", text.lower().translate(_SWEDISH))
        _text_keys[text] = key
    return key


def _compare_text(a, b):
    x, y = _text_key(a), _text_key(b)
    for i in range(min(len(x), len(y))):
        if x[i] == y[i]:
            continue
        if i % 2 == 1:
            p, q = x[i].lstrip("0"), y[i].lstrip("0")
            order = (len(p) > len(q)) - (len(p) < len(q)) or (p > q) - (p < q)
        else:
            p, q = _units(x[i]), _units(y[i])
            order = (p > q) - (p < q)
        if order:
            return order
    if len(x) != len(y):
        return (len(x) > len(y)) - (len(x) < len(y))
    p, q = _units(a), _units(b)
    return (p > q) - (p < q)


def compare_values(a, b):
    """A number before a text, numbers by size, texts as people read them (case apart, digits as
    numbers, the Swedish letters last), and nothing at all last. rows.js `compareValues`, to the letter."""
    ka = 2 if a == "" else 0 if is_number(a) else 1
    kb = 2 if b == "" else 0 if is_number(b) else 1
    if ka != kb:
        return ka - kb
    if ka == 0:
        return (a > b) - (a < b)
    return _compare_text(a, b) if ka == 1 else 0


def js_number(number):
    """A number as JavaScript prints it, which is how Modellvisaren writes one into a CSV: 2510, 0.5, 1e-7."""
    if isinstance(number, int):
        return str(number)
    if number != number or number in (math.inf, -math.inf):
        return str(number)
    if number.is_integer() and abs(number) < 1e21:
        return str(int(number))
    sign = "-" if number < 0 else ""
    mantissa, _, exponent = repr(abs(number)).partition("e")
    whole, _, fraction = mantissa.partition(".")
    digits = (whole + fraction).lstrip("0")
    # The number is 0.<digits> x 10^point.
    point = (len(whole.lstrip("0")) if whole.strip("0") else -(len(fraction) - len(fraction.lstrip("0")))) + int(exponent or 0)
    digits = digits.rstrip("0") or "0"
    if len(digits) <= point <= 21:
        return sign + digits + "0" * (point - len(digits))
    if 0 < point <= 21:
        return sign + digits[:point] + "." + digits[point:]
    if -6 < point <= 0:
        return sign + "0." + "0" * -point + digits
    power = point - 1
    return sign + digits[0] + ("." + digits[1:] if len(digits) > 1 else "") + "e" + ("+" if power >= 0 else "-") + str(abs(power))


def as_cell_text(value):
    return js_number(value) if is_number(value) else value


# ------------------------------------------------------------------ grouping, order, formats


def add(numbers):
    """The numbers added one after the other, as JavaScript adds them. Not `sum`: since Python 3.12 that
    carries the rounding along (Neumaier), which is better and is not what Modellvisaren's table does,
    so a sum would differ from its in the twelfth digit now and then (seen: four of eighteen tables)."""
    total = 0
    for number in numbers:
        total += number
    return total


def gather(values, kind):
    """One value of a group of rows, as the column's type says."""
    # From the least up: a sum then comes out the same whatever order the elements are in, to the last digit.
    # Modellvisaren meets them in the model's order and adds them the same way, and its file is to be this one.
    numbers = sorted(value for value in values if is_number(value))
    if kind == "COUNT":
        return len(values)
    if kind == "SUM":
        return tidy(add(numbers)) if numbers else 0
    if kind == "AVERAGE":
        return tidy(add(numbers) / len(numbers)) if numbers else ""
    if kind == "MIN":
        return numbers[0] if numbers else ""
    if kind == "MAX":
        return numbers[-1] if numbers else ""
    if kind == "CONCAT":
        seen = {}
        for value in values:
            if value != "":
                seen.setdefault((is_number(value), value), value)
        return ", ".join(as_cell_text(value) for value in sorted(seen.values(), key=functools.cmp_to_key(compare_values)))
    if kind == "VARIES":
        first = values[0]
        same = all(is_number(value) == is_number(first) and value == first for value in values)
        return first if same else VARIES
    # GROUP: the value the rows share. No type, or a word that is not one of these: the first element's.
    return values[0]


def formatter(spec, notes):
    """What row 6 makes of a value of this column, or None where it says nothing."""
    form = spec["format"]
    if not form or form == "{{value}}" or "{{value}}" not in form:
        return None
    scale = SCALE.match(form)
    if scale:
        try:
            factor, decimals = float(scale.group(1)), int(scale.group(2))
        except ValueError:
            raise MallError("column %s (%s): the format %r scales by %r, which is no number"
                            % (spec["letter"], spec["name"], form, scale.group(1))) from None
        return lambda value: tidy(round(value * factor, decimals)) if is_number(value) else value

    failed = []

    def formatted(value):
        text = as_cell_text(value)
        try:
            # As IfcCSV formats a value: quoted into the expression, and what comes out is a text.
            made = ifcopenshell.util.selector.format(form.replace("{{value}}", '"' + text.replace('"', '\\"') + '"'))
            return made if isinstance(made, str) or is_number(made) else str(made)
        except Exception:  # noqa: BLE001
            # Not IfcCSV's format language: a web address, say. The value where it is asked for.
            if not failed and re.match(r"\s*\w+\(", form):
                notes.append("column %s (%s): the format %r is not one IfcCSV reads; the value is put where {{value}} stands"
                             % (spec["letter"], spec["name"], form))
            failed.append(True)
            return form.replace("{{value}}", text)

    return formatted


def build(lines, columns, notes=None):
    """The table from a row an element (`fetch`): grouped where the mall says so, ordered, formatted.

    Gives `(headers, rows)`. `notes` is a list that gets what is worth saying of how it went.
    """
    notes = [] if notes is None else notes
    rows = [line[1:] for line in lines]

    if any(spec["type"] in TYPES for spec in columns):
        keyed = [c for c, spec in enumerate(columns) if spec["type"] == "GROUP"]
        groups = {}
        for row in rows:
            key = tuple((is_number(row[c]), row[c]) for c in keyed)
            groups.setdefault(key, []).append(row)
        rows = [[gather([row[c] for row in members], spec["type"]) for c, spec in enumerate(columns)]
                for members in groups.values()]

    def order(x, y):
        for a, b in zip(x, y):
            found = compare_values(a, b)
            if found:
                return found
        return 0

    rows.sort(key=functools.cmp_to_key(order))

    for c, spec in enumerate(columns):
        made = formatter(spec, notes)
        if made is not None:
            for row in rows:
                if row[c] != "":
                    row[c] = made(row[c])

    return [spec["name"] for spec in columns], rows


# ------------------------------------------------------------------ writing the table


def write_csv(path, headers, rows):
    """The table alone, as IfcCSV writes a CSV: comma, UTF-8, quotes only where a cell needs them."""
    with open(path, "w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file)
        writer.writerow(headers)
        for row in rows:
            writer.writerow([as_cell_text(value) for value in row])


def as_excel_holds(value):
    """A text as an Excel cell can hold it, which is how Modellvisaren writes it: at most 32 767
    characters, and none that XML has no place for. (A CSV has every text whole.)"""
    return ILLEGAL_CHARACTERS_RE.sub("", value[:MAX_TEXT]) if isinstance(value, str) else value


def write_xlsx(path, book, mall, title, headers, rows):
    """The table first, and after it the mall it was made from: the workbook the mall came in, without
    its other sheets."""
    for other in [sheet for sheet in book.worksheets if sheet is not mall]:
        book.remove(other)
    table = book.create_sheet(title, 0)
    # Its headings as Modellvisaren writes them: bold on grey, a line under.
    look = (Font(bold=True), PatternFill("solid", fgColor="FFE7E6E6"), Border(bottom=Side(style="thin", color="FF808080")))
    for c, header in enumerate(headers, start=1):
        cell = table.cell(1, c, header)
        cell.font, cell.fill, cell.border = look
    for r, row in enumerate(rows, start=2):
        for c, value in enumerate(row, start=1):
            if value == "":
                continue
            value = as_excel_holds(value)
            table.cell(r, c, int(value) if isinstance(value, float) and value.is_integer() and abs(value) < 1e15 else value)
    for c, header in enumerate(headers, start=1):
        longest = max([len(header)] + [len(as_cell_text(row[c - 1])) for row in rows[:300]])
        table.column_dimensions[get_column_letter(c)].width = max(8, min(60, longest + 2))
    table.freeze_panes = "A2"
    table.auto_filter.ref = "A1:%s%d" % (get_column_letter(max(1, len(headers))), len(rows) + 1)
    book.active = 0
    for sheet in book.worksheets:
        sheet.sheet_view.tabSelected = sheet is table
    book.save(path)


def sheet_title(mall_path, query):
    """What the table's sheet is called: what Modellvisaren calls it. That is the mall's name without
    "Template " (IfcWall, Alla klasser); for a mall that is not named so - the sheet a table of
    Modellvisaren's carries - the one class its query asks for; else Table."""
    if PREFIX in mall_path.name:
        title = mall_path.stem.replace(PREFIX, "")
    else:
        one = re.fullmatch(r"\s*(Ifc\w+)\s*(?:,\s*query:class=\1\s*)?", query)
        title = one.group(1) if one else ""
    # As Excel takes a sheet's name: 31 characters, none of \ / ? * [ ] :, no apostrophe at either end.
    return re.sub(r"[\\/?*\[\]:]", "_", title).strip("'").strip()[:31] or "Table"


def table_path(mall_path, ifc_path, output=None):
    """Where a mall's table goes when nobody says: beside the mall (or into the folder `output`), under
    the mall's name without "Template ". A mall that is not named so gets the IFC file's name in front."""
    if output is not None and not output.is_dir():
        return output
    name = mall_path.name.replace(PREFIX, "") if PREFIX in mall_path.name else "%s - %s" % (ifc_path.stem, mall_path.name)
    return (output if output is not None else mall_path.parent) / name


def make_table(mall_path, ifc_path, output=None, model=None, notes=None):
    """The table of the mall at `mall_path` from the IFC at `ifc_path` (or from `model`, that file opened),
    written to `output`. Gives `(output, elements, rows)`."""
    mall_path, ifc_path = pathlib.Path(mall_path), pathlib.Path(ifc_path)
    notes = [] if notes is None else notes
    book, mall, query, columns = read_mall(mall_path)
    notes.extend(notes_on(columns))
    output = table_path(mall_path, ifc_path, pathlib.Path(output) if output else None)
    kind = output.suffix.lower()
    if kind not in (".xlsx", ".csv"):
        raise MallError("the table is written as .xlsx or .csv, not as %s" % (output.suffix or "a file without an ending"))
    if model is None:
        model = ifcopenshell.open(str(ifc_path))
    lines = fetch(model, query, columns, notes)
    headers, rows = build(lines, columns, notes)
    if kind == ".csv":
        write_csv(output, headers, rows)
    else:
        write_xlsx(output, book, mall, sheet_title(mall_path, query), headers, rows)
    book.close()
    return output, len(lines), len(rows)


def main(arguments):
    if len(arguments) not in (2, 3) or arguments[0] in ("-h", "--help"):
        raise SystemExit(__doc__)
    for stream in (sys.stdout, sys.stderr):
        # A name with a letter the console has no place for is no reason to stop after the work is done.
        stream.reconfigure(errors="replace")
    source, ifc_path = pathlib.Path(arguments[0]), pathlib.Path(arguments[1])
    output = pathlib.Path(arguments[2]) if len(arguments) == 3 else None
    try:
        if source.is_dir():
            if output is not None and not output.is_dir():
                raise MallError("the tables of a folder of malls go into a folder; %s is none" % output)
            malls = sorted(path for path in source.glob("*.xlsx") if PREFIX in path.name and not path.name.startswith("~$"))
            if not malls:
                raise MallError("%s holds no mall: a mall's name holds %r and ends .xlsx" % (source, PREFIX))
            jobs = [(path, output) for path in malls]
            model = ifcopenshell.open(str(ifc_path))
        else:
            jobs = [(source, output)]
            model = None
        for mall_path, target in jobs:
            notes = []
            written, elements, count = make_table(mall_path, ifc_path, target, model, notes)
            print("%d elements -> %d rows -> %s" % (elements, count, written))
            for note in notes:
                print("   note: %s" % note, file=sys.stderr)
    except MallError as error:
        raise SystemExit("table_from_mall: %s" % error) from None


if __name__ == "__main__":
    main(sys.argv[1:])
