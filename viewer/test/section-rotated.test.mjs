import { test } from "node:test";
import assert from "node:assert/strict";
import { boxFrame, boxPlanes, extentAround, orientedExtent, planHeading, toLocal, toWorld } from "../src/section.js";

const DEG = Math.PI / 180;
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const inside = (planes, p) => planes.every(({ normal, constant }) => normal[0] * p[0] + normal[1] * p[1] + normal[2] * p[2] + constant >= -1e-9);

/** The eight corners of a box (min/max in plan x, z and height y), turned `rotation` about scene Y and moved to `at`. */
function block({ length, depth, height, rotation, at = [0, 0, 0] }) {
  const out = [];
  for (const x of [-length / 2, length / 2]) {
    for (const y of [0, height]) {
      for (const z of [-depth / 2, depth / 2]) {
        const [wx, wy, wz] = toWorld([x, y, z], rotation);
        out.push([wx + at[0], wy + at[1], wz + at[2]]);
      }
    }
  }
  return out;
}

test("toLocal undoes toWorld, and a positive rotation turns X counter-clockwise in the IFC's plan", () => {
  const p = [3, 1.5, -7];
  for (const r of [0, 17 * DEG, 45 * DEG, 90 * DEG, -1.2]) {
    const back = toLocal(toWorld(p, r), r);
    p.forEach((v, i) => assert.ok(close(back[i], v), `${r}: ${back}`));
  }
  // IFC Y (north) is scene -Z: the box's X at 90° points to IFC Y.
  const x = toWorld([1, 0, 0], 90 * DEG);
  assert.ok(close(x[0], 0) && close(x[2], -1), `${x}`);
});

test("rotation 0 gives exactly the world-axis planes it always did", () => {
  const box = { min: [0, 0, 0], max: [10, 3, 4] };
  assert.deepEqual(boxPlanes(box, 1, 0), boxPlanes(box, 1));
  assert.deepEqual(boxPlanes(box), [
    { normal: [1, 0, 0], constant: -0 }, { normal: [-1, 0, 0], constant: 10 },
    { normal: [0, 1, 0], constant: -0 }, { normal: [0, -1, 0], constant: 3 },
    { normal: [0, 0, 1], constant: -0 }, { normal: [0, 0, -1], constant: 4 },
  ]);
});

for (const degrees of [0, 17, 45, 90]) {
  test(`a box turned ${degrees}° keeps its inside, in its own frame, and nothing outside it`, () => {
    const r = degrees * DEG;
    const box = { min: [-5, 0, -0.5], max: [5, 3, 0.5] };
    const planes = boxPlanes(box, 0, r);
    // Normals stay unit and the up/down pair stays vertical.
    for (const { normal } of planes) {
      assert.ok(close(Math.hypot(...normal), 1));
    }
    assert.deepEqual(planes[2].normal, [0, 1, 0]);
    // Points given in the box's frame, put into the scene.
    const at = (p) => toWorld(p, r);
    assert.ok(inside(planes, at([4.9, 1, 0.45])));
    assert.ok(inside(planes, at([-4.9, 2.9, -0.45])));
    assert.ok(!inside(planes, at([5.1, 1, 0])));
    assert.ok(!inside(planes, at([0, 1, 0.6])));
    assert.ok(!inside(planes, at([0, 3.1, 0])));
    // A point inside the world-axis box of the turned one, but outside the turned box: cut away (except at 0° and 90°,
    // where the two boxes are the same).
    if (degrees % 90 !== 0) {
      assert.ok(!inside(planes, at([4.5, 1, 2])));
    }
    const frame = boxFrame(box, r);
    assert.deepEqual(frame.halfSize, [5, 1.5, 0.5]);
    assert.ok(close(frame.centre[1], 1.5));
  });
}

