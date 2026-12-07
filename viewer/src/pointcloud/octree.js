/**
 * Which nodes of the point clouds to draw this frame, which to fetch, and how
 * to fetch them: the arithmetic of streaming, with no GPU and no network in it,
 * so test/pointcloud-octree.test.mjs runs it in Node.
 *
 * Every cloud's nodes compete for ONE point budget, in order of how large they
 * are on screen (Potree's rule): the root of every cloud first, then whatever
 * is biggest, until the budget is spent. A node is only descended into when it
 * is drawn (its points are here) and its spacing on screen is still coarse, so
 * a node never shows without the ones above it, and nothing far away or
 * outside the view is fetched.
 */

import * as THREE from "three";
import { SAMPLING } from "./format.js";

/** A binary max-heap on `priority`. */
class Heap {
  constructor() {
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
  push(item) {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (a[parent].priority >= a[i].priority) break;
      [a[parent], a[i]] = [a[i], a[parent]];
      i = parent;
    }
  }
  pop() {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let best = i;
        if (l < a.length && a[l].priority > a[best].priority) best = l;
        if (r < a.length && a[r].priority > a[best].priority) best = r;
        if (best === i) break;
        [a[best], a[i]] = [a[i], a[best]];
        i = best;
      }
    }
    return top;
  }
}

const sphere = new THREE.Sphere();

/**
 * The nodes to draw and to fetch.
 *
 * clouds: [{ nodes, centres: Float64Array (x,y,z per node, scene), radii: Float64Array,
 *            visible: bool, loaded(node) -> bool }]
 * view:   { frustum: THREE.Frustum, eye: THREE.Vector3, projection (pixels per
 *           unit at distance 1), planes: [THREE.Plane] (kept where distance >= 0),
 *           budget (points), refine (pixels: a node is descended into while its
 *           spacing on screen is more than this), wantedMax }
 *
 * Returns { shown: [{ cloud, node, priority }], wanted: [{ cloud, node, priority }], points }.
 */
export function traverse(clouds, view) {
  const heap = new Heap();
  const { frustum, eye, projection, planes = [], budget, refine = 1.5, wantedMax = 64 } = view;
  const priorityOf = (cloud, node) => {
    const i = node.index * 3;
    sphere.center.set(cloud.centres[i], cloud.centres[i + 1], cloud.centres[i + 2]);
    sphere.radius = cloud.radii[node.index];
    if (!frustum.intersectsSphere(sphere)) {
      return -1;
    }
    for (const plane of planes) {
      if (plane.distanceToPoint(sphere.center) < -sphere.radius) {
        return -1;
      }
    }
    const distance = sphere.center.distanceTo(eye);
    if (distance < sphere.radius) {
      return Number.MAX_VALUE;
    }
    return (sphere.radius * projection) / distance;
  };
  for (const cloud of clouds) {
    if (!cloud.visible || cloud.nodes.length === 0) {
      continue;
    }
    const root = cloud.nodes[0];
    const priority = priorityOf(cloud, root);
    if (priority >= 0) {
      heap.push({ cloud, node: root, priority });
    }
  }
  const shown = [];
  const wanted = [];
  let points = 0;
  while (heap.size > 0) {
    const item = heap.pop();
    const { cloud, node } = item;
    if (!cloud.loaded(node)) {
      if (wanted.length < wantedMax) {
        wanted.push(item);
      }
      continue;
    }
    if (points + node.count > budget && shown.length > 0) {
      break;
    }
    shown.push(item);
    points += node.count;
    // Spacing on screen: the node's radius on screen over its cells across.
    const spacing = item.priority === Number.MAX_VALUE ? Infinity : item.priority / (SAMPLING * 0.866);
    if (spacing <= refine) {
      continue;
    }
    for (const child of node.children) {
      const childNode = cloud.nodes[child];
      const priority = priorityOf(cloud, childNode);
      if (priority >= 0) {
        heap.push({ cloud, node: childNode, priority });
      }
    }
  }
  return { shown, wanted, points };
}

