/**
 * The section tool's arithmetic: which plane cuts where.
 *
 * Pure: plain numbers in, plain numbers out, no three.js. src/viewer.js turns the
 * answer into a THREE.Plane. Asserted on in test/section.test.mjs.
 *
 * A cut is a DIRECTION d (a unit vector in scene space) and an OFFSET s: it
 * keeps the points with d·p <= s and cuts away the rest. The slider moves s;
 * the flip keeps the other side instead.
 *
 * Directions are the SCENE's: three.js is Y-up, and web-ifc turns the IFC's
 * Z-up into that, so IFC Z is scene Y. The one preset is "plan" (a horizontal
 * cut, keeping what is below, as a plan drawing shows). A cut can also come from a clicked face
 * (`fromFace`): its direction is the face's normal turned toward the viewer,
 * so what is in front of the face is cut away and the face is what you see.
 */

/**
 * Isolera while the host names a new target (setBoxTarget): what is isolated from now on, or null to keep the
 * isolation as it is. Nothing isolated, no target (the pick was cleared) or the same elements: kept. `follow` false
 * (a click in the 3D view, which can only hit what is isolated) keeps it too, so one click does not narrow it to one
 * element. Otherwise the isolation is the new target - a row picked in the table, say.
 */
export function isolationFor(isolated, target, follow = true) {
  if (!follow || !isolated || !target || target.length === 0) {
    return null;
  }
  const now = new Set(isolated);
  const next = new Set(target);
  return next.size === now.size && [...next].every((guid) => now.has(guid)) ? null : [...target];
}

/**
 * The six planes of a section box, as { normal, constant } with what a plane
 * KEEPS being normal·p + constant >= 0, as three.js clips: the box
 * ({min:[x,y,z], max:[x,y,z]}) grown by `margin` on every side.
 */
/**
 * A section box around `around`: `margin` outside it, `top` above it and `bottom` below it (both default `margin`). A
 * negative `top` is below its top, but never lower than halfway down it, so something of it is left in the box.
 */
export function extentAround(around, margin, top = margin, bottom = margin) {
  const min = around.min.map((v) => v - margin);
  const max = around.max.map((v) => v + margin);
  min[1] = around.min[1] - bottom;
  max[1] = Math.max(around.max[1] + top, (around.min[1] + around.max[1]) / 2);
  return { min, max };
}

export function boxPlanes(box, margin = 0, rotation = 0) {
  const planes = [];
  for (let axis = 0; axis < 3; axis++) {
    const low = [0, 0, 0];
    low[axis] = 1;
    planes.push({ normal: low, constant: -(box.min[axis] - margin) });
    const high = [0, 0, 0];
    high[axis] = -1;
    planes.push({ normal: high, constant: box.max[axis] + margin });
  }
  if (!rotation) {
    return planes;
  }
  // The box is in its own frame, turned `rotation` about scene Y through the origin: a turn about the origin keeps
  // n·p, so the constants stand and only the normals turn.
  return planes.map(({ normal, constant }) => ({ normal: toWorld(normal, rotation).map((v) => v + 0), constant }));
}

/*
 * A ROTATED section box: a box in its own frame, `{ min, max }` in that frame, turned `rotation` radians about scene
 * Y (up) through the scene's origin, as THREE.Matrix4.makeRotationY turns it. Seen from above in the IFC's plan (IFC X
 * east, IFC Y north = scene -Z), a positive rotation turns the box's X axis counter-clockwise from IFC X. Rotation 0 is
 * the world-axis box it always was.
 */

/** A scene point (or direction) in the box's frame: turned back by `rotation` about scene Y. */
export function toLocal(p, rotation) {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  return [p[0] * c - p[2] * s, p[1], p[0] * s + p[2] * c];
}

/** A point (or direction) in the box's frame, in the scene. */
export function toWorld(p, rotation) {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
}

/** A rotated box's centre in the scene and its half-extents along its own axes. */
export function boxFrame(box, rotation = 0) {
  const centre = [0, 1, 2].map((i) => (box.min[i] + box.max[i]) / 2);
  return {
    centre: rotation ? toWorld(centre, rotation) : centre,
    halfSize: [0, 1, 2].map((i) => (box.max[i] - box.min[i]) / 2),
    rotation,
  };
}

/** The convex hull of points in a plane (`[[u, v]]`), counter-clockwise (Andrew's monotone chain). */
function hull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) {
    return p;
  }
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), q) <= 0) {
      lower.pop();
    }
    lower.push(q);
  }
  const upper = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), q) <= 0) {
      upper.pop();
    }
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * The rotation (radians, in (-π/4, π/4]) whose box around `points` (`[[x, y, z]]`, scene) is the smallest in plan:
 * the minimum-area rectangle around their plan (scene x and z), whose sides lie along one of the hull's edges. A box
 * turned by 90° is the same box with its axes swapped, hence the quarter turn. A rotation that makes the box no
 * smaller than the world-axis one by more than `tolerance` (a share of its area) is 0: what stands square to the
 * world keeps the box it always had, and noise in a square element does not turn it.
 */
