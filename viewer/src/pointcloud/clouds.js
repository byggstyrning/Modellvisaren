/**
 * The point clouds in a view: opened, placed, streamed and drawn.
 *
 * Each cloud is an MVPC file (./format.js) behind a `read(offset, length)`.
 * Only its header and hierarchy are read at the open; its nodes are fetched as
 * the camera asks for them and drawn as THREE.Points, one per node, in a group
 * that places the cloud's project coordinates (metres, Z up) in the scene.
 *
 * ONCE PER DRAWN FRAME (`frame`, run by the engine just before it renders) the
 * nodes to draw are chosen against one point budget for all the clouds
 * (./octree.js), what is missing is asked for, what arrived is attached - a
 * few at a time, so no frame uploads too much - and what has not been drawn
 * for longest is let go past a memory cap. A node that arrives asks for a frame
 * and does nothing else: it is drawn by the next frame's choice.
 *
 * MOVING OR RESTING. While the camera moves the budget is the one frames keep up
 * with (octree.createBudget); once it has stood still for REST_MS the next
 * frame takes the larger resting budget, and the detail fills in.
 */

import * as THREE from "three";
import { HEADER_BYTES, SAMPLING, readHeader, readHierarchy } from "./format.js";
import { MODES, VISIBLE_MAX, createCloudMaterial } from "./material.js";
import { createBudget, planReads, traverse, visibleTexture } from "./octree.js";

/** How long the camera must stand still before the resting budget applies. */
export const REST_MS = 150;
/** Points kept in memory, drawn or not, across the clouds. */
const CACHE_POINTS = 3.2e7;
/** At most this many points attached (uploaded) in one frame. */
const ATTACH_POINTS = 1.5e6;
/** Fetches on their way at once, and bytes. */
const IN_FLIGHT = 8;
const IN_FLIGHT_BYTES = 24 * 1024 * 1024;
/** Project coordinates (Z up) to three's (Y up): x, z, -y. */
export const Z_UP = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);

