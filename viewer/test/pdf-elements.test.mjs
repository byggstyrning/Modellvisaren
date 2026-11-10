import { test } from "node:test";
import assert from "node:assert/strict";
import { elementOf, inRing, multiply, orientRings, pathOf, readElements, signedArea, subpaths, viewOf } from "../src/sheet/pdf-elements.js";

// pdf.js's operator table, as far as the reader looks: the numbers only have to differ.
const OPS = {
  save: 1, restore: 2, transform: 3, paintFormXObjectBegin: 4, paintFormXObjectEnd: 5,
  beginMarkedContent: 6, beginMarkedContentProps: 7, endMarkedContent: 8, constructPath: 9,
  fill: 20, eoFill: 21, fillStroke: 22, eoFillStroke: 23, closeFillStroke: 24, closeEOFillStroke: 25,
  stroke: 26, closeStroke: 27, endPath: 28,
};

/** A constructPath's arguments: the paint operator and the draw codes. */
const path = (paint, ...codes) => [paint, [new Float32Array(codes)], null];
const rect = (x, y, w, h) => [0, x, y, 1, x + w, y, 1, x + w, y + h, 1, x, y + h, 4];

/** An operator list from `[op, args]` pairs. */
const list = (...ops) => ({ fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1] ?? null) });

test("a mark names an element or a view, as a Name object or as a string", () => {
  assert.equal(elementOf({ name: "Element348201" }), "348201");
  assert.equal(elementOf("Element7"), "7");
  assert.equal(elementOf({ name: "ViewRegion4581316-0" }), null);
  assert.equal(elementOf("Elementary"), null);
  assert.equal(viewOf("ViewRegion4581316-0"), "4581316");
  assert.equal(viewOf({ name: "Element1" }), null);
});

test("a path's draw codes become subpaths in page space, curves flattened", () => {
  const moved = [2, 0, 0, 2, 10, 20];
  const [box] = subpaths(new Float32Array(rect(1, 1, 2, 3)), moved);
  assert.deepEqual(box.points, [[12, 22], [16, 22], [16, 28], [12, 28]]);
  assert.equal(box.closed, true);
  const [curve] = subpaths(new Float32Array([0, 0, 0, 2, 0, 1, 1, 1, 1, 0]), [1, 0, 0, 1, 0, 0]);
  assert.equal(curve.points.length, 13);
  assert.deepEqual(curve.points.at(-1), [1, 0]);
  assert.equal(curve.closed, false);
});

test("matrices multiply with the second applied first", () => {
  assert.deepEqual(multiply([2, 0, 0, 2, 0, 0], [1, 0, 0, 1, 5, 7]), [2, 0, 0, 2, 10, 14]);
});

test("a hole runs clockwise and its outer ring counter-clockwise, whatever they came as", () => {
  const outer = [[0, 0], [0, 10], [10, 10], [10, 0]];
  const hole = [[2, 2], [8, 2], [8, 8], [2, 8]];
  const [a, b] = orientRings([outer, hole]);
  assert.ok(signedArea(a) > 0);
  assert.ok(signedArea(b) < 0);
  assert.ok(inRing([1, 1], a) && !inRing([11, 1], a));
});

test("what is drawn inside an element's mark is that element's, in page space", () => {
  const read = readElements(list(
    [OPS.save],
    [OPS.transform, [1, 0, 0, 1, 100, 0]],
    [OPS.beginMarkedContent, [{ name: "Element11" }]],
    [OPS.constructPath, path(OPS.fill, ...rect(0, 0, 10, 5))],
    [OPS.endMarkedContent],
    [OPS.restore],
    // Outside the save: the shift is gone.
    [OPS.beginMarkedContent, [{ name: "Element12" }]],
    [OPS.constructPath, path(OPS.stroke, 0, 0, 0, 1, 4, 0)],
    [OPS.endMarkedContent],
    // Text only: marked, drawn nothing.
    [OPS.beginMarkedContent, [{ name: "Element13" }]],
    [OPS.endMarkedContent],
    // No mark: nobody's.
    [OPS.constructPath, path(OPS.fill, ...rect(50, 50, 1, 1))],
  ), OPS);
  assert.equal(read.marked, 3);
  assert.deepEqual([...read.elements.keys()], ["11", "12"]);
  assert.deepEqual(read.elements.get("11").box, [100, 0, 110, 5]);
  assert.equal(read.elements.get("11").fills.length, 1);
  assert.deepEqual(read.elements.get("12").lines, [[[0, 0], [4, 0]]]);
  assert.deepEqual(read.elements.get("12").box, [0, 0, 4, 0]);
});

test("a form's matrix moves what it draws, and a mark around another passes its element down", () => {
  const read = readElements(list(
    [OPS.beginMarkedContent, [{ name: "Element5" }]],
    [OPS.beginMarkedContentProps, ["Span", null]],
    [OPS.paintFormXObjectBegin, [[1, 0, 0, 1, 0, 30], null]],
    [OPS.constructPath, path(OPS.closeStroke, 0, 0, 0, 1, 2, 0, 1, 2, 2)],
    [OPS.paintFormXObjectEnd],
    [OPS.endMarkedContent],
    [OPS.endMarkedContent],
  ), OPS);
  const element = read.elements.get("5");
  assert.deepEqual(element.box, [0, 30, 2, 32]);
  // closeStroke closes the line back to its start.
  assert.deepEqual(element.lines[0].at(-1), [0, 30]);
});

test("a view region's first clip smaller than the page is its crop, and its elements know the view", () => {
  const page = [0, 0, 600, 400];
  const read = readElements(list(
    [OPS.beginMarkedContentProps, ["ViewRegion500-0", null]],
    [OPS.constructPath, path(OPS.endPath, ...rect(0, 0, 600, 400))],
    [OPS.constructPath, path(OPS.endPath, ...rect(50, 50, 500, 300))],
    [OPS.constructPath, path(OPS.endPath, ...rect(60, 60, 10, 10))],
    [OPS.beginMarkedContent, [{ name: "Element1" }]],
    [OPS.constructPath, path(OPS.eoFill, ...rect(100, 100, 20, 20))],
    [OPS.endMarkedContent],
    [OPS.endMarkedContent],
  ), OPS, page);
  assert.deepEqual(read.views.get("500").clip, [50, 50, 550, 350]);
  assert.deepEqual(read.elements.get("1").views, ["500"]);
});

test("an element's outline is its fills, or its lines when it fills nothing", () => {
  const read = readElements(list(
    [OPS.beginMarkedContent, [{ name: "Element1" }]],
    [OPS.constructPath, path(OPS.fill, ...rect(0, 0, 2, 2))],
    [OPS.constructPath, path(OPS.stroke, 0, 5, 5, 1, 6, 6)],
    [OPS.endMarkedContent],
    [OPS.beginMarkedContent, [{ name: "Element2" }]],
    [OPS.constructPath, path(OPS.stroke, 0, 0, 0, 1, 1.006, 0)],
    [OPS.endMarkedContent],
  ), OPS);
  assert.deepEqual(pathOf(read.elements.get("1")), { d: "M0 0L2 0L2 2L0 2Z", filled: true });
  assert.deepEqual(pathOf(read.elements.get("2")), { d: "M0 0L1.01 0", filled: false });
});
