import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ATTRIBUTES, BUILDING_COLUMN, CLASS_COLUMN, FILE_COLUMN, STOREY_COLUMN, TYPE_COLUMN, allGroupKeys, buildTable, columnKey, compareValues,
  displayList, distinctOf, elementIdOf, filterRows, formatCell, groupPath, groupRows, numericColumns, rowsInOrder, sortRows, summedColumns, sumsOf,
  innermostGroups, mergedList, tableBuilder, wholeLayout,
} from "../src/sheet/rows.js";

/** A property the model holds as a number (props.js marks it so), as text. */
const number = (name, value) => (value === "" ? { name, value } : { name, value, number: true });

const covering = (guid, tag, type, area, height) => ({
  guid, model: 1, file: "a.ifc",
  type,
  attributes: [{ name: "Name", value: `Undertak ${guid}` }, { name: "Tag", value: tag }, { name: "GlobalId", value: guid }],
  typeAttributes: [],
  groups: [
    { name: "BaseQuantities", origin: "instance", properties: [number("GrossArea", area), number("Height", height)] },
    { name: "Pset_CoveringCommon", origin: "type", properties: [{ name: "FireRating", value: "A2" }] },
  ],
});
const items = [
  covering("g1", "101", "UT5a", "13.35", "2500"),
  covering("g2", "102", "UT5a", "47.47", "2300"),
  covering("g3", "103", "UT3a", "6.07", "2500"),
  covering("g4", "", "", "", "2400"),
];
const AREA = columnKey("BaseQuantities", "GrossArea");
const HEIGHT = columnKey("BaseQuantities", "Height");
const TYPE = columnKey(ATTRIBUTES, TYPE_COLUMN);

test("the ElementId is the Tag, else the type's Tag, else a property named ElementId - digits only", () => {
  assert.equal(elementIdOf(items[0]), "101");
  assert.equal(elementIdOf({ attributes: [{ name: "Tag", value: "WA" }], typeAttributes: [{ name: "Tag", value: "5521" }], groups: [] }), "5521");
  assert.equal(elementIdOf({ attributes: [], groups: [{ name: "Other", origin: "instance", properties: [{ name: "ElementId", value: "77" }] }] }), "77");
  assert.equal(elementIdOf({ attributes: [{ name: "Tag", value: "A-12" }], groups: [] }), null);
});

test("a value is a number where the model holds one, and text where it holds text - whatever the text looks like", () => {
  const { rows } = buildTable([{
    guid: "x", file: "a.ifc",
    attributes: [{ name: "Name", value: "101" }, { name: "OverallHeight", value: "2510", number: true }],
    groups: [{
      name: "BIP", origin: "instance",
      // A littera that is all digits is a name: read as a number it would lose its zero.
      properties: [{ name: "SpaceNumber", value: "0101" }, number("Count", "3"), { name: "Version", value: "1e5" }],
    }],
  }]);
  assert.equal(rows[0].values[columnKey(ATTRIBUTES, "Name")], "101");
  assert.equal(rows[0].values[columnKey(ATTRIBUTES, "OverallHeight")], 2510);
  assert.equal(rows[0].values[columnKey("BIP", "SpaceNumber")], "0101");
  assert.equal(rows[0].values[columnKey("BIP", "Count")], 3);
  assert.equal(rows[0].values[columnKey("BIP", "Version")], "1e5");
});

test("the table has a column per attribute and property", () => {
  const { columns, rows } = buildTable(items);
  assert.deepEqual(columns.slice(0, 3).map((c) => c.name), ["Name", "Typ", "Tag"]);
  // The GlobalId and Antal are columns that are shown only when chosen (`opt`), after the attributes; Antal is 1 a row.
  assert.deepEqual(columns.filter((c) => c.opt).map((c) => [c.group, c.name, c.kind]), [[ATTRIBUTES, "Antal", "count"], [ATTRIBUTES, "GlobalId", "id"]]);
  assert.deepEqual([rows[0].values[columnKey(ATTRIBUTES, "GlobalId")], rows[0].values[columnKey(ATTRIBUTES, "Antal")]], [rows[0].guid, 1]);
  assert.ok(!columns.some((c) => c.name === "OwnerHistory"));
  assert.equal(rows[0].values[AREA], 13.35);
  assert.equal(rows[0].values[columnKey(ATTRIBUTES, "Tag")], "101");
  assert.equal(rows[0].elementId, "101");
  assert.equal(rows[0].values[columnKey("Pset_CoveringCommon", "FireRating")], "A2");
  // An empty value is no value.
  assert.ok(!(AREA in rows[3].values));
  assert.equal(rows[3].elementId, null);
});