for (const degrees of [0, 17, 45, 90, -30]) {
  test(`auto finds a wall's heading at ${degrees}°, and its box is the wall`, () => {
    const r = degrees * DEG;
    const wall = block({ length: 12, depth: 0.3, height: 3, rotation: r, at: [40, 2, -25] });
    const box = orientedExtent(wall, "auto");
    // The same box whichever quarter turn: 90° is 0° with the axes swapped, -45..45 is where it lands.
    const quarter = Math.PI / 2;
    const expected = r - quarter * Math.round(r / quarter);
    assert.ok(close(box.rotation, expected, 1e-9) || close(Math.abs(box.rotation), Math.PI / 4, 1e-9), `rotation ${box.rotation / DEG}°`);
    const size = [0, 1, 2].map((i) => box.max[i] - box.min[i]).sort((a, b) => a - b);
    assert.ok(close(size[0], 0.3, 1e-9) && close(size[1], 3, 1e-9) && close(size[2], 12, 1e-9), `size ${size}`);
    assert.ok(close(box.min[1], 2) && close(box.max[1], 5));
    // Every corner of the wall is inside, on the box's planes.
    const planes = boxPlanes(box, 0, box.rotation);
    for (const p of wall) {
      assert.ok(inside(planes, p));
    }
  });
}

test("rotation 0 and 90° walls keep the world-axis box (rotation exactly 0)", () => {
  for (const r of [0, 90 * DEG]) {
    const box = orientedExtent(block({ length: 8, depth: 0.2, height: 3, rotation: r }), "auto");
    assert.equal(box.rotation, 0);
  }
});

test("a door in a slanted wall gets the wall's heading, and so does the wall with the door", () => {
  const r = 23 * DEG;
  // The wall 10 m long, 0.25 thick; the door 1 m wide, 0.1 thick, 2.1 high, 3 m along it, a 5 cm frame either side.
  const wall = block({ length: 10, depth: 0.25, height: 3, rotation: r, at: [10, 0, 10] });
  const along = toWorld([3, 0, 0], r);
  const door = [
    ...block({ length: 1, depth: 0.1, height: 2.1, rotation: r, at: [10 + along[0], 0, 10 + along[2]] }),
    ...block({ length: 1.1, depth: 0.25, height: 2.15, rotation: r, at: [10 + along[0], 0, 10 + along[2]] }),
  ];
  const doorBox = orientedExtent(door, "auto");
  assert.ok(close(doorBox.rotation, r, 1e-9), `door ${doorBox.rotation / DEG}°`);
  assert.ok(close(doorBox.max[0] - doorBox.min[0], 1.1, 1e-9));
  assert.ok(close(doorBox.max[2] - doorBox.min[2], 0.25, 1e-9));
  assert.ok(close(orientedExtent([...wall, ...door], "auto").rotation, r, 1e-9));
});

test("auto keeps a nearly square element on the world's axes: noise does not turn it", () => {
  // A 1 x 1 m column whose corners are a millimetre off.
  const column = [[0, 0, 0], [1.001, 0, 0], [1, 0, 1], [0, 0, 1.001], [0, 3, 0], [1, 3, 1]];
  assert.equal(planHeading(column), 0);
});

test("the margins are today's, along the box's own axes: 1 m out, top and bottom their own", () => {
  const r = 31 * DEG;
  const wall = block({ length: 6, depth: 0.2, height: 3, rotation: r, at: [5, 0, 5] });
  const tight = orientedExtent(wall, "auto");
  const padded = extentAround(tight, 1);
  [0, 1, 2].forEach((i) => {
    assert.ok(close(padded.min[i], tight.min[i] - 1) && close(padded.max[i], tight.max[i] + 1));
  });
  // Dörrproj's door box: 1 m along plan, 0.5 m vertically.
  const door = extentAround(tight, 1, 0.5, 0.5);
  assert.ok(close(door.min[0], tight.min[0] - 1) && close(door.max[2], tight.max[2] + 1));
  assert.ok(close(door.min[1], tight.min[1] - 0.5) && close(door.max[1], tight.max[1] + 0.5));
  // The padded box in the scene still has every point 0.9 m outside the wall along its own X inside it.
  const planes = boxPlanes(padded, 0, r);
  assert.ok(inside(planes, toWorld([tight.max[0] + 0.9, 1, (tight.min[2] + tight.max[2]) / 2], r)));
  assert.ok(!inside(planes, toWorld([tight.max[0] + 1.1, 1, (tight.min[2] + tight.max[2]) / 2], r)));
});

test("a number turns the box by exactly that, and no points give no box", () => {
  const box = orientedExtent(block({ length: 2, depth: 2, height: 1, rotation: 0 }), 0.3);
  assert.equal(box.rotation, 0.3);
  assert.equal(orientedExtent([], "auto"), null);
  assert.equal(orientedExtent(block({ length: 2, depth: 2, height: 1, rotation: 0 }), 0).rotation, 0);
});
