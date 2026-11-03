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

export function boxPlanes(box, margin = 0) {
  const planes = [];
  for (let axis = 0; axis < 3; axis++) {
    const low = [0, 0, 0];
    low[axis] = 1;
    planes.push({ normal: low, constant: -(box.min[axis] - margin) });
    const high = [0, 0, 0];
    high[axis] = -1;
    planes.push({ normal: high, constant: box.max[axis] + margin });
  }
  return planes;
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