export function planHeading(points, tolerance = 0.01) {
  const plan = hull(points.map((p) => [p[0], p[2]]));
  if (plan.length < 3) {
    // A point or a line in plan: a line has the heading of its direction.
    if (plan.length === 2) {
      return quarter(-Math.atan2(plan[1][1] - plan[0][1], plan[1][0] - plan[0][0]));
    }
    return 0;
  }
  const areaAt = (rotation) => {
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    const c = Math.cos(rotation);
    const s = Math.sin(rotation);
    for (const [x, z] of plan) {
      const u = x * c - z * s;
      const v = x * s + z * c;
      uMin = Math.min(uMin, u);
      uMax = Math.max(uMax, u);
      vMin = Math.min(vMin, v);
      vMax = Math.max(vMax, v);
    }
    return (uMax - uMin) * (vMax - vMin);
  };
  let best = { rotation: 0, area: areaAt(0) };
  const square = best.area;
  for (let i = 0; i < plan.length; i++) {
    const [a, b] = [plan[i], plan[(i + 1) % plan.length]];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-9) {
      continue;
    }
    // The box's X along this edge: its direction in plan (x, z) is (cos r, -sin r), so r = -atan2(dz, dx).
    const rotation = quarter(-Math.atan2(b[1] - a[1], b[0] - a[0]));
    const area = areaAt(rotation);
    if (area < best.area - 1e-12 || (Math.abs(area - best.area) <= 1e-12 && Math.abs(rotation) < Math.abs(best.rotation))) {
      best = { rotation, area };
    }
  }
  return best.area < square * (1 - tolerance) ? best.rotation : 0;
}

/** An angle brought into (-π/4, π/4] by quarter turns. */
function quarter(angle) {
  const q = Math.PI / 2;
  let a = angle - q * Math.round(angle / q);
  if (a <= -Math.PI / 4 + 1e-12) {
    a += q;
  }
  return Math.abs(a) < 1e-12 ? 0 : a;
}

/** The box around `points` (`[[x, y, z]]`, scene) in the frame turned `rotation`: `{ min, max }` in that frame. */
export function extentIn(points, rotation) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    const q = rotation ? toLocal(p, rotation) : p;
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], q[i]);
      max[i] = Math.max(max[i], q[i]);
    }
  }
  return { min, max };
}

/**
 * The box around `points` (`[[x, y, z]]`, scene) for `orient`: "auto" turns it to the points' own heading in plan
 * (planHeading), a number is that rotation in radians, anything else (or 0) is the world-axis box. `{ min, max,
 * rotation }`, min and max in the box's frame; null with no points.
 */
export function orientedExtent(points, orient = 0) {
  if (points.length === 0) {
    return null;
  }
  const rotation = orient === "auto" ? planHeading(points) : Number.isFinite(orient) ? orient : 0;
  return { ...extentIn(points, rotation), rotation };
}

/** Preset directions. d·p <= s keeps the lower side. */
export const AXES = {
  plan: [0, 1, 0],
};

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function unit(v) {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (!(length > 1e-9)) {
    throw new Error("a cut needs a direction");
  }
  return v.map((c) => c / length);
}

/**
 * The offsets a cut along `direction` can sweep over the model's box
 * ({min:[x,y,z], max:[x,y,z]}): { min, max }, with a small margin either side
 * so the ends show the whole model and nothing. Any direction, so the corners
 * are all eight of the box's.
 */
export function range(direction, box) {
  const d = unit(direction);
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of [box.min[0], box.max[0]]) {
    for (const y of [box.min[1], box.max[1]]) {
      for (const z of [box.min[2], box.max[2]]) {
        const s = dot(d, [x, y, z]);
        lo = Math.min(lo, s);
        hi = Math.max(hi, s);
      }
    }
  }
  const margin = Math.max((hi - lo) * 0.01, 0.01);
  return { min: lo - margin, max: hi + margin };
}

/**
 * The cut through a clicked face: direction and offset. `normal` is the face's
 * normal in scene space, `point` where the click hit it, `view` the ray's
 * direction (camera toward the model). The normal is turned to face the viewer
 * whichever way the file wound the face, so the cut always removes the side
 * the viewer is on.
 */
