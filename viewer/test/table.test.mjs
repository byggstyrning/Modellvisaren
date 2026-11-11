import { test } from "node:test";
import assert from "node:assert/strict";
import { lineLayout } from "../src/sheet/table.js";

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
