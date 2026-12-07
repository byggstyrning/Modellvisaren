import { test } from "node:test";
import assert from "node:assert/strict";
import { FLAG_COLOUR, HEADER_BYTES, NODE_BYTES, buildSmallCloud, readHeader, readHierarchy } from "../src/pointcloud/format.js";

/** A floor and a wall, 20 000 points, deterministic. */
function room() {
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const points = [];
  for (let i = 0; i < 20000; i++) {
    const wall = i % 2 === 0;
    points.push(wall
      ? [rnd() * 10, 0, rnd() * 3, Math.floor(rnd() * 65535), 200, 100, 50, 255]
      : [rnd() * 10, rnd() * 8, 0, Math.floor(rnd() * 65535), 0, 0, 0, 0]);
  }
  return points;
}

test("a cloud round trips: every point once, inside its node, at 1/65536 of the node", () => {
  const points = room();
  const bytes = buildSmallCloud(points, { leaf: 3000, sampling: 16 });
  const header = readHeader(bytes);
  assert.equal(header.points, points.length);
  assert.equal(header.colour, true);
  assert.equal(header.bytesPerPoint, 12);
  assert.equal(header.flags & FLAG_COLOUR, FLAG_COLOUR);
  const nodes = readHierarchy(bytes.subarray(header.hierarchyOffset), header);
  assert.equal(nodes.length, header.nodes);
  assert.ok(nodes.length > 1, "the points were split into a tree");
  assert.equal(nodes.reduce((sum, n) => sum + n.count, 0), points.length);
  let read = 0;
  for (const node of nodes) {
    const q = new Uint16Array(bytes.buffer, bytes.byteOffset + node.offset, node.count * 4);
    for (let i = 0; i < node.count; i++) {
      const p = [0, 1, 2].map((a) => node.min[a] + ((q[i * 4 + a] + 0.5) / 65536) * node.size);
      for (let a = 0; a < 3; a++) {
        assert.ok(p[a] >= node.min[a] - 1e-9 && p[a] <= node.min[a] + node.size + 1e-9);
      }
      read++;
    }
    assert.equal(node.offset % 4, 0);
  }
  assert.equal(read, points.length);
  assert.equal(header.hierarchyOffset + header.nodes * NODE_BYTES, bytes.byteLength);
  assert.ok(header.hierarchyOffset >= HEADER_BYTES);
});

test("children are adjacent and inside their parent", () => {
  const bytes = buildSmallCloud(room(), { leaf: 1500, sampling: 8 });
  const header = readHeader(bytes);
  const nodes = readHierarchy(bytes.subarray(header.hierarchyOffset), header);
  for (const node of nodes) {
    node.children.forEach((c, i) => {
      assert.equal(c, node.children[0] + i);
      const child = nodes[c];
      assert.equal(child.level, node.level + 1);
      assert.equal(child.size, node.size / 2);
      for (let a = 0; a < 3; a++) {
        assert.ok(child.min[a] >= node.min[a] && child.min[a] + child.size <= node.min[a] + node.size + 1e-9);
      }
    });
  }
});

test("anything but an MVPC v1 is refused", () => {
  assert.throws(() => readHeader(new Uint8Array(256)), /not a point cloud/);
  const bytes = buildSmallCloud(room().slice(0, 100));
  new DataView(bytes.buffer).setUint32(4, 99, true);
  assert.throws(() => readHeader(bytes), /version 99/);
});