test("an element's own value counts over its type's in a set of the same name", () => {
  const { rows } = buildTable([{
    guid: "x", file: "a.ifc", attributes: [], groups: [
      { name: "Pset_WallCommon", origin: "instance", properties: [{ name: "FireRating", value: "EI60" }] },
      { name: "Pset_WallCommon", origin: "type", properties: [{ name: "FireRating", value: "EI30" }] },
    ],
  }]);
  assert.equal(rows[0].values[columnKey("Pset_WallCommon", "FireRating")], "EI60");
});

test("areas are summed, heights are numbers that are not", () => {
  const { columns, rows } = buildTable(items);
  const summed = summedColumns(columns, rows);
  // And the count, which is a sum of ones: a group's is how many it holds.
  assert.deepEqual([...summed], [columnKey(ATTRIBUTES, "Antal"), AREA]);
  assert.equal(sumsOf(rows, summed)[columnKey(ATTRIBUTES, "Antal")], rows.length);
  assert.ok(numericColumns(columns, rows).has(HEIGHT));
  assert.ok(Math.abs(sumsOf(rows, summed)[AREA] - 66.89) < 1e-9);
  assert.equal(formatCell(4435.814), "4 435,81");
  assert.equal(formatCell(undefined), "");
});

test("values have one order: numbers by size, then texts as people read them, then nothing", () => {
  // The order tools/table_from_mall.py gives the same values, in Python: said here once, kept there to the letter.
  const sorted = (values) => [...values].sort(compareValues);
  assert.deepEqual(sorted(["b", 10, "", "D10", 2, "D9", "d9a", "Ö", "Å", "Ä", "z", "a_b", "a b", "A"]),
    [2, 10, "A", "a b", "a_b", "b", "D9", "d9a", "D10", "z", "Å", "Ä", "Ö", ""]);
  // Digits are numbers however long, and a text that differs only in case or in zeros still has its place.
  assert.deepEqual(sorted(["a100000000000000000000002", "a100000000000000000000001", "a007", "a7", "B", "b"]),
    ["a007", "a7", "a100000000000000000000001", "a100000000000000000000002", "B", "b"]);
  assert.equal(compareValues("EI30", "EI30"), 0);
  assert.equal(compareValues(undefined, null), 0);
});

test("groups are ordered by the value they hold, not by how it is shown", () => {
  const item = (guid, height) => ({ guid, file: "a.ifc", attributes: [], groups: [{ name: "Q", origin: "instance", properties: [number("Height", height)] }] });
  const { rows } = buildTable([item("a", "2300"), item("b", "950"), item("c", "10000")]);
  // Shown as "2 300", "950" and "10 000": as texts, 950 would come last.
  assert.deepEqual(groupRows(rows, [columnKey("Q", "Height")], new Set()).map((g) => g.raw), [950, 2300, 10000]);
});

test("rows sort by a column, those without a value last either way", () => {
  const { rows } = buildTable(items);
  assert.deepEqual(sortRows(rows, { column: AREA, desc: false }).map((r) => r.guid), ["g3", "g1", "g2", "g4"]);
  assert.deepEqual(sortRows(rows, { column: AREA, desc: true }).map((r) => r.guid), ["g2", "g1", "g3", "g4"]);
});

test("a search keeps the rows that hold every word, in the shown columns", () => {
  const { columns, rows } = buildTable(items);
  assert.deepEqual(filterRows(rows, columns, "ut5a 2300").map((r) => r.guid), ["g2"]);
  assert.deepEqual(filterRows(rows, columns.filter((c) => c.key !== TYPE), "ut5a").map((r) => r.guid), []);
});

test("groups carry their count and sums, follow a sort on a summed column, and the one without a value is last", () => {
  const { columns, rows } = buildTable(items);
  const summed = summedColumns(columns, rows);
  const groups = groupRows(rows, [TYPE], summed);
  assert.deepEqual(groups.map((g) => [g.value, g.guids.length]), [["UT3a", 1], ["UT5a", 2], ["", 1]]);
  assert.ok(Math.abs(groups[1].sums[AREA] - 60.82) < 1e-9);
  const bySum = groupRows(rows, [TYPE], summed, { column: AREA, desc: true });
  assert.deepEqual(bySum.map((g) => g.value), ["UT5a", "UT3a", ""]);
});

