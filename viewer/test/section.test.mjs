import { test } from "node:test";
import assert from "node:assert/strict";
import { AXES, boxPlanes, extentAround, fromFace, keeps, plane, range } from "../src/section.js";

const box = { min: [-20, -2, -5], max: [22, 6, 30] };

test("a section box's top can start below what it goes around, but not below its middle", () => {
  const room = { min: [0, 2, 0], max: [10, 6, 4] };
  assert.deepEqual(extentAround(room, 1), { min: [-1, 1, -1], max: [11, 7, 5] });
  assert.deepEqual(extentAround(room, 1, -1), { min: [-1, 1, -1], max: [11, 5, 5] });
  assert.equal(extentAround(room, 1, -9).max[1], 4);
  assert.deepEqual(extentAround(room, 2, -1, 1), { min: [-2, 1, -2], max: [12, 5, 6] });
});

test("a section box keeps its inside and the margin, and nothing further", () => {
  const planes = boxPlanes({ min: [0, 0, 0], max: [10, 3, 4] }, 1);
  const inside = (p) => planes.every(({ normal, constant }) => normal[0] * p[0] + normal[1] * p[1] + normal[2] * p[2] + constant >= 0);
  assert.equal(planes.length, 6);
  assert.ok(inside([5, 1, 2]));
  assert.ok(inside([-0.9, 3.9, 4.9]));
  assert.ok(!inside([-1.1, 1, 2]));
  assert.ok(!inside([5, 4.1, 2]));
  assert.ok(!inside([5, 1, 5.1]));
});

test("a plan cut keeps what is below it; flipped, what is above", () => {
  const cut = plane(AXES.plan, 3);
  assert.ok(keeps(cut, [0, 2.9, 0]));
  assert.ok(!keeps(cut, [0, 3.1, 0]));
  const flipped = plane(AXES.plan, 3, true);
  assert.ok(!keeps(flipped, [0, 2.9, 0]));
  assert.ok(keeps(flipped, [0, 3.1, 0]));
});

test("a cut along scene X keeps the side below the offset", () => {
  const cut = plane([1, 0, 0], 10);
  assert.ok(keeps(cut, [9, 0, 0]));
  assert.ok(!keeps(cut, [11, 0, 0]));
});

test("a cut along scene -Z (IFC Y) keeps scene z >= -offset", () => {
  // Offset 4 along IFC Y: keeps IFC y <= 4, scene z >= -4.
  const cut = plane([0, 0, -1], 4);
  assert.ok(keeps(cut, [0, 0, -3]));
  assert.ok(!keeps(cut, [0, 0, -5]));
});

test("ranges cover the box along any direction, with a margin", () => {
  const plan = range(AXES.plan, box);
  assert.ok(plan.min < -2 && plan.min > -2.2);
  assert.ok(plan.max > 6 && plan.max < 6.2);
  const y = range([0, 0, -1], box);
  assert.ok(y.min < -30 && y.min > -31);
  assert.ok(y.max > 5 && y.max < 5.5);
  const diagonal = range([1, 1, 0], box);
  assert.ok(diagonal.max > (22 + 6) / Math.SQRT2);
});

test("at either end of a range the cut keeps everything or nothing", () => {
  const corners = [[-20, -2, -5], [22, 6, 30], [0, 2, 10], [22, -2, -5]];
  for (const direction of [AXES.plan, [1, 0, 0], [0, 0, -1], [1, 2, -3]]) {
    const { min, max } = range(direction, box);
    assert.ok(corners.every((p) => keeps(plane(direction, max), p)));
    assert.ok(corners.every((p) => !keeps(plane(direction, min), p)));
  }
});

test("a cut from a face goes through the face and removes the viewer's side", () => {
  // A wall face at x = 5 facing +x, seen from +x looking toward -x.
  const { direction, offset } = fromFace([1, 0, 0], [5, 1, 2], [-1, 0, 0]);
  const cut = plane(direction, offset);
  assert.ok(keeps(cut, [4.9, 0, 0]));   // behind the face: kept
  assert.ok(!keeps(cut, [5.1, 0, 0]));  // the viewer's side: cut away
});

test("a face wound the wrong way still cuts the viewer's side", () => {
  // Same wall, but the file's normal points away from the viewer.
  const { direction, offset } = fromFace([-1, 0, 0], [5, 1, 2], [-1, 0, 0]);
  const cut = plane(direction, offset);
  assert.ok(keeps(cut, [4.9, 0, 0]));
  assert.ok(!keeps(cut, [5.1, 0, 0]));
});

test("a face cut lands inside its own range, so the slider can start there", () => {
  const { direction, offset } = fromFace([0, 0, 1], [0, 0, 12], [0, 0, -1]);
  const { min, max } = range(direction, box);
  assert.ok(offset > min && offset < max);
});

test("dragging finds the offset where the mouse ray passes the axis", async () => {
  const { offsetAlongAxis } = await import("../src/section.js");
  // Axis: the X axis through (0, 0, 0). A ray straight down at x = 7.
  assert.ok(Math.abs(offsetAlongAxis([0, 0, 0], [1, 0, 0], [7, 10, 3], [0, -1, 0]) - 7) < 1e-9);
  // The same with the axis through (2, 5, 1): the offset is still x = 7.
  assert.ok(Math.abs(offsetAlongAxis([2, 5, 1], [1, 0, 0], [7, 10, 3], [0, -1, 0]) - 7) < 1e-9);
  // A slanted ray toward x = 4 on the axis line.
  const o = [10, 6, 0];
  const target = [4, 0, 0];
  const dir = [target[0] - o[0], target[1] - o[1], target[2] - o[2]];
  assert.ok(Math.abs(offsetAlongAxis([0, 0, 0], [1, 0, 0], o, dir) - 4) < 1e-9);
  // Looking straight along the axis: no answer, the caller falls back.
  assert.equal(offsetAlongAxis([0, 0, 0], [0, 1, 0], [0, 10, 0], [0, -1, 0]), null);
});
