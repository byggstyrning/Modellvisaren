/**
 * The point cloud file the viewer streams: MVPC, version 1.
 *
 * Made once per scan by the app's indexer (app/Services/PointClouds/CloudFile.cs,
 * which is the other half of this file and must agree with it byte for byte),
 * then read a node at a time as the camera asks for it. Little-endian throughout.
 *
 *   header      256 bytes at offset 0 (HEADER below)
 *   payloads    one per node, 4-byte aligned, siblings adjacent
 *   hierarchy   NODE_BYTES per node, breadth-first, at header.hierarchyOffset
 *
 * The points are in the scan's own world frame ("project coordinates"): metres,
 * Z up, as the E57's poses put them. The octree is a cube, `root` its lowest
 * corner and `rootSize` its side; a child's octant is bit 0 = +x, bit 1 = +y,
 * bit 2 = +z. Every node holds a sample of the points under it (additive: a
 * point is in exactly one node), on a grid of SAMPLING cells per side of the
 * node, so a node's spacing is its size / SAMPLING.
 *
 * A node's payload is GPU-ready, so nothing is decoded in the page:
 *   n × (u16 x, u16 y, u16 z, u16 intensity)    the point in the node's own
 *        cube, q = floor((p - min) / size × 65536); intensity 0..65535
 *   n × (u8 r, u8 g, u8 b, u8 a)                only with FLAG_COLOUR; a = 255
 *        where the point has a colour of its own, 0 where it has none
 *
 * Pure: test/pointcloud-format.test.mjs runs it in Node.
 */

export const MAGIC = 0x4350564d; // "MVPC"
export const VERSION = 1;
export const HEADER_BYTES = 256;
export const NODE_BYTES = 24;
/** Cells per node side the sampling keeps one point in. */
export const SAMPLING = 64;

export const FLAG_COLOUR = 1;
export const FLAG_INTENSITY = 2;
/** A quick look made from a sample while the real file is built: one node. */
export const FLAG_PREVIEW = 4;

/** Bytes per point in a payload. */
export const bytesPerPoint = (flags) => (flags & FLAG_COLOUR ? 12 : 8);

const vec3 = (view, at) => [view.getFloat64(at, true), view.getFloat64(at + 8, true), view.getFloat64(at + 16, true)];

/** The header, from the file's first HEADER_BYTES. Throws on anything that is not an MVPC v1. */
export function readHeader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < HEADER_BYTES || view.getUint32(0, true) !== MAGIC) {
    throw new Error("not a point cloud file (MVPC)");
  }
  const version = view.getUint32(4, true);
  if (version !== VERSION) {
    throw new Error(`point cloud file version ${version}; this viewer reads ${VERSION}`);
  }
  const flags = view.getUint32(12, true);
  return {
    version,
    flags,
    colour: (flags & FLAG_COLOUR) !== 0,
    preview: (flags & FLAG_PREVIEW) !== 0,
    points: Number(view.getBigUint64(16, true)),
    nodes: view.getUint32(24, true),
    bytesPerPoint: view.getUint32(28, true),
    root: vec3(view, 32),
    rootSize: view.getFloat64(56, true),
    bounds: { min: vec3(view, 64), max: vec3(view, 88) },
    fit: { min: vec3(view, 112), max: vec3(view, 136) },
    hierarchyOffset: Number(view.getBigUint64(160, true)),
    hierarchyBytes: Number(view.getBigUint64(168, true)),
    intensityLow: view.getFloat32(176, true),
    intensityHigh: view.getFloat32(180, true),
    sourcePoints: Number(view.getBigUint64(192, true)),
    skipped: Number(view.getBigUint64(200, true)),
    maxLevel: view.getUint32(208, true),
  };
}

/**
 * The nodes, from the hierarchy's bytes: `[{ index, level, min: [x,y,z], size,
 * offset, count, bytes, mask, children: [index...], parent }]`, breadth-first,
 * the root first. Each node's cube comes from its parent's and its octant.
 */
export function readHierarchy(bytes, header) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = header.nodes;
  if (bytes.byteLength < count * NODE_BYTES) {
    throw new Error("the point cloud's hierarchy is cut short");
  }
  const nodes = new Array(count);
  for (let i = 0; i < count; i++) {
    const at = i * NODE_BYTES;
    nodes[i] = {
      index: i,
      offset: Number(view.getBigUint64(at, true)),
      count: view.getUint32(at + 8, true),
      mask: view.getUint8(at + 12),
      level: view.getUint8(at + 13),
      firstChild: view.getUint32(at + 16, true),
      children: [],
      parent: -1,
      min: null,
      size: 0,
      bytes: 0,
    };
    nodes[i].bytes = nodes[i].count * header.bytesPerPoint;
  }
  nodes[0].min = [...header.root];
  nodes[0].size = header.rootSize;
  for (const node of nodes) {
    let next = node.firstChild;
    for (let octant = 0; octant < 8; octant++) {
      if (!(node.mask & (1 << octant))) {
        continue;
      }
      const child = nodes[next];
      if (!child || next <= node.index) {
        throw new Error(`the point cloud's hierarchy is broken at node ${node.index}`);
      }
      const half = node.size / 2;
      child.size = half;
      child.min = [
        node.min[0] + (octant & 1 ? half : 0),
        node.min[1] + (octant & 2 ? half : 0),
        node.min[2] + (octant & 4 ? half : 0),
      ];
      child.parent = node.index;
      node.children.push(next);
      next++;
    }
  }
  return nodes;
}

