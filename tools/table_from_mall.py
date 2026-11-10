"""Makes a table from an IFC file as a mall says it is to be.

    python tools/table_from_mall.py <mall.xlsx> <model.ifc> [<table.xlsx> | <table.csv>]

    pip install ifcopenshell ifccsv openpyxl

A mall is what Modellvisaren's Ritning tab writes with Exportera > Mall: the table as it was set up
there - which elements, which columns, what it is grouped on, how it is ordered - without its values.
This script puts the values in, from any IFC file, so the table can be made in a pipeline. The mall's
sheet says everything in IfcCSV's terms (https://docs.ifcopenshell.org/ifccsv.html), and IfcCSV is what
reads the IFC here: its query picks the elements and its attribute paths fetch the values.

The table Modellvisaren writes with its values (Exportera > Excel) carries the same sheet, so it works
as a mall too.

Without a third argument the table is written beside the IFC file, as Excel: a copy of the mall with
its table filled in, and the sheet that says what the table is kept with it. Name a .csv for the table
alone, as IfcCSV writes a CSV.

Grouping and order are done HERE, not by IfcCSV, though they mean what IfcCSV's own mean. IfcCSV groups
on a number as it is printed, so 1010.0 and 1009.9999999999957 - one door width in a Revit export - are
two groups; it sorts a column that mixes numbers and missing values by comparing a number with a text,
and stops; and its CONCAT comes out in another order every run. So the values are taken from IfcCSV
ungrouped, every number rounded to twelve digits as Modellvisaren shows it, and then grouped and
ordered by the rules below, which are the ones Modellvisaren's own table follows
(viewer/src/sheet/ifccsv.js `tableOf`, viewer/src/sheet/rows.js `compareValues`). tools/check_ifccsv.py
holds the two to one another on real models.
"""

import copy
import csv
import datetime
import functools
import math
import pathlib
import re
import sys

import openpyxl
from openpyxl.utils import get_column_letter

import ifcopenshell
import ifcopenshell.util.selector

import ifccsv

#: The mall's format this script reads (the `mall` setting).
MALL_FORMAT = 1
GROUPINGS = ("NONE", "GROUP", "SUM", "AVERAGE", "MIN", "MAX", "CONCAT", "VARIES")
SUMMARIES = ("NONE", "SUM", "AVERAGE", "MIN", "MAX")
SORTS = ("NONE", "ASC", "DESC")
SETTINGS = ("mall", "query", "include_global_id", "null", "empty", "bool_true", "bool_false", "concat")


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


def as_flag(value):
    return as_text(value).strip().upper() in ("TRUE", "YES", "JA", "1")


def read_mall(path):
    """The mall at `path`: `(workbook, design sheet, table sheet, settings, columns)`.

    The design sheet is the one with a row that begins `attribute`, `header`: the words over the
    columns. The rows under it, down to the first without an attribute, are the table's columns.
    The settings are above it, a word in column A and its value in column B.
    """
    book = openpyxl.load_workbook(path)
    design = None
    words_row = 0
    for sheet in book.worksheets:
        for row in range(1, sheet.max_row + 1):
            if as_text(sheet.cell(row, 1).value) == "attribute" and as_text(sheet.cell(row, 2).value) == "header":
                design, words_row = sheet, row
                break
        if design is not None:
            break
    if design is None:
        raise MallError("%s has no sheet that says what the table is (a row that begins: attribute, header)" % path)

    settings = {}
    for row in range(1, words_row):
        word = as_text(design.cell(row, 1).value)
        if word in SETTINGS:
            settings[word] = design.cell(row, 2).value
    if as_text(settings.get("mall")) != str(MALL_FORMAT):
        raise MallError("the mall is of format %r, this script reads format %d" % (settings.get("mall"), MALL_FORMAT))
    if not as_text(settings.get("query")).strip():
        raise MallError("the mall names no query: which elements are the rows?")

    place = {}
    for column in range(1, design.max_column + 1):
        word = as_text(design.cell(words_row, column).value)
        if word:
            place[word] = column
    columns = []
    for row in range(words_row + 1, design.max_row + 1):
        attribute = as_text(design.cell(row, place["attribute"]).value)
        if not attribute:
            break

        def said(word, default=""):
            return as_text(design.cell(row, place[word]).value).strip() if word in place else default

        spec = {
            "attribute": attribute,
            "header": as_text(design.cell(row, place["header"]).value) or attribute,
            "group": said("group", "NONE").upper() or "NONE",
            "varies_value": as_text(design.cell(row, place["varies_value"]).value) if "varies_value" in place else "",
            "summary": said("summary", "NONE").upper() or "NONE",
            "sort": said("sort", "NONE").upper() or "NONE",
            "sort_rank": said("sort_rank"),
            "formatting": said("formatting", "{{value}}") or "{{value}}",
        }
        for word, allowed in (("group", GROUPINGS), ("summary", SUMMARIES), ("sort", SORTS)):
            if spec[word] not in allowed:
                raise MallError("row %d of %s: %s is %r, and can be %s" % (row, design.title, word, spec[word], ", ".join(allowed)))
        try:
            spec["sort_rank"] = float(spec["sort_rank"]) if spec["sort_rank"] else math.inf
        except ValueError:
            raise MallError("row %d of %s: sort_rank is %r, and is a number" % (row, design.title, spec["sort_rank"])) from None
        if spec["group"] == "VARIES" and not spec["varies_value"]:
            spec["varies_value"] = "Varies"
        columns.append(spec)
    if not columns:
        raise MallError("the mall lists no columns")

    others = [sheet for sheet in book.worksheets if sheet is not design]
    table = others[0] if others else book.create_sheet("Table", 0)
    return book, design, table, settings, columns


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


