import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { buildSmallCloud, readHeader, readHierarchy } from "../src/pointcloud/format.js";
import { createBudget, planReads, traverse, visibleTexture } from "../src/pointcloud/octree.js";

/** A cloud of a 40 m floor, as the viewer holds it: nodes with spheres in the scene (here = project coordinates). */
function floorCloud(loaded = () => true) {
  let s = 3;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const points = [];
  for (let i = 0; i < 60000; i++) {
    points.push([rnd() * 40, rnd() * 40, rnd() * 0.05, 30000, 0, 0, 0, 0]);
  }
  const bytes = buildSmallCloud(points, { leaf: 2000, sampling: 16 });
  const header = readHeader(bytes);
  const nodes = readHierarchy(bytes.subarray(header.hierarchyOffset), header);
  const centres = new Float64Array(nodes.length * 3);
  const radii = new Float64Array(nodes.length);
  for (const node of nodes) {
    for (let a = 0; a < 3; a++) {
      centres[node.index * 3 + a] = node.min[a] + node.size / 2;
    }
    radii[node.index] = node.size * 0.866;
  }
  return { nodes, centres, radii, visible: true, loaded };
}

function view(eye, target, budget = 1e9, planes = []) {
  const camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 10000);
  camera.position.set(...eye);
  camera.lookAt(...target);
  camera.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  return { frustum, eye: camera.position, projection: 1000 / (2 * Math.tan(Math.PI / 6)), budget, planes, refine: 1.5 };
}

test("the budget is kept, the biggest on screen first, and a node never without its parent", () => {
  const cloud = floorCloud();
  const all = traverse([cloud], view([20, 20, 30], [20, 20, 0]));
  const limited = traverse([cloud], view([20, 20, 30], [20, 20, 0], 10000));
  assert.ok(limited.points <= 10000 || limited.shown.length === 1);
  assert.ok(limited.points < all.points);
  const shown = new Set(limited.shown.map((s) => s.node.index));
  for (const { node } of limited.shown) {
    assert.ok(node.parent < 0 || shown.has(node.parent), `node ${node.index} without its parent`);
  }
  // In order of size on screen.
  for (let i = 1; i < limited.shown.length; i++) {
    assert.ok(limited.shown[i].priority <= limited.shown[i - 1].priority + 1e-9);
  }
});

test("nothing behind the camera or cut away is drawn or fetched", () => {
  const cloud = floorCloud();
  const away = traverse([cloud], view([20, 20, 120], [20, 20, 200]));
  assert.equal(away.shown.length, 0);
  assert.equal(away.wanted.length, 0);
  // A cut keeping only z above 60: the floor, and its root cube (z 0..40), are all below it.
  const cut = traverse([cloud], view([20, 20, 120], [20, 20, 0], 1e9, [new THREE.Plane(new THREE.Vector3(0, 0, 1), -60)]));
  assert.equal(cut.shown.length, 0);
});

test("what is not loaded is wanted, the root first", () => {
  const cloud = floorCloud((node) => node.index === 0);
  const { shown, wanted } = traverse([cloud], view([20, 20, 30], [20, 20, 0]));
  assert.deepEqual(shown.map((s) => s.node.index), [0]);
  assert.ok(wanted.length > 0 && wanted.every((w) => w.node.parent === 0));
  const none = traverse([floorCloud(() => false)], view([20, 20, 30], [20, 20, 0]));
  assert.deepEqual(none.wanted.map((w) => w.node.index), [0]);
});

test("neighbours in the file are read together, within the gap and the size", () => {
  const cloud = {};
  const item = (offset, bytes, priority) => ({ cloud, node: { offset, bytes }, priority });
  const runs = planReads([item(0, 100, 1), item(100, 100, 5), item(300, 50, 2), item(10 ** 6, 10, 9)], { gap: 128, max: 1000 });
  assert.equal(runs.length, 2);
  assert.deepEqual([runs[0].start, runs[0].length], [10 ** 6, 10]);
  assert.deepEqual([runs[1].start, runs[1].length, runs[1].nodes.length], [0, 350, 3]);
  const capped = planReads([item(0, 600, 1), item(600, 600, 1)], { gap: 128, max: 1000 });
  assert.equal(capped.length, 2);
});

test("the visible-node texture points each drawn node at its drawn children", () => {
  const cloud = floorCloud();
  const indices = [0, ...cloud.nodes[0].children.slice(0, 2)];
  const data = new Uint8Array(4096 * 4);
  const at = visibleTexture(cloud.nodes, indices, data);
  const mask = data[0];
  const offset = data[1] * 256 + data[2];
  assert.equal(at.get(0), 0);
  assert.equal(offset, 1);
  assert.equal(mask.toString(2).split("1").length - 1, 2);
});

test("the moving budget drops when frames fall behind and creeps back when they keep up", () => {
  const budget = createBudget({ start: 4e6, min: 1e6, max: 8e6 });
  for (let i = 0; i < 60; i++) {
    budget.observe(i % 4 === 0 ? 4 : 16);
  }
  assert.ok(budget.value < 4e6, `budget ${budget.value}`);
  const low = budget.value;
  for (let i = 0; i < 200; i++) {
    budget.observe(4.1);
  }
  assert.ok(budget.value > low);
  assert.ok(budget.value <= 8e6);
});