test("the table draws a group's rows only while it is open, nested groups in turn", () => {
  const { columns, rows } = buildTable(items);
  const groups = groupRows(rows, [TYPE, HEIGHT], summedColumns(columns, rows));
  assert.equal(displayList(rows, groups, new Set()).length, 3);
  const path = groupPath(groups, "g2");
  assert.equal(path.length, 2);
  const open = displayList(rows, groups, new Set(path));
  assert.deepEqual(open.map((e) => (e.kind === "group" ? `g:${e.group.value}` : e.row.guid)),
    ["g:UT3a", "g:UT5a", "g:2 300", "g2", "g:2 500", "g:"]);
  assert.equal(allGroupKeys(groups).length, 3 + 4);
  assert.deepEqual(displayList(rows, [], new Set()).map((e) => e.row.guid), ["g1", "g2", "g3", "g4"]);
  // Written out, the rows come group by group, open or not.
  assert.deepEqual(rowsInOrder(rows, groups).map((r) => r.guid), ["g3", "g2", "g1", "g4"]);
  assert.deepEqual(rowsInOrder(rows, []).map((r) => r.guid), ["g1", "g2", "g3", "g4"]);
});

test("the same element from two files is one row, each file filling what the other lacks", () => {
  const whole = {
    guid: "g1", model: 1, file: "a.ifc", type: "Rum",
    attributes: [{ name: "Name", value: "Rum 101" }, { name: "Tag", value: "101" }],
    groups: [{ name: "BaseQuantities", origin: "instance", properties: [number("GrossArea", "13.35")] }],
  };
  const rooms = {
    guid: "g1", model: 2, file: "a_ROOMS.ifc", type: null,
    attributes: [{ name: "Name", value: "101" }],
    groups: [{ name: "BIP", origin: "instance", properties: [number("Number", "101")] }],
  };
  const other = { guid: "g2", model: 2, file: "a_ROOMS.ifc", attributes: [{ name: "Name", value: "102" }], groups: [] };
  const { columns, rows } = buildTable([whole, rooms, other]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].models, [1, 2]);
  // What both say, the first file says.
  assert.equal(rows[0].values[columnKey(ATTRIBUTES, "Name")], "Rum 101");
  assert.equal(rows[0].values[AREA], 13.35);
  assert.equal(rows[0].values[columnKey("BIP", "Number")], 101);
  assert.equal(rows[0].elementId, "101");
  // Several files: a column says which an element is from.
  assert.equal(rows[0].values[columnKey(ATTRIBUTES, FILE_COLUMN)], "a.ifc, a_ROOMS.ifc");
  assert.equal(rows[1].values[columnKey(ATTRIBUTES, FILE_COLUMN)], "a_ROOMS.ifc");
  assert.ok(columns.some((c) => c.name === "Modell"));
  // Elements without a GlobalId are never one another.
  assert.equal(buildTable([{ guid: "", file: "a.ifc", attributes: [], groups: [] }, { guid: "", file: "a.ifc", attributes: [], groups: [] }]).rows.length, 2);
});

/** An element as the viewer reads one with its class: where it stands is said with it. */
const element = (guid, category, name, storey, building, properties = []) => ({
  guid, category, model: 1, file: "a.ifc", type: "", storey, building,
  attributes: [{ name: "Name", value: name }],
  groups: properties.length > 0 ? [{ name: "BIP", origin: "instance", properties }] : [],
});

test("where an element stands is a column: its storey always, its building only where there are several", () => {
  const one = buildTable([element("w1", "IFCWALL", "Vägg 1", "Plan 1", "Hus 1"), element("w2", "IFCWALL", "Vägg 2", "Plan 2", "Hus 1"), element("w3", "IFCWALL", "Vägg 3", "", "")]);
  // One building: the same on every row, so no column; and no class, in a table of one.
  assert.deepEqual(one.columns.filter((c) => !c.opt).map((c) => c.name), ["Name", STOREY_COLUMN]);
  assert.deepEqual(one.rows.map((r) => r.values[columnKey(ATTRIBUTES, STOREY_COLUMN)]), ["Plan 1", "Plan 2", undefined]);
  const two = buildTable([element("w1", "IFCWALL", "Vägg 1", "Plan 1", "Hus 1"), element("w2", "IFCWALL", "Vägg 2", "Plan 1", "Hus 2"), element("w3", "IFCWALL", "Vägg 3", "", "")]);
  assert.deepEqual(two.columns.filter((c) => !c.opt).map((c) => c.name), ["Name", BUILDING_COLUMN, STOREY_COLUMN]);
  assert.deepEqual(two.rows.map((r) => r.values[columnKey(ATTRIBUTES, BUILDING_COLUMN)]), ["Hus 1", "Hus 2", undefined]);
});