def fetch(model, settings, columns):
    """A row an element, `[GlobalId, value, ...]`, each value as IfcCSV gives it and then tidied."""
    elements = ifcopenshell.util.selector.filter_elements(model, as_text(settings["query"]))
    engine = ifccsv.IfcCsv()
    engine.export(
        model,
        elements,
        # A list of its own: IfcCSV puts the GlobalId into the one it is handed.
        [spec["attribute"] for spec in columns],
        output=None,
        format=None,
        include_global_id=True,
        null=as_text(settings.get("null")),
        empty=as_text(settings.get("empty")),
        bool_true=as_text(settings.get("bool_true")) or "TRUE",
        bool_false=as_text(settings.get("bool_false")) or "FALSE",
        concat=", " if settings.get("concat") is None else as_text(settings["concat"]),
        # Named, and by a column that is always text: left to itself IfcCSV orders by the first column,
        # and stops when that one mixes numbers with the text of a missing value.
        sort=[{"name": "GlobalId", "order": "ASC"}],
    )
    return [[clean(value) for value in row] for row in engine.results]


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


# ------------------------------------------------------------------ grouping, order, the last row


def add(numbers):
    """The numbers added one after the other, as JavaScript adds them. Not `sum`: since Python 3.12 that
    carries the rounding along (Neumaier), which is better and is not what Modellvisaren's table does,
    so a sum would differ from its in the twelfth digit now and then (seen: four of eighteen tables)."""
    total = 0
    for number in numbers:
        total += number
    return total


def gather(values, spec):
    """One value of a group of rows, as the column's grouping says."""
    # From the least up: a sum then comes out the same whatever order the elements are in, to the last digit.
    # Modellvisaren meets them in the model's order and adds them the same way, and its file is to be this one.
    numbers = sorted(value for value in values if is_number(value))
    kind = spec["group"]
    if kind == "SUM":
        return tidy(add(numbers)) if numbers else 0
    if kind == "AVERAGE":
        return tidy(add(numbers) / len(numbers)) if numbers else ""
    if kind == "MIN":
        return min(numbers) if numbers else ""
    if kind == "MAX":
        return max(numbers) if numbers else ""
    if kind == "CONCAT":
        seen = {}
        for value in values:
            if value != "":
                seen.setdefault((is_number(value), value), value)
        return ", ".join(as_cell_text(value) for value in sorted(seen.values(), key=functools.cmp_to_key(compare_values)))
    if kind == "VARIES":
        first = values[0]
        same = all(is_number(value) == is_number(first) and value == first for value in values)
        return first if same else spec["varies_value"]
    # GROUP: the value the rows share. NONE in a grouped table: the first row's, whichever that is.
    return values[0]


def build(lines, columns, include_global_id):
    """The table's rows from a row an element: grouped where a column says so, then ordered.

    Gives `(headers, rows, last)`: `last` is the row of summaries, or None.
    """
    lead = 1 if include_global_id else 0
    if not include_global_id:
        lines = [line[1:] for line in lines]

    if any(spec["group"] != "NONE" for spec in columns):
        groups = {}
        keyed = [c for c, spec in enumerate(columns) if spec["group"] == "GROUP"]
        for line in lines:
            key = tuple((is_number(line[lead + c]), line[lead + c]) for c in keyed)
            groups.setdefault(key, []).append(line)
        lines = [
            ([members[0][0]] if lead else []) + [gather([line[lead + c] for line in members], spec) for c, spec in enumerate(columns)]
            for members in groups.values()
        ]

    last = None
    if any(spec["summary"] != "NONE" for spec in columns):
        last = [""] * (lead + len(columns))
        for c, spec in enumerate(columns):
            numbers = sorted(line[lead + c] for line in lines if is_number(line[lead + c]))
            if spec["summary"] == "NONE" or not numbers:
                continue
            total = {"SUM": add, "AVERAGE": lambda n: add(n) / len(n), "MIN": min, "MAX": max}[spec["summary"]](numbers)
            last[lead + c] = spec["summary"].title() + ": " + js_number(tidy(total))

    keys = sorted(
        ((spec["sort_rank"], c, spec["sort"] == "DESC") for c, spec in enumerate(columns) if spec["sort"] != "NONE"),
        key=lambda key: key[:2],
    )

    def order(x, y):
        for _, c, falling in keys:
            a, b = x[lead + c], y[lead + c]
            if a == "" or b == "":
                found = (a == "") - (b == "")
            else:
                found = -compare_values(a, b) if falling else compare_values(a, b)
            if found:
                return found
        for a, b in zip(x, y):
            found = compare_values(a, b)
            if found:
                return found
        return 0

    lines.sort(key=functools.cmp_to_key(order))

    for c, spec in enumerate(columns):
        formatting = spec["formatting"]
        if formatting == "{{value}}" or "{{value}}" not in formatting:
            continue

        def formatted(value):
            # As IfcCSV formats a value: quoted into the expression, and what comes out is a text.
            quoted = '"' + as_cell_text(value).replace('"', '\\"') + '"'
            return ifcopenshell.util.selector.format(formatting.replace("{{value}}", quoted))

        for line in lines:
            if line[lead + c] != "":
                line[lead + c] = formatted(line[lead + c])
        if last is not None and last[lead + c] != "":
            label, _, value = last[lead + c].partition(": ")
            last[lead + c] = label + ": " + str(formatted(value))

    headers = (["GlobalId"] if lead else []) + [spec["header"] for spec in columns]
    return headers, lines, last


