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
