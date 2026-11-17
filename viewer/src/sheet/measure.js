/**
 * Mät yta (user, 2026-11-16): an element's surface measured face by face, so
 * that what a quantity in it (BIP.Area) means can be seen - "the area of the
 * cladding, but only the side towards the outside".
 *
 * An element's triangles (viewer.js trianglesOfGuids: nine numbers each, the
 * scene's metres, Y up) are gathered into its plane faces: triangles that lie
 * in one plane and face one way. A face is what a click picks, what is lit,
 * and what is summed. Pure: no DOM, no three.
 */

/** Two normals are one direction within this angle (a face's triangles are not all exactly flat). */
const PLANE_ANGLE = 2;
/** Two planes are one within this distance, in metres. */
const PLANE_GAP = 0.005;
/** "The same way" (Alla ytor åt samma håll), within this angle. */
export const SAME_WAY = 10;
/** A candidate explains a quantity within this share of it. */
const CLOSE = 0.03;

const cosOf = (degrees) => Math.cos((degrees * Math.PI) / 180);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The plane faces of `triangles`: `[{ id, normal, offset, area, triangles }]`,
 * the largest first. `normal` is a unit vector, `offset` the plane's distance
 * along it (normal · point), `area` in m², `triangles` the indexes of its
 * triangles. A triangle of no area is in none.
 */
export function planeFaces(triangles) {
  const faces = [];
  const sameNormal = cosOf(PLANE_ANGLE);
  const count = Math.floor(triangles.length / 9);
  for (let t = 0; t < count; t++) {
    const o = t * 9;
    const ax = triangles[o + 3] - triangles[o];
    const ay = triangles[o + 4] - triangles[o + 1];
    const az = triangles[o + 5] - triangles[o + 2];
    const bx = triangles[o + 6] - triangles[o];
    const by = triangles[o + 7] - triangles[o + 1];
    const bz = triangles[o + 8] - triangles[o + 2];
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    const length = Math.hypot(cx, cy, cz);
    if (length < 1e-12) {
      continue;
    }
    const normal = [cx / length, cy / length, cz / length];
    const offset = dot(normal, [triangles[o], triangles[o + 1], triangles[o + 2]]);
    const area = length / 2;
    let face = faces.find((f) => dot(f.normal, normal) >= sameNormal && Math.abs(f.offset - offset) <= PLANE_GAP);
    if (!face) {
      face = { id: faces.length, normal, offset, area: 0, triangles: [] };
      faces.push(face);
    }
    face.area += area;
    face.triangles.push(t);
  }
  faces.sort((a, b) => b.area - a.area);
  faces.forEach((face, i) => {
    face.id = i;
  });
  return faces;
}

/**
 * The face a click at `point` hit (`normal`, the hit's, either way round): the
 * one whose plane the point is in and that faces as the hit does - else the
 * nearest plane that faces so. Null where none faces so.
 */
export function faceAt(faces, point, normal) {
  const near = cosOf(25);
  let best = null;
  let bestGap = Infinity;
  for (const face of faces) {
    if (Math.abs(dot(face.normal, normal)) < near) {
      continue;
    }
    const gap = Math.abs(dot(face.normal, point) - face.offset);
    if (gap < bestGap) {
      best = face;
      bestGap = gap;
    }
  }
  return best;
}

/** The faces that face as `face` does, within `degrees`: its front at every depth (an utstick's too). */
export function sameWay(faces, face, degrees = SAME_WAY) {
  const limit = cosOf(degrees);
  return faces.filter((f) => dot(f.normal, face.normal) >= limit);
}

/**
 * Every face that faces as ANY of `chosen` does (user, 2026-11-17: two faces
 * marked, two ways - the front and an utstick's side - and each way's faces at
 * every depth). In the order of `faces`, each once.
 */
export function sameWays(faces, chosen, degrees = SAME_WAY) {
  const limit = cosOf(degrees);
  return faces.filter((f) => chosen.some((c) => dot(f.normal, c.normal) >= limit));
}