export function fromFace(normal, point, view) {
  let d = unit(normal);
  if (dot(d, view) > 0) {
    d = d.map((c) => -c);
  }
  return { direction: d.map((c) => c + 0), offset: dot(d, point) };
}

/**
 * The THREE.Plane for a cut, as { normal: [x, y, z], constant }. A THREE.Plane
 * keeps normal·p + constant >= 0, so d·p <= s is normal = -d, constant = s.
 * `flipped` keeps the other side.
 */
export function plane(direction, offset, flipped = false) {
  const d = unit(direction);
  const sign = flipped ? 1 : -1;
  return {
    normal: d.map((c) => sign * c + 0),
    constant: -sign * offset + 0,
  };
}

/** Whether a scene point is kept (drawn) by a plane from `plane`. */
export function keeps({ normal, constant }, point) {
  return dot(normal, point) + constant >= 0;
}

/**
 * Dragging the cut: where along the cut's axis the mouse ray passes closest.
 * The axis is the line through `origin` along `direction` (unit), the ray
 * starts at `rayOrigin` going `rayDirection` (unit). Returns the OFFSET (d·p)
 * of that closest point, or null when the ray runs (nearly) along the axis -
 * looking straight down on a plan cut - and the caller falls back to the
 * mouse's vertical movement.
 */
export function offsetAlongAxis(origin, direction, rayOrigin, rayDirection) {
  const d = unit(direction);
  const r = unit(rayDirection);
  const w = [origin[0] - rayOrigin[0], origin[1] - rayOrigin[1], origin[2] - rayOrigin[2]];
  const b = dot(d, r);
  const denominator = 1 - b * b;
  if (denominator < 0.02) {
    return null;
  }
  // Closest points between two lines: origin + t d and rayOrigin + u r.
  const t = (b * dot(r, w) - dot(d, w)) / denominator;
  return dot(d, origin) + t;
}

/** A plane fitted to a scan's points snaps to level or plumb within this (radians): scanner noise tilts it a few degrees. */
export const SNAP = (8 * Math.PI) / 180;

/**
 * The eigenvalues and eigenvectors of a symmetric 3×3 matrix (rows), by
 * Jacobi rotations: `[{ value, vector }]`, the smallest value first.
 */
function eigen(m) {
  const a = m.map((row) => [...row]);
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 32; sweep++) {
    const off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2;
    if (off < 1e-30) {
      break;
    }
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-300) {
        continue;
      }
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p];
        const akq = a[k][q];
        a[k][p] = c * akp - s * akq;
        a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k];
        const aqk = a[q][k];
        a[p][k] = c * apk - s * aqk;
        a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p];
        const vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq;
        v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  return [0, 1, 2]
    .map((i) => ({ value: a[i][i], vector: [v[0][i], v[1][i], v[2][i]] }))
    .sort((x, y) => x.value - y.value);
}

/**
 * The plane through a scan's points around a click (`points`: [[x, y, z]] in
 * scene space): its unit normal, or null when they do not lie on a surface - too
 * few, or as thick as they are wide (a corner, a bush, noise). Least squares: the
 * normal is the direction the points spread least in.
 */
export function fitPlane(points) {
  if (points.length < 8) {
    return null;
  }
  const c = [0, 0, 0];
  for (const p of points) {
    c[0] += p[0];
    c[1] += p[1];
    c[2] += p[2];
  }
  c[0] /= points.length;
  c[1] /= points.length;
  c[2] /= points.length;
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) {
    const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        m[i][j] += d[i] * d[j];
      }
    }
  }
  const [least, middle] = eigen(m);
  // Flat: the thinnest spread well under the next. A line of points (one edge) has two small ones.
  if (!(middle.value > 0) || least.value / middle.value > 0.2) {
    return null;
  }
  return unit(least.vector);
}

/**
 * The normal of the cut through a clicked point of a scan, which has no faces:
 * the plane fitted to the points around it (`fitted`, from fitPlane, or null),
 * snapped level or plumb within SNAP so a floor gives a plan cut and a wall a
 * vertical one. Without a fit, a vertical cut square to the line of sight
 * (`view`, camera toward the point), or a plan cut when looking (nearly) down.
 * Scene Y is up.
 */
export function cloudNormal(fitted, view) {
  let n = fitted;
  if (!n) {
    const v = unit(view);
    if (Math.abs(v[1]) > Math.cos(Math.PI / 4)) {
      return [0, 1, 0];
    }
    n = [v[0], 0, v[2]];
  }
  n = unit(n);
  if (Math.abs(n[1]) > Math.cos(SNAP)) {
    return [0, 1, 0];
  }
  if (Math.abs(n[1]) < Math.sin(SNAP)) {
    return unit([n[0], 0, n[2]]);
  }
  return n;
}
