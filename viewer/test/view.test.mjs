import { test } from "node:test";
import assert from "node:assert/strict";
import { fromScene, parseView, point, toScene } from "../src/view.js";

test("a point is three finite numbers, as an array or { x, y, z }", () => {
  assert.deepEqual(point([1, 2, 3, 4]), [1, 2, 3]);
  assert.deepEqual(point({ x: 1, y: -2, z: 3 }), [1, -2, 3]);
  assert.equal(point([1, NaN, 3]), null);
  assert.equal(point({ x: 1, y: 2 }), null);
  assert.equal(point("1,2,3"), null);
});

test("a view: two points apart and a known frame; scene by default", () => {
  assert.deepEqual(parseView({ position: [0, 5, 10], target: { x: 0, y: 0, z: 0 } }),
    { position: [0, 5, 10], target: [0, 0, 0], frame: "scene" });
  assert.equal(parseView({ position: [0, 0, 0], target: [0, 0, 0] }), null);
  assert.equal(parseView({ position: [0, 0, 1], target: [0, 0, 0], frame: "ifc" }), null);
  assert.equal(parseView(null), null);
});

test("the project hub's model-frame home lands at model + origin, and back", () => {
  const hub = parseView({ position: { x: 10, y: 20, z: -30 }, target: { x: 0, y: 0, z: 0 }, frame: "model" });
  const origin = [100, -5, 250, 1, 0, 0, 0, 1, 0];
  const scene = toScene(hub, origin);
  assert.deepEqual(scene, { position: [110, 15, 220], target: [100, -5, 250], frame: "scene" });
  assert.deepEqual(fromScene(scene, "model", origin), { position: [10, 20, -30], target: [0, 0, 0], frame: "model" });
  // Nothing open: no origin, a model view cannot be placed; a scene view can.
  assert.equal(toScene(hub, null), null);
  assert.deepEqual(toScene(parseView({ position: [1, 2, 3], target: [0, 0, 0] }), null).position, [1, 2, 3]);
});