/** The area of `faces`, in m². */
export const areaOf = (faces) => faces.reduce((sum, f) => sum + f.area, 0);

/** The triangles of `faces`, out of all of `triangles`, as one Float32Array: what is lit. */
export function trianglesOf(triangles, faces) {
  const out = new Float32Array(faces.reduce((sum, f) => sum + f.triangles.length, 0) * 9);
  let at = 0;
  for (const face of faces) {
    for (const t of face.triangles) {
      out.set(triangles.subarray(t * 9, t * 9 + 9), at);
      at += 9;
    }
  }
  return out;
}

/**
 * Which way a face faces, said for a person: up, down, or - a wall's side -
 * its bearing in the plan, in whole degrees (0 along the model's x, counting
 * towards its north, which is the scene's -z: the IFC's y).
 */
export function wayOf(normal, t = (sv) => sv) {
  if (normal[1] > 0.9) {
    return t("uppåt", "up");
  }
  if (normal[1] < -0.9) {
    return t("nedåt", "down");
  }
  const bearing = Math.round(((Math.atan2(-normal[2], normal[0]) * 180) / Math.PI + 360) % 360);
  const tilt = Math.abs(normal[1]) > 0.17 ? t(", lutande", ", sloping") : "";
  return t(`mot ${bearing}°${tilt}`, `towards ${bearing}°${tilt}`);
}

/**
 * The ways an element's surface can be summed, to hold a quantity (BIP.Area)
 * up against: all of it, its largest face, half of all (one side of a thin
 * thing), and each direction it faces, all its faces that way together.
 * `[{ kind, label, area, faces }]` (`faces`: ids), the largest first.
 */
export function candidates(faces, t = (sv) => sv) {
  const out = [];
  if (faces.length === 0) {
    return out;
  }
  const all = areaOf(faces);
  out.push({ kind: "all", label: t("hela ytan, alla sidor", "the whole surface, every side"), area: all, faces: faces.map((f) => f.id) });
  out.push({ kind: "half", label: t("halva ytan (en sida av något tunt)", "half the surface (one side of something thin)"), area: all / 2, faces: [] });
  out.push({ kind: "largest", label: t(`största enskilda ytan (${wayOf(faces[0].normal, t)})`, `the largest single face (${wayOf(faces[0].normal, t)})`), area: faces[0].area, faces: [faces[0].id] });
  // Every way the element faces: its faces gathered by direction, the largest way first.
  const taken = new Set();
  for (const face of faces) {
    if (taken.has(face.id)) {
      continue;
    }
    const way = sameWay(faces, face).filter((f) => !taken.has(f.id));
    for (const f of way) {
      taken.add(f.id);
    }
    out.push({ kind: "way", label: t(`alla ytor ${wayOf(face.normal, t)}`, `every face ${wayOf(face.normal, t)}`), area: areaOf(way), faces: way.map((f) => f.id) });
  }
  // The four ways a wall's sides go (not up, not down), together: a column's or a cladding's girth.
  const sides = faces.filter((f) => Math.abs(f.normal[1]) < 0.17);
  if (sides.length > 0 && sides.length < faces.length) {
    out.push({ kind: "sides", label: t("alla stående sidor (utan topp och botten)", "every standing side (no top or bottom)"), area: areaOf(sides), faces: sides.map((f) => f.id) });
  }
  return out.sort((a, b) => b.area - a.area);
}

/**
 * The candidates that hold `quantity` within 3 %, the nearest first:
 * `[{ ...candidate, off }]`, `off` the share it is off by (-0.004 is 0.4 % under).
 */
export function explain(list, quantity) {
  if (!(quantity > 0)) {
    return [];
  }
  return list
    .map((c) => ({ ...c, off: (c.area - quantity) / quantity }))
    .filter((c) => Math.abs(c.off) <= CLOSE)
    .sort((a, b) => Math.abs(a.off) - Math.abs(b.off));
}