test("the whole building is put together a class at a time, and every row says which class it is of", () => {
  const classes = new Map([["IFCWALL", "IfcWall"], ["IFCDOOR", "IfcDoor"]]);
  const walls = [element("w1", "IFCWALL", "Vägg 1", "Plan 1", "Hus 1", [{ name: "TypeID", value: "IV01" }]), element("w2", "IFCWALL", "Vägg 2", "Plan 2", "Hus 1")];
  const doors = [element("d1", "IFCDOOR", "Dörr 1", "Plan 1", "Hus 1", [{ name: "FireRating", value: "EI30" }])];
  const built = tableBuilder({ classes }).add(walls).add(doors).table();
  // The class first; then as any table.
  assert.deepEqual(built.columns.map((c) => `${c.group} ${c.name}`), ["Attribut Klass", "Attribut Name", "Attribut Våning", "Attribut Antal", "Attribut GlobalId", "BIP FireRating", "BIP TypeID"]);
  assert.deepEqual(built.rows.map((r) => [r.guid, r.values[columnKey(ATTRIBUTES, CLASS_COLUMN)]]), [["w1", "IfcWall"], ["w2", "IfcWall"], ["d1", "IfcDoor"]]);
  // In parts or all at once, it is the same table.
  assert.deepEqual(buildTable([...walls, ...doors], { classes }), built);
  // A class the list does not have is said as the model writes it.
  assert.equal(buildTable([element("x", "IFCPILE", "Påle", "", "")], { classes }).rows[0].values[columnKey(ATTRIBUTES, CLASS_COLUMN)], "IFCPILE");
});

test("the whole building starts out grouped on its classes, without the columns only some of them have", () => {
  const classes = new Map([["IFCWALL", "IfcWall"], ["IFCDOOR", "IfcDoor"]]);
  const all = (n, extra = []) => [{ name: "TypeID", value: `T${n}` }, ...extra];
  const { columns, rows } = buildTable([
    element("w1", "IFCWALL", "Vägg 1", "Plan 1", "Hus 1", all(1, [{ name: "LoadBearing", value: "TRUE" }])),
    element("w2", "IFCWALL", "Vägg 2", "", "", all(2)),
    element("w3", "IFCWALL", "Vägg 3", "", "", all(3)),
    element("d1", "IFCDOOR", "Dörr 1", "", "", all(4, [{ name: "FireRating", value: "EI30" }])),
    element("d2", "IFCDOOR", "Dörr 2", "", "", all(5, [{ name: "FireRating", value: "EI30" }])),
  ], { classes });
  const layout = wholeLayout(columns, rows);
  assert.deepEqual(layout.groupBy, [columnKey(ATTRIBUTES, CLASS_COLUMN)]);
  assert.equal(layout.sort, null);
  // TypeID is on every row and stays; a rating two of five have and a property one has are not shown. The storey
  // one row in five has is: where an element stands is shown whatever the count.
  assert.deepEqual(layout.hiddenColumns, [columnKey("BIP", "FireRating"), columnKey("BIP", "LoadBearing")]);
  // A table of one class has no class to group on.
  const single = buildTable([element("w1", "IFCWALL", "Vägg 1", "Plan 1", "Hus 1")]);
  assert.deepEqual(wholeLayout(single.columns, single.rows).groupBy, []);
});

test("grouped as a take-off, a row is one combination of the values grouped on, its elements folded out under it", () => {
  const { columns, rows } = buildTable(items);
  const summed = summedColumns(columns, rows);
  const groups = groupRows(rows, [TYPE, HEIGHT], summed);
  const merged = innermostGroups(groups);
  assert.deepEqual(merged.map((g) => g.guids.length), [1, 1, 1, 1]);
  assert.equal(mergedList(groups, new Set()).length, 4);
  assert.ok(mergedList(groups, new Set()).every((e) => e.kind === "group" && e.depth === 0));
  const open = mergedList(groups, new Set([merged[1].key]));
  assert.deepEqual(open.map((e) => (e.kind === "group" ? "m" : e.row.guid)), ["m", "m", "g2", "m", "m"]);
  // Sorted on a summed column, the merged rows are sorted by their sums across the whole table.
  const bySum = mergedList(groupRows(rows, [TYPE], summed), new Set(), { column: AREA, desc: true }, summed);
  assert.deepEqual(bySum.map((e) => e.group.value), ["UT5a", "UT3a", ""]);
});

test("a merged row's other columns list each value once, in order, without the empty", () => {
  const { rows } = buildTable(items);
  assert.deepEqual(distinctOf(rows, TYPE), ["UT3a", "UT5a"]);
  assert.deepEqual(distinctOf([], TYPE), []);
});