export function createPointClouds({ scene, requestRender, maxBudget = 1e7 }) {
  const clouds = new Map();
  const budget = createBudget({ max: maxBudget });
  const style = { mode: "auto", size: 1.25 };
  let loadedPoints = 0;
  let frameNo = 0;
  let inFlight = 0;
  let inFlightBytes = 0;
  /** Arrived and waiting to be attached: [{ cloud, node, bytes }]. */
  const arrived = [];
  const lastCamera = new THREE.Matrix4();
  let lastMove = 0;
  let lastFrameAt = 0;
  let lastFrameMoving = false;
  let restTimer = null;
  const stats = { shown: 0, points: 0, wanted: 0, loaded: 0, budget: 0, moving: false, fetches: 0, fetchedBytes: 0 };

  const frustum = new THREE.Frustum();
  const matrix = new THREE.Matrix4();
  const viewPlane = new THREE.Plane();

  /** Each node's sphere in the scene, after the cloud was (re)placed. */
  function placeNodes(cloud) {
    const { nodes, group } = cloud;
    group.updateMatrixWorld(true);
    const point = new THREE.Vector3();
    for (const node of nodes) {
      point.set(node.min[0] + node.size / 2, node.min[1] + node.size / 2, node.min[2] + node.size / 2).applyMatrix4(group.matrixWorld);
      cloud.centres[node.index * 3] = point.x;
      cloud.centres[node.index * 3 + 1] = point.y;
      cloud.centres[node.index * 3 + 2] = point.z;
      cloud.radii[node.index] = node.size * 0.8660254;
    }
    for (const object of cloud.objects.values()) {
      object.updateMatrixWorld(true);
    }
  }

  function makeObject(cloud, node, bytes) {
    const geometry = new THREE.BufferGeometry();
    const positions = new Uint16Array(bytes.buffer, bytes.byteOffset, node.count * 4);
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 4, false));
    if (cloud.header.colour) {
      const colours = new Uint8Array(bytes.buffer, bytes.byteOffset + node.count * 8, node.count * 4);
      geometry.setAttribute("colour", new THREE.BufferAttribute(colours, 4, true));
    }
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(32768, 32768, 32768), 56756);
    geometry.boundingBox = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(65536, 65536, 65536));
    const points = new THREE.Points(geometry, cloud.material);
    points.frustumCulled = false;
    points.matrixAutoUpdate = false;
    points.position.set(...node.min);
    points.scale.setScalar(node.size / 65536);
    points.updateMatrix();
    // The points are drawn after the models, so the walls in front of them hide them early.
    points.renderOrder = 10;
    points.userData.node = node;
    const uniform = cloud.material.uniforms.node.value;
    points.onBeforeRender = () => {
      uniform.set(cloud.texel.get(node.index) ?? 0, node.size / SAMPLING, node.min[2], node.size);
      cloud.material.uniformsNeedUpdate = true;
    };
    points.visible = false;
    cloud.group.add(points);
    points.updateMatrixWorld(true);
    return points;
  }

  function dropNode(cloud, index) {
    const object = cloud.objects.get(index);
    if (!object) {
      return;
    }
    cloud.group.remove(object);
    object.geometry.dispose();
    cloud.objects.delete(index);
    cloud.lastShown.delete(index);
    loadedPoints -= object.userData.node.count;
  }

  function fetchRun(run) {
    const { cloud } = run;
    inFlight++;
    inFlightBytes += run.length;
    for (const node of run.nodes) {
      cloud.loading.add(node.index);
    }
    stats.fetches++;
    const generation = cloud.generation;
    cloud.reader.read(run.start, run.length).then((bytes) => {
      stats.fetchedBytes += bytes.byteLength;
      if (generation !== cloud.generation || !clouds.has(cloud.id)) {
        return;
      }
      if (bytes.byteLength < run.length) {
        throw new Error(`a point cloud read came back short (${bytes.byteLength} of ${run.length} bytes)`);
      }
      // One buffer for the run; each node a view on it. Offsets are 4-aligned.
      const buffer = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice();
      for (const node of run.nodes) {
        arrived.push({ cloud, node, bytes: buffer.subarray(node.offset - run.start, node.offset - run.start + node.bytes) });
      }
    }).catch((error) => {
      console.warn("point cloud read", error);
      cloud.failures++;
    }).finally(() => {
      inFlight--;
      inFlightBytes -= run.length;
      if (generation === cloud.generation) {
        for (const node of run.nodes) {
          cloud.loading.delete(node.index);
        }
      }
      requestRender();
    });
  }

  /** Runs once per drawn frame, before the render: what to draw, fetch, attach and let go. */
  function frame({ camera, width, height, planes, now = performance.now() }) {
    frameNo++;
    if (clouds.size === 0) {
      return;
    }
    // Moving or resting: the camera's matrix, not the controls' events.
    camera.updateMatrixWorld();
    const moving = !lastCamera.equals(camera.matrixWorld) || !lastCamera.elements.every(Number.isFinite);
    lastCamera.copy(camera.matrixWorld);
    if (moving) {
      if (lastFrameMoving && lastFrameAt > 0) {
        budget.observe(now - lastFrameAt);
      }
      lastMove = now;
      clearTimeout(restTimer);
      restTimer = setTimeout(requestRender, REST_MS + 10);
    }
    lastFrameMoving = moving;
    lastFrameAt = now;
    const resting = now - lastMove >= REST_MS;
    const points = resting ? Math.min(budget.value * 3, maxBudget) : budget.value;

    // Attach what arrived, a few at a time, before choosing (they count as loaded).
    let attached = 0;
    while (arrived.length > 0 && attached < ATTACH_POINTS) {
      const { cloud, node, bytes } = arrived.shift();
      if (!clouds.has(cloud.id) || cloud.objects.has(node.index)) {
        continue;
      }
      cloud.objects.set(node.index, makeObject(cloud, node, bytes));
      loadedPoints += node.count;
      attached += node.count;
    }
    if (arrived.length > 0) {
      requestRender();
    }

    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix);
    const projection = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const list = [...clouds.values()];
    const { shown, wanted, points: drawn } = traverse(list, {
      frustum,
      eye: camera.position,
      projection,
      planes,
      budget: points,
      refine: 1.5 / style.size,
    });

    // What each cloud draws, and its texture of drawn nodes.
    const byCloud = new Map(list.map((cloud) => [cloud, []]));
    for (const { cloud, node } of shown) {
      byCloud.get(cloud).push(node.index);
    }
    for (const [cloud, indices] of byCloud) {
      const kept = indices.slice(0, VISIBLE_MAX);
      const on = new Set(kept);
      for (const [index, object] of cloud.objects) {
        object.visible = on.has(index);
        if (object.visible) {
          cloud.lastShown.set(index, frameNo);
        }
      }
      cloud.texel = visibleTexture(cloud.nodes, kept, cloud.textureData);
      cloud.texture.needsUpdate = true;
      const uniforms = cloud.material.uniforms;
      uniforms.projection.value = projection;
      uniforms.sizeFactor.value = style.size;
      uniforms.mode.value = MODES[style.mode] ?? 0;
      // The cut, in view space (material.js says why it is the viewer's own).
      const count = Math.min(planes.length, cloud.planes.length);
      for (let i = 0; i < count; i++) {
        viewPlane.copy(planes[i]).applyMatrix4(camera.matrixWorldInverse);
        cloud.planes[i].set(viewPlane.normal.x, viewPlane.normal.y, viewPlane.normal.z, viewPlane.constant);
      }
      uniforms.planeCount.value = count;
    }

    // Fetch what is missing, the most urgent first.
    const notLoading = wanted.filter(({ cloud, node }) => !cloud.loading.has(node.index) && cloud.failures < 20);
    for (const run of planReads(notLoading)) {
      if (inFlight >= IN_FLIGHT || inFlightBytes + run.length > IN_FLIGHT_BYTES) {
        break;
      }
      fetchRun(run);
    }

    // Let go of what has not been drawn for longest, past the cap. Never a root.
    if (loadedPoints > CACHE_POINTS) {
      const idle = [];
      for (const cloud of list) {
        for (const [index, object] of cloud.objects) {
          if (!object.visible && index !== 0) {
            idle.push({ cloud, index, last: cloud.lastShown.get(index) ?? 0 });
          }
        }
      }
      idle.sort((a, b) => a.last - b.last);
      for (const { cloud, index } of idle) {
        if (loadedPoints <= CACHE_POINTS * 0.9) {
          break;
        }
        dropNode(cloud, index);
      }
    }

    Object.assign(stats, {
      shown: shown.length, points: drawn, wanted: wanted.length, loaded: loadedPoints,
      budget: points, moving, resting, arrived: arrived.length, inFlight,
    });
  }

  /** Opens the cloud behind `reader` (`{ size, read }`); resolves once its hierarchy is read. */
  async function add({ id, name, reader }) {
    const head = await reader.read(0, HEADER_BYTES);
    const header = readHeader(head);
    const hierarchy = await reader.read(header.hierarchyOffset, header.hierarchyBytes);
    const nodes = readHierarchy(hierarchy, header);
    const { material, texture, data, planes } = createCloudMaterial(header);
    const group = new THREE.Group();
    group.name = `pointcloud:${name}`;
    group.matrixAutoUpdate = false;
    const cloud = {
      id, name, header, nodes, reader, group, material, texture, textureData: data, planes,
      centres: new Float64Array(nodes.length * 3),
      radii: new Float64Array(nodes.length),
      objects: new Map(),
      loading: new Set(),
      lastShown: new Map(),
      texel: new Map(),
      visible: true,
      failures: 0,
      generation: 0,
      loaded: (node) => cloud.objects.has(node.index),
    };
    clouds.set(id, cloud);
    scene.add(group);
    placeNodes(cloud);
    requestRender();
    return cloud;
  }

  /** Swaps the file behind cloud `id` (its preview for the finished one), keeping where it is and whether it is shown. */
  async function replace(id, reader) {
    const old = clouds.get(id);
    const head = await reader.read(0, HEADER_BYTES);
    const header = readHeader(head);
    const hierarchy = await reader.read(header.hierarchyOffset, header.hierarchyBytes);
    const nodes = readHierarchy(hierarchy, header);
    if (!old || clouds.get(id) !== old) {
      return null;
    }
    for (const index of [...old.objects.keys()]) {
      dropNode(old, index);
    }
    old.material.dispose();
    old.texture.dispose();
    const { material, texture, data, planes } = createCloudMaterial(header);
    Object.assign(old, {
      header, nodes, reader, material, texture, textureData: data, planes,
      centres: new Float64Array(nodes.length * 3),
      radii: new Float64Array(nodes.length),
      loading: new Set(),
      failures: 0,
      generation: old.generation + 1,
    });
    placeNodes(old);
    requestRender();
    return old;
  }

  function remove(id) {
    const cloud = clouds.get(id);
    if (!cloud) {
      return;
    }
    cloud.generation++;
    for (const index of [...cloud.objects.keys()]) {
      dropNode(cloud, index);
    }
    scene.remove(cloud.group);
    cloud.material.dispose();
    cloud.texture.dispose();
    clouds.delete(id);
    requestRender();
  }

  /** Puts every cloud's project coordinates where `toScene` (a THREE.Matrix4, Z up in) says. */
  function place(toScene) {
    for (const cloud of clouds.values()) {
      cloud.group.matrix.copy(toScene);
      cloud.group.matrixWorldNeedsUpdate = true;
      placeNodes(cloud);
    }
    requestRender();
  }

  /** The box of a cloud's points in the scene (its fit box, which leaves stray points out). */
  function boxOf(cloud, { fit = true } = {}) {
    const { min, max } = fit ? cloud.header.fit : cloud.header.bounds;
    const box = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));
    cloud.group.updateMatrixWorld(true);
    return box.applyMatrix4(cloud.group.matrixWorld);
  }

  /**
   * The point nearest the camera under `ray` (a THREE.Ray in the scene) within
   * `pixels` of it on screen, among the points drawn and not cut away:
   * `{ point, distance, cloud }` or null. Looks only into the drawn nodes the
   * ray passes through.
   */
  function pick(ray, { projection, pixels = 4, planes = [] }) {
    let best = null;
    const local = new THREE.Ray();
    const inverse = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const world = new THREE.Vector3();
    for (const cloud of clouds.values()) {
      if (!cloud.visible) {
        continue;
      }
      cloud.group.updateMatrixWorld(true);
      inverse.copy(cloud.group.matrixWorld).invert();
      local.copy(ray).applyMatrix4(inverse);
      const d = local.direction;
      const o = local.origin;
      for (const object of cloud.objects.values()) {
        if (!object.visible) {
          continue;
        }
        const node = object.userData.node;
        const half = node.size / 2;
        const cx = node.min[0] + half;
        const cy = node.min[1] + half;
        const cz = node.min[2] + half;
        // Quick reject: the ray misses the node's sphere by more than the reach.
        const tc = (cx - o.x) * d.x + (cy - o.y) * d.y + (cz - o.z) * d.z;
        const reachAt = (t) => (pixels * Math.max(t, 0.01)) / projection;
        const ex = o.x + d.x * tc - cx;
        const ey = o.y + d.y * tc - cy;
        const ez = o.z + d.z * tc - cz;
        const radius = half * 1.7320508 + reachAt(tc + half * 2);
        if (ex * ex + ey * ey + ez * ez > radius * radius || tc < -half * 2) {
          continue;
        }
        const q = object.geometry.attributes.position.array;
        const scale = node.size / 65536;
        for (let i = 0; i < node.count; i++) {
          const x = node.min[0] + (q[i * 4] + 0.5) * scale;
          const y = node.min[1] + (q[i * 4 + 1] + 0.5) * scale;
          const z = node.min[2] + (q[i * 4 + 2] + 0.5) * scale;
          const t = (x - o.x) * d.x + (y - o.y) * d.y + (z - o.z) * d.z;
          if (t <= 0 || (best && t >= best.distance)) {
            continue;
          }
          const dx = o.x + d.x * t - x;
          const dy = o.y + d.y * t - y;
          const dz = o.z + d.z * t - z;
          const reach = reachAt(t);
          if (dx * dx + dy * dy + dz * dz > reach * reach) {
            continue;
          }
          world.set(x, y, z).applyMatrix4(cloud.group.matrixWorld);
          if (planes.some((plane) => plane.distanceToPoint(world) < 0)) {
            continue;
          }
          p.copy(world);
          best = { point: p.clone(), distance: t, cloud, node };
        }
      }
    }
    return best;
  }

  /**
   * The points of `cloud` drawn now within `radius` (scene units) of `centre`
   * (scene), as [[x, y, z]] in the scene: at most `max`, evenly thinned. What a
   * surface is fitted to around a clicked point (section.js fitPlane).
   */
  function around(cloud, centre, radius, max = 4000) {
    cloud.group.updateMatrixWorld(true);
    const inverse = new THREE.Matrix4().copy(cloud.group.matrixWorld).invert();
    const c = centre.clone().applyMatrix4(inverse);
    const r = radius / cloud.group.matrixWorld.getMaxScaleOnAxis();
    const found = [];
    for (const object of cloud.objects.values()) {
      if (!object.visible) {
        continue;
      }
      const node = object.userData.node;
      // The node's cube against the sphere.
      let gap = 0;
      for (let axis = 0; axis < 3; axis++) {
        const v = axis === 0 ? c.x : axis === 1 ? c.y : c.z;
        const lo = node.min[axis];
        const hi = lo + node.size;
        const out = v < lo ? lo - v : v > hi ? v - hi : 0;
        gap += out * out;
      }
      if (gap > r * r) {
        continue;
      }
      const q = object.geometry.attributes.position.array;
      const scale = node.size / 65536;
      for (let i = 0; i < node.count; i++) {
        const x = node.min[0] + (q[i * 4] + 0.5) * scale - c.x;
        const y = node.min[1] + (q[i * 4 + 1] + 0.5) * scale - c.y;
        const z = node.min[2] + (q[i * 4 + 2] + 0.5) * scale - c.z;
        if (x * x + y * y + z * z <= r * r) {
          found.push(x + c.x, y + c.y, z + c.z);
        }
      }
    }
    const count = found.length / 3;
    const step = Math.max(1, count / max);
    const world = new THREE.Vector3();
    const points = [];
    for (let k = 0; k < count && points.length < max; k = Math.floor((points.length + 1) * step)) {
      world.set(found[k * 3], found[k * 3 + 1], found[k * 3 + 2]).applyMatrix4(cloud.group.matrixWorld);
      points.push(world.toArray());
    }
    return points;
  }

  return {
    around,
    clouds,
    add,
    replace,
    remove,
    place,
    boxOf,
    frame,
    pick,
    stats,
    get budget() {
      return budget;
    },
    setVisible(id, on) {
      const cloud = clouds.get(id);
      if (cloud) {
        cloud.visible = Boolean(on);
        cloud.group.visible = Boolean(on);
        requestRender();
      }
    },
    setStyle({ mode, size } = {}) {
      if (mode && MODES[mode] !== undefined) {
        style.mode = mode;
      }
      if (Number.isFinite(size) && size > 0) {
        style.size = Math.min(4, Math.max(0.25, size));
      }
      requestRender();
      return { ...style };
    },
    get style() {
      return { ...style };
    },
    clear() {
      for (const id of [...clouds.keys()]) {
        remove(id);
      }
      arrived.length = 0;
    },
  };
}
