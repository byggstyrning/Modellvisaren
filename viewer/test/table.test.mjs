import { test } from "node:test";
import assert from "node:assert/strict";
import { GROUP_COLOURS, groupColours, inOrder, lineLayout } from "../src/sheet/table.js";

const column = (key) => ({ key, group: "BaseQuantities", name: key });
const COLUMNS = ["Name", "Typ", "GrossSideArea", "Height", "Length"].map(column);
const SUMMED = new Set(["GrossSideArea", "Length"]);

test("a group's label reaches up to the first summed column, so the sums stay in their columns", () => {
  assert.deepEqual(lineLayout(COLUMNS, SUMMED), { widths: [250, 150, 150, 150, 150], labelSpan: 2, sumInLabel: false });
  // Nothing summed: the label has the whole line.
  assert.deepEqual(lineLayout(COLUMNS, new Set()), { widths: [250, 150, 150, 150, 150], labelSpan: 5, sumInLabel: false });
});

test("when the first column is the summed one, its sum shares the label's cell, which is a column wider", () => {
  // A table of quantities alone: what is set up for a mall, grouped on columns that are not shown.
  assert.deepEqual(lineLayout(COLUMNS.slice(2), SUMMED), { widths: [400, 150, 150], labelSpan: 1, sumInLabel: true });
  // A first column of numbers the table does not sum has nothing to show on a group's row: the label has its cell.
  assert.deepEqual(lineLayout(COLUMNS.slice(3), SUMMED), { widths: [250, 150], labelSpan: 1, sumInLabel: false });
  assert.deepEqual(lineLayout([], new Set()), { widths: [], labelSpan: 1, sumInLabel: false });
});

test("the columns are widened to the table's right edge, each by its share; wider than the table, they keep their widths", () => {
  // Three columns, 250 + 150 + 150, and the eye and checkbox's 68: 618 px. In 1 000 px, 382 more, as 250 : 150 : 150.
  const wide = lineLayout(COLUMNS.slice(0, 3), new Set(), 1000);
  assert.deepEqual(wide.widths, [423, 254, 255]);
  assert.equal(wide.widths.reduce((sum, w) => sum + w, 0) + 68, 1000);
  // A fraction of a pixel of room is no pixel.
  assert.equal(lineLayout(COLUMNS.slice(0, 3), new Set(), 1000.7).widths.reduce((sum, w) => sum + w, 0) + 68, 1000);
  // Too narrow, or no room said (a closed view): as before, and it scrolls sideways.
  assert.deepEqual(lineLayout(COLUMNS, SUMMED, 500).widths, [250, 150, 150, 150, 150]);
  assert.deepEqual(lineLayout(COLUMNS, SUMMED, 0).widths, [250, 150, 150, 150, 150]);
  // Nothing to widen.
  assert.deepEqual(lineLayout([], new Set(), 1000).widths, []);
});

test("the columns stand in the order the person put them in; the others after, as they came", () => {
  const cols = ["a", "b", "c", "d"].map((key) => ({ key }));
  assert.deepEqual(inOrder(cols, []).map((c) => c.key), ["a", "b", "c", "d"]);
  assert.deepEqual(inOrder(cols, ["c", "a"]).map((c) => c.key), ["c", "a", "b", "d"]);
  assert.deepEqual(inOrder(cols, ["x", "d"]).map((c) => c.key), ["d", "a", "b", "c"], "a key no column has is passed over");
});

test("Färga gives every innermost group a colour of its own, in the table's order", () => {
  const leaf = (key, guids) => ({ key, guids, groups: [] });
  const groups = [
    { key: "A", guids: ["1", "2", "3"], groups: [leaf("A/x", ["1"]), leaf("A/y", ["2", "3"])] },
    leaf("B", ["4"]),
  ];
  assert.deepEqual(groupColours(groups), [
    { key: "A/x", guids: ["1"], colour: GROUP_COLOURS[0] },
    { key: "A/y", guids: ["2", "3"], colour: GROUP_COLOURS[1] },
    { key: "B", guids: ["4"], colour: GROUP_COLOURS[2] },
  ]);
  const many = Array.from({ length: GROUP_COLOURS.length + 1 }, (_, i) => leaf(String(i), [String(i)]));
  assert.equal(groupColours(many).at(-1).colour, GROUP_COLOURS[0], "more groups than colours start over");
});

test("a classification gives a column's values other values to stand as, the rest of the row as it was", async () => {
  const { classifyRows } = await import("../src/sheet/table.js");
  const rows = [
    { guid: "a", values: { storey: "Plan 020 +4,84", area: 2 } },
    { guid: "b", values: { storey: "Plan 030 +8,10", area: 3 } },
    { guid: "c", values: { area: 4 } },
  ];
  const out = classifyRows(rows, { storey: { "Plan 020 +4,84": "020", "": "(utan plan)" } });
  assert.deepEqual(out.map((r) => r.values.storey), ["020", "Plan 030 +8,10", "(utan plan)"]);
  // A row it does not change is the same row; one it changes keeps its GlobalId and other values.
  assert.equal(out[1], rows[1]);
  assert.deepEqual(out[0], { guid: "a", values: { storey: "020", area: 2 } });
  assert.equal(rows[0].values.storey, "Plan 020 +4,84");
  // None: the rows as they came.
  assert.equal(classifyRows(rows, {}), rows);
  assert.equal(classifyRows(rows, { storey: {} }), rows);
});

test("a column dragged to a width keeps it; the others share the room that is left", () => {
  const own = { Typ: 320 };
  // 1200 of room: 68 for the pins, 320 for Typ, and the rest shared by the other four in proportion (250:150:150:150).
  const { widths } = lineLayout(COLUMNS, SUMMED, 1200, own);
  assert.equal(widths[1], 320);
  assert.equal(widths.reduce((sum, w) => sum + w, 0), 1200 - 68);
  assert.ok(widths[0] > 250 && widths[2] > 150);
  // Too little room: the widths as they are, and the table scrolls sideways.
  assert.deepEqual(lineLayout(COLUMNS, SUMMED, 600, own).widths, [250, 320, 150, 150, 150]);
  // Every column given its own width: nothing is spread, the table is as wide as they are.
  const all = Object.fromEntries(COLUMNS.map((c) => [c.key, 100]));
  assert.deepEqual(lineLayout(COLUMNS, SUMMED, 2000, all).widths, [100, 100, 100, 100, 100]);
  // A width that is no number is none.
  assert.deepEqual(lineLayout(COLUMNS, SUMMED, 0, { Name: "wide" }).widths, [250, 150, 150, 150, 150]);
});