/**
 * The drawn nodes of ONE cloud as the shader's texture (material.js): one texel
 * per node, in the order of their index (breadth-first, so a node's drawn
 * children follow it, side by side): r = which octants have a drawn child,
 * g/b = how many texels on its first drawn child is. Returns the texel of each
 * node, by index.
 */
export function visibleTexture(nodes, shownIndices, data) {
  const sorted = [...shownIndices].sort((a, b) => a - b);
  const at = new Map(sorted.map((index, i) => [index, i]));
  data.fill(0, 0, sorted.length * 4);
  sorted.forEach((index, i) => {
    const node = nodes[index];
    let mask = 0;
    let first = -1;
    node.children.forEach((child) => {
      if (!at.has(child)) {
        return;
      }
      const c = nodes[child];
      const octant = octantOf(node, c);
      mask |= 1 << octant;
      if (first < 0 || at.get(child) < first) {
        first = at.get(child);
      }
    });
    const offset = first < 0 ? 0 : first - i;
    data[i * 4] = mask;
    data[i * 4 + 1] = (offset >> 8) & 255;
    data[i * 4 + 2] = offset & 255;
    data[i * 4 + 3] = node.level;
  });
  return at;
}

/** Which octant of `parent` the node `child` is. */
export function octantOf(parent, child) {
  const half = parent.size / 2;
  return (child.min[0] >= parent.min[0] + half * 0.5 ? 1 : 0)
    | (child.min[1] >= parent.min[1] + half * 0.5 ? 2 : 0)
    | (child.min[2] >= parent.min[2] + half * 0.5 ? 4 : 0);
}

/**
 * The reads that fetch `wanted` nodes: neighbours in the file (siblings are
 * written side by side) merged when the gap between them is at most `gap`
 * bytes and the read stays under `max`. `[{ start, length, nodes, priority }]`,
 * the most urgent first.
 */
export function planReads(wanted, { gap = 64 * 1024, max = 2 * 1024 * 1024 } = {}) {
  const sorted = [...wanted].sort((a, b) => a.node.offset - b.node.offset);
  const runs = [];
  let run = null;
  for (const item of sorted) {
    const { node } = item;
    const end = node.offset + node.bytes;
    if (run && run.cloud === item.cloud && node.offset - run.end <= gap && node.offset >= run.end && end - run.start <= max) {
      run.end = end;
      run.items.push(item);
      run.priority = Math.max(run.priority, item.priority);
    } else {
      run = { cloud: item.cloud, start: node.offset, end, items: [item], priority: item.priority };
      runs.push(run);
    }
  }
  return runs
    .map(({ cloud, start, end, items, priority }) => ({ cloud, start, length: end - start, nodes: items.map((i) => i.node), priority }))
    .sort((a, b) => b.priority - a.priority);
}

/**
 * The point budget while the camera moves, kept so frames keep up: lowered when
 * the frames come too far apart, raised slowly while they keep up. `observe` is
 * given the time between two frames drawn while moving.
 */
export function createBudget({ start = 4e6, min = 7.5e5, max = 1e7 } = {}) {
  let budget = start;
  const intervals = [];
  let period = 1000 / 60;
  return {
    get value() {
      return Math.round(budget);
    },
    get period() {
      return period;
    },
    observe(ms) {
      if (!(ms > 0) || ms > 250) {
        return;
      }
      intervals.push(ms);
      if (intervals.length > 120) {
        intervals.shift();
      }
      if (intervals.length < 12) {
        return;
      }
      const sorted = [...intervals].sort((a, b) => a - b);
      // The display's own period: the shortest intervals seen.
      period = Math.max(4, sorted[Math.floor(sorted.length * 0.05)]);
      const recent = intervals.slice(-12).sort((a, b) => a - b);
      const median = recent[6];
      if (median > period * 1.5) {
        budget = Math.max(min, budget * 0.85);
        intervals.length = 0;
      } else if (median < period * 1.15) {
        budget = Math.min(max, budget * 1.02);
      }
    },
  };
}
