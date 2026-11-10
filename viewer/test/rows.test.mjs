import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ATTRIBUTES, allGroupKeys, buildTable, columnKey, displayList, elementIdOf, filterRows, formatCell, groupPath, groupRows,
  numericColumns, sortRows, summedColumns, sumsOf,
} from "../src/sheet/rows.js";

const covering = (guid, tag, type, area, height) => ({
  guid, model: 1, file: "a.ifc",
  type,
  attributes: [{ name: "Name", value: `Undertak ${guid}` }, { name: "Tag", value: tag }, { name: "GlobalId", value: guid }],
  typeAttributes: [],
  groups: [
    { name: "BaseQuantities", origin: "instance", properties: [{ name: "GrossArea", value: area }, { name: "Height", value: height }] },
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
const TYPE = columnKey(ATTRIBUTES, "Typ");

test("the ElementId is the Tag, else the type's Tag, else a property named ElementId - digits only", () => {
  assert.equal(elementIdOf(items[0]), "101");
  assert.equal(elementIdOf({ attributes: [{ name: "Tag", value: "WA" }], typeAttributes: [{ name: "Tag", value: "5521" }], groups: [] }), "5521");
  assert.equal(elementIdOf({ attributes: [], groups: [{ name: "Other", origin: "instance", properties: [{ name: "ElementId", value: "77" }] }] }), "77");
  assert.equal(elementIdOf({ attributes: [{ name: "Tag", value: "A-12" }], groups: [] }), null);
});

test("the table has a column per attribute and property, numbers as numbers, attributes as text", () => {
  const { columns, rows } = buildTable(items);
  assert.deepEqual(columns.slice(0, 3).map((c) => c.name), ["Name", "Typ", "Tag"]);
  assert.ok(!columns.some((c) => c.name === "GlobalId"));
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
  assert.deepEqual([...summed], [AREA]);
  assert.ok(numericColumns(columns, rows).has(HEIGHT));
  assert.ok(Math.abs(sumsOf(rows, summed)[AREA] - 66.89) < 1e-9);
  assert.equal(formatCell(4435.814), "4 435,81");
  assert.equal(formatCell(undefined), "");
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
});

test("the same element from two files is one row, each file filling what the other lacks", () => {
  const whole = {
    guid: "g1", model: 1, file: "a.ifc", type: "Rum",
    attributes: [{ name: "Name", value: "Rum 101" }, { name: "Tag", value: "101" }],
    groups: [{ name: "BaseQuantities", origin: "instance", properties: [{ name: "GrossArea", value: "13.35" }] }],
  };
  const rooms = {
    guid: "g1", model: 2, file: "a_ROOMS.ifc", type: null,
    attributes: [{ name: "Name", value: "101" }],
    groups: [{ name: "BIP", origin: "instance", properties: [{ name: "Number", value: "101" }] }],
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
  assert.equal(rows[0].values[columnKey(ATTRIBUTES, "Modell")], "a.ifc, a_ROOMS.ifc");
  assert.equal(rows[1].values[columnKey(ATTRIBUTES, "Modell")], "a_ROOMS.ifc");
  assert.ok(columns.some((c) => c.name === "Modell"));
  // Elements without a GlobalId are never one another.
  assert.equal(buildTable([{ guid: "", file: "a.ifc", attributes: [], groups: [] }, { guid: "", file: "a.ifc", attributes: [], groups: [] }]).rows.length, 2);
});