/**
 * Writes an MVPC file from nodes already sampled: for test fixtures and the
 * canary (the app's indexer writes the real ones). `nodes` breadth-first, each
 * `{ mask, level, firstChild, points: [[x, y, z, intensity 0..65535, r, g, b, a]] , min, size }`.
 */
export function writeCloud({ nodes, root, rootSize, bounds, fit, colour, preview = false, intensity = [0, 1] }) {
  const flags = (colour ? FLAG_COLOUR : 0) | FLAG_INTENSITY | (preview ? FLAG_PREVIEW : 0);
  const bpp = bytesPerPoint(flags);
  const total = nodes.reduce((sum, node) => sum + node.points.length, 0);
  const payloadBytes = total * bpp;
  const hierarchyOffset = HEADER_BYTES + payloadBytes;
  const out = new Uint8Array(hierarchyOffset + nodes.length * NODE_BYTES);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, VERSION, true);
  view.setUint32(8, HEADER_BYTES, true);
  view.setUint32(12, flags, true);
  view.setBigUint64(16, BigInt(total), true);
  view.setUint32(24, nodes.length, true);
  view.setUint32(28, bpp, true);
  const put3 = (at, v) => v.forEach((x, i) => view.setFloat64(at + i * 8, x, true));
  put3(32, root);
  view.setFloat64(56, rootSize, true);
  put3(64, bounds.min);
  put3(88, bounds.max);
  put3(112, fit.min);
  put3(136, fit.max);
  view.setBigUint64(160, BigInt(hierarchyOffset), true);
  view.setBigUint64(168, BigInt(nodes.length * NODE_BYTES), true);
  view.setFloat32(176, intensity[0], true);
  view.setFloat32(180, intensity[1], true);
  view.setFloat64(184, rootSize / SAMPLING, true);
  view.setBigUint64(192, BigInt(total), true);
  view.setUint32(208, nodes.reduce((deepest, node) => Math.max(deepest, node.level), 0), true);
  let at = HEADER_BYTES;
  nodes.forEach((node, i) => {
    const h = hierarchyOffset + i * NODE_BYTES;
    view.setBigUint64(h, BigInt(at), true);
    view.setUint32(h + 8, node.points.length, true);
    view.setUint8(h + 12, node.mask);
    view.setUint8(h + 13, node.level);
    view.setUint32(h + 16, node.firstChild, true);
    for (const [x, y, z, value] of node.points) {
      const q = [x, y, z].map((v, axis) => Math.min(65535, Math.max(0, Math.floor(((v - node.min[axis]) / node.size) * 65536))));
      view.setUint16(at, q[0], true);
      view.setUint16(at + 2, q[1], true);
      view.setUint16(at + 4, q[2], true);
      view.setUint16(at + 6, value, true);
      at += 8;
    }
    if (colour) {
      for (const point of node.points) {
        out.set([point[4] ?? 0, point[5] ?? 0, point[6] ?? 0, point[7] ?? 0], at);
        at += 4;
      }
    }
  });
  return out;
}

/**
 * A small octree from loose points, sampled the way the indexer samples: for
 * fixtures only (the canary's cloud, the tests). `points` as writeCloud takes
 * them; `leaf` the most a node holds before it is split.
 */
export function buildSmallCloud(points, { leaf = 2000, sampling = SAMPLING, colour = true, maxLevel = 10 } = {}) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], p[a]);
      max[a] = Math.max(max[a], p[a]);
    }
  }
  const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * 1.0001 || 1;
  const tree = [];
  function make(list, at, cube, level) {
    const node = { min: at, size: cube, level, points: [], kids: [] };
    if (list.length <= leaf || level >= maxLevel) {
      node.points = list;
      return node;
    }
    // One point per sampling cell (nearest the cell's centre) stays here; the rest go down.
    const cell = cube / sampling;
    const best = new Map();
    for (const p of list) {
      const c = [0, 1, 2].map((a) => Math.min(sampling - 1, Math.floor((p[a] - at[a]) / cell)));
      const key = (c[0] * sampling + c[1]) * sampling + c[2];
      const centre = c.map((v, a) => at[a] + (v + 0.5) * cell);
      const d = Math.hypot(p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]);
      const known = best.get(key);
      if (!known || d < known.d) {
        best.set(key, { p, d });
      }
    }
    const kept = new Set([...best.values()].map((b) => b.p));
    node.points = [...kept];
    const rest = list.filter((p) => !kept.has(p));
    const half = cube / 2;
    const parts = Array.from({ length: 8 }, () => []);
    for (const p of rest) {
      const o = (p[0] >= at[0] + half ? 1 : 0) | (p[1] >= at[1] + half ? 2 : 0) | (p[2] >= at[2] + half ? 4 : 0);
      parts[o].push(p);
    }
    parts.forEach((part, o) => {
      if (part.length > 0) {
        node.kids[o] = make(part, [at[0] + (o & 1 ? half : 0), at[1] + (o & 2 ? half : 0), at[2] + (o & 4 ? half : 0)], half, level + 1);
      }
    });
    return node;
  }
  const root = make(points, min, size, 0);
  // Breadth-first, children of a node adjacent and in octant order.
  const queue = [root];
  while (queue.length > 0) {
    const node = queue.shift();
    node.index = tree.length;
    tree.push(node);
    for (const kid of node.kids) {
      if (kid) {
        queue.push(kid);
      }
    }
  }
  for (const node of tree) {
    node.mask = node.kids.reduce((m, kid, o) => (kid ? m | (1 << o) : m), 0);
    const first = node.kids.find(Boolean);
    node.firstChild = first ? first.index : 0;
  }
  return writeCloud({ nodes: tree, root: min, rootSize: size, bounds: { min, max }, fit: { min, max }, colour });
}