# ------------------------------------------------------------------ writing the table


def write_csv(path, headers, rows, last):
    """The table alone, as IfcCSV writes a CSV: comma, UTF-8, quotes only where a cell needs them."""
    with open(path, "w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file)
        writer.writerow(headers)
        for row in rows + ([last] if last else []):
            writer.writerow([as_cell_text(value) for value in row])


def write_xlsx(path, book, design, table, headers, rows, last, made):
    """The mall with its table filled in: the table first, and the sheet that says what it is kept."""
    look = copy.copy(table.cell(1, 1)._style) if table.max_row >= 1 and table.cell(1, 1).value is not None else None
    if table.max_row:
        table.delete_rows(1, table.max_row)
    for c, header in enumerate(headers, start=1):
        cell = table.cell(1, c, header)
        if look is not None:
            cell._style = copy.copy(look)
    body = rows + ([last] if last else [])
    for r, row in enumerate(body, start=2):
        for c, value in enumerate(row, start=1):
            if value == "":
                continue
            table.cell(r, c, int(value) if isinstance(value, float) and value.is_integer() and abs(value) < 1e15 else value)
    for c, header in enumerate(headers, start=1):
        longest = max([len(header)] + [len(as_cell_text(row[c - 1])) for row in body[:300]])
        table.column_dimensions[get_column_letter(c)].width = max(8, min(60, longest + 2))
    table.freeze_panes = "A2"
    table.auto_filter.ref = "A1:%s%d" % (get_column_letter(max(1, len(headers))), len(body) + 1)
    for row in range(1, design.max_row + 1):
        if as_text(design.cell(row, 1).value) == "made":
            design.cell(row, 2, made)
            break
    book.move_sheet(table, offset=-book.index(table))
    book.active = 0
    for sheet in book.worksheets:
        sheet.sheet_view.tabSelected = sheet is table
    book.save(path)


def make_table(mall_path, ifc_path, output=None):
    """The table of `mall_path` from `ifc_path`, written to `output`. Gives `(output, elements, rows)`."""
    mall_path, ifc_path = pathlib.Path(mall_path), pathlib.Path(ifc_path)
    book, design, table, settings, columns = read_mall(mall_path)
    output = pathlib.Path(output) if output else ifc_path.with_name("%s - %s.xlsx" % (ifc_path.stem, table.title))
    kind = output.suffix.lower()
    if kind not in (".xlsx", ".csv"):
        raise MallError("the table is written as .xlsx or .csv, not as %s" % (output.suffix or "a file without an ending"))
    model = ifcopenshell.open(str(ifc_path))
    lines = fetch(model, settings, columns)
    headers, rows, last = build(lines, columns, as_flag(settings.get("include_global_id", True)))
    if kind == ".csv":
        write_csv(output, headers, rows, last)
    else:
        made = "%s · table_from_mall.py, IfcCSV %s · %d %s · %s" % (
            datetime.date.today().isoformat(), getattr(ifccsv, "__version__", "?"), len(lines),
            "element" if len(lines) == 1 else "elements", ifc_path.name)
        write_xlsx(output, book, design, table, headers, rows, last, made)
    return output, len(lines), len(rows)


if __name__ == "__main__":
    if len(sys.argv) not in (3, 4) or sys.argv[1] in ("-h", "--help"):
        raise SystemExit(__doc__)
    try:
        written, elements, count = make_table(*sys.argv[1:])
    except MallError as error:
        raise SystemExit("table_from_mall: %s" % error) from None
    print("%d elements -> %d rows -> %s" % (elements, count, written))
