/**
 * IfcGrid, the way the standard means it: every IfcGridAxis of every grid as a
 * line (or an arc) in the place the grid's ObjectPlacement gives it, with its
 * AxisTag. Fragments' importer does not draw them: an axis is a curve and has no
 * triangles (its own GridReader, 3.4.8, keeps only point-list axes, ignores
 * SameSense and IfcIndexedPolyCurve arcs, and goes through its own placement
 * code rather than web-ifc's; BESLUT 32). This module reads them from web-ifc
 * while the conversion worker has the model open, beside the annotations
 * (src/annotations.js, src/engine/convert.js), and gives back plain data.
 *
 * WHAT THE SCHEMA SAYS, and what is done with it (IFC2X3, IFC4, IFC4X3_ADD2;
 * checked against IfcOpenShell 0.8.5's compiled schemas and WHERE rules):
 *
 * - The geometry is the AXES' (IfcGridAxis.AxisCurve, a curve in the xy-plane of
 *   the grid's own coordinate system: WR1 `AxisCurve.Dim = 2`), placed by the
 *   grid's ObjectPlacement. The grid's Representation (FootPrint /
 *   GeometricCurveSet), when there is one, repeats the same curves and is NOT read.
 * - Attributes are read by NAME (web-ifc's schema-typed lines), never by position:
 *   IFC2X3's IfcGrid has 10, IFC4's 11 (PredefinedType), IFC4X3's sits under
 *   IfcPositioningElement.
 * - The placement is REQUIRED (IFC2X3 IfcGrid.WR41, IFC4 IfcGrid.HasPlacement,
 *   IFC4X3 IfcPositioningElement.HasPlacement). A grid without one is invalid and
 *   is REFUSED, listed in `refused`, never drawn at the origin.
 * - Only IfcLocalPlacement is followed, up its PlacementRelTo chain, through
 *   web-ifc's own GetWorldTransformMatrix: the very transform web-ifc places the
 *   model's geometry and the annotations with, so grid and model stay together. A
 *   chain holding an IfcGridPlacement (a placement on another grid's
 *   intersection) or an IfcLinearPlacement (IFC4X3, along an alignment) is refused.
 * - SameSense `.F.`: the axis runs against its curve, so its points are reversed
 *   (start and end swap; the line drawn is the same).
 * - AxisCurve types read: IfcPolyline, IfcIndexedPolyCurve (IFC4+; its IfcLineIndex
 *   and IfcArcIndex segments), IfcTrimmedCurve of an IfcLine or IfcCircle (by
 *   parameter or by point, as MasterRepresentation prefers; SenseAgreement),
 *   IfcCircle (a whole ring), IfcCompositeCurve (its segments' SameSense),
 *   IfcOffsetCurve2D (positive Distance to the left of its basis), and IfcLine.
 *   Anything else (B-splines, ellipses, 3D offset curves) is refused per axis.
 * - IfcLine is UNBOUNDED: it has a point and a direction and no ends. It is drawn
 *   over the span of the grid's OTHER axes, projected on it, and a tenth of that
 *   span further at each end (Revit-style overhang), marked `bounded: false`. A
 *   grid whose axes are all IfcLine has nothing to span them by: those are refused.
 * - The length unit (SI prefix or conversion-based) and the plane angle unit are
 *   the file's IfcUnitAssignment, as for the annotations (annotations.units).
 * - IfcMapConversion is NOT applied, as it is not to the model's geometry: web-ifc
 *   does not apply it either. It is passed on in `mapConversion` for whoever wants
 *   map coordinates.
 * - The representation context's WorldCoordinateSystem and TrueNorth are not
 *   applied: an axis curve is no representation item, and web-ifc's placement of
 *   the geometry ignores them too.
 * - Containment (IfcRelContainedInSpatialStructure) only says which storey a grid
 *   belongs to (`container`); its position is the placement's.
 *
 * Output: `{ grids, refused, coordination, mapConversion, schema }`, each grid
 * `{ id, guid, name, predefinedType, container, elevation, axes }` and each axis
 * `{ id, tag, list: "U"|"V"|"W", sameSense, curve, bounded, points }`, `points`
 * [x, y, z] in the model's WORLD frame: metres, Z up, before the viewer's scene
 * transform (gridsToViewer applies that: Y up and `coordination`, web-ifc's
 * coordination matrix the geometry was moved by). Pure apart from the web-ifc
 * API it is handed: test/grids.test.mjs runs it in Node, tools/grids.mjs prints it.
 */

import { apply, dashPattern, dashed, multiply, units, viewerFrame } from "./annotations.js";

/** Segments of a full circle, at the least. */
const CIRCLE_SEGMENTS = 64;
/** At most this far, in metres, between an arc and its chords (review N1: 64 a circle sagged 1.8 cm at r 15 m). */
export const ARC_SAG_M = 0.002;
/** The most segments one arc is cut into. */
const MAX_ARC_SEGMENTS = 4096;
/** How far an unbounded IfcLine runs past the span of the grid's other axes, as a share of it. */
export const LINE_OVERHANG = 0.1;

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const normalise = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};
const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];

/** An IfcAxis2Placement2D/3D as a matrix (file units). */
function axisMatrix(location, axis, refDirection) {
  const z = normalise(axis ?? [0, 0, 1]);
  let x = refDirection ?? [1, 0, 0];
  const d = x[0] * z[0] + x[1] * z[1] + x[2] * z[2];
  x = normalise([x[0] - d * z[0], x[1] - d * z[1], x[2] - d * z[2]]);
  const y = cross(z, x);
  const [px, py, pz] = location ?? [0, 0, 0];
  return [...x, 0, ...y, 0, ...z, 0, px, py, pz, 1];
}

/** The inverse of a rigid matrix (rotation and move). */
function invertRigid(m) {
  const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
  const t = apply(r, [m[12], m[13], m[14]]);
  r[12] = -t[0];
  r[13] = -t[1];
  r[14] = -t[2];
  return r;
}

/** A boolean as web-ifc gives one: true, false, or { value: true | "T" | ".T." }. */
export function bool(v, fallback = true) {
  const value = typeof v === "object" && v !== null ? v.value : v;
  if (value === true || value === "T" || value === ".T.") {
    return true;
  }
  if (value === false || value === "F" || value === ".F.") {
    return false;
  }
  return fallback;
}

/** Reads the grids of an open web-ifc model. See the module comment. */
export function readGrids(api, modelID, W) {
  const out = { schema: null, grids: [], refused: [], coordination: [...IDENTITY], mapConversion: null };
  try {
    out.schema = api.GetModelSchema?.(modelID) ?? null;
  } catch {
    // An older web-ifc: the schema is only for the record.
  }
  const ids = api.GetLineIDsWithType(modelID, W.IFCGRID);
  if (ids.size() === 0) {
    return out;
  }
  const lines = new Map();
  const get = (h) => {
    const id = typeof h === "number" ? h : h?.value;
    if (typeof id !== "number") {
      return null;
    }
    let line = lines.get(id);
    if (line === undefined) {
      line = api.GetLine(modelID, id, false) ?? null;
      lines.set(id, line);
    }
    return line;
  };
  const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
  const num = (v) => (typeof v === "object" && v !== null ? Number(v.value ?? v._representationValue ?? v._internalValue) : Number(v));
  const isRef = (v) => typeof v === "object" && v !== null && v.type === 5 && typeof v.value === "number";
  const typeName = (type) => {
    try {
      return api.GetNameFromTypeCode ? api.GetNameFromTypeCode(type) : String(type);
    } catch {
      return String(type);
    }
  };
  const point = (h) => {
    const c = list(get(h)?.Coordinates).map(num);
    return [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0];
  };
  const direction = (h) => {
    const d = get(h);
    if (!d) {
      return null;
    }
    const c = list(d.DirectionRatios).map(num);
    return [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0];
  };
  const placement = (h) => {
    const p = get(h);
    if (!p) {
      return IDENTITY;
    }
    return axisMatrix(point(p.Location), p.Axis ? direction(p.Axis) : null, p.RefDirection ? direction(p.RefDirection) : null);
  };

  const { length: scale, angle } = units(api, modelID, W, get, list, num);
  out.coordination = [...api.GetCoordinationMatrix(modelID)];

  if (typeof W.IFCMAPCONVERSION === "number") {
    const maps = api.GetLineIDsWithType(modelID, W.IFCMAPCONVERSION);
    if (maps.size() > 0) {
      const m = get(maps.get(0));
      out.mapConversion = {
        eastings: num(m.Eastings), northings: num(m.Northings), orthogonalHeight: num(m.OrthogonalHeight),
        xAxisAbscissa: m.XAxisAbscissa == null ? null : num(m.XAxisAbscissa),
        xAxisOrdinate: m.XAxisOrdinate == null ? null : num(m.XAxisOrdinate),
        scale: m.Scale == null ? null : num(m.Scale),
      };
    }
  }

  // The structure each grid is contained in: which storey it belongs to, not where it is.
  const containerOf = new Map();
  const rels = api.GetLineIDsWithType(modelID, W.IFCRELCONTAINEDINSPATIALSTRUCTURE);
  for (let r = 0; r < rels.size(); r++) {
    const rel = get(rels.get(r));
    const structure = get(rel?.RelatingStructure);
    for (const e of list(rel?.RelatedElements)) {
      if (typeof e?.value === "number" && structure) {
        containerOf.set(e.value, structure);
      }
    }
  }

  // ------------------------------------------------------------------ curves

  /** A curve as a run of [x, y, z] (file units, the grid's frame), or { line } for an IfcLine, or { refuse }. */
  function curve(h, depth = 0) {
    const c = get(h);
    if (!c) {
      return { refuse: "AxisCurve missing" };
    }
    if (depth > 8) {
      return { refuse: "curve nested too deep" };
    }
    switch (c.type) {
      case W.IFCPOLYLINE:
        return { points: list(c.Points).map(point), type: "IfcPolyline" };
      case W.IFCINDEXEDPOLYCURVE:
        return { points: indexed(c), type: "IfcIndexedPolyCurve" };
      case W.IFCTRIMMEDCURVE:
        return trimmed(c);
      case W.IFCCIRCLE:
        return { points: arc(c, 0, 2 * Math.PI, true), type: "IfcCircle" };
      case W.IFCLINE:
        return { line: lineOf(c), type: "IfcLine" };
      case W.IFCCOMPOSITECURVE: {
        const pts = [];
        for (const s of list(c.Segments)) {
          const seg = get(s);
          // IFC4X3's IfcCurveSegment places a stretch of its parent (Placement, SegmentStart, SegmentLength):
          // its ParentCurve alone is not the segment, so it is refused rather than drawn wrong (review N5).
          if (seg && seg.type !== W.IFCCOMPOSITECURVESEGMENT && seg.type !== W.IFCREPARAMETRISEDCOMPOSITECURVESEGMENT) {
            return { refuse: `IfcCompositeCurve whose segment is an ${typeName(seg.type)} is not read` };
          }
          const part = curve(seg?.ParentCurve, depth + 1);
          if (!part.points) {
            return { refuse: `IfcCompositeCurve segment: ${part.refuse ?? "unbounded IfcLine"}` };
          }
          const run = bool(seg?.SameSense) ? part.points : [...part.points].reverse();
          pts.push(...(pts.length > 0 ? run.slice(1) : run));
        }
        return { points: pts, type: "IfcCompositeCurve" };
      }
      case W.IFCOFFSETCURVE2D: {
        // Offset by Distance to the LEFT of the basis's direction (a negative one to the right).
        const base = curve(c.BasisCurve, depth + 1);
        if (!base.points) {
          return { refuse: `IfcOffsetCurve2D of ${base.refuse ?? "an unbounded IfcLine"}` };
        }
        return { points: offset2D(base.points, num(c.Distance)), type: `IfcOffsetCurve2D(${base.type})` };
      }
      default:
        return { refuse: `AxisCurve type ${typeName(c.type)} is not read` };
    }
  }

  /** A 2D run moved `d` to its left: each segment along its left normal, the corners mitred. */
  function offset2D(pts, d) {
    if (!(Math.abs(d) > 0) || pts.length < 2) {
      return pts;
    }
    const left = (a, b) => {
      const n = normalise([-(b[1] - a[1]), b[0] - a[0], 0]);
      return [n[0], n[1]];
    };
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const before = i > 0 ? left(pts[i - 1], pts[i]) : null;
      const after = i < pts.length - 1 ? left(pts[i], pts[i + 1]) : null;
      let n = before && after ? [before[0] + after[0], before[1] + after[1]] : (before ?? after);
      const l = Math.hypot(n[0], n[1]);
      // The mitre: along the corner's bisector, longer by 1 / cos of half the turn.
      const reach = before && after && l > 1e-9 ? 2 / (l * l) : 1;
      n = l > 1e-9 ? n : (after ?? before);
      const scale = before && after && l > 1e-9 ? reach : 1;
      out.push([pts[i][0] + n[0] * d * scale, pts[i][1] + n[1] * d * scale, pts[i][2] ?? 0]);
    }
    return out;
  }

  // web-ifc gives a segment as { value: [indices] }; only its class tells an arc from a line.
  const ARC_INDEX = [W.IFC4?.IfcArcIndex, W.IFC4X3?.IfcArcIndex].filter((x) => typeof x === "function");

  function indexed(c) {
    const coords = list(get(c.Points)?.CoordList).map((row) => {
      const v = list(row).map(num);
      return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
    });
    const segments = list(c.Segments);
    if (segments.length === 0) {
      return coords;
    }
    const pts = [];
    for (const s of segments) {
      const at = list(s?.value ?? s).map((i) => coords[num(i) - 1]).filter(Boolean);
      const isArc = ARC_INDEX.some((Arc) => s instanceof Arc) || s?.constructor?.name === "IfcArcIndex";
      const run = isArc && at.length === 3 ? threePointArc(...at) : at;
      pts.push(...(pts.length > 0 ? run.slice(1) : run));
    }
    return pts;
  }

  function threePointArc(a, b, c) {
    const [ax, ay] = a;
    const [bx, by] = b;
    const [cx, cy] = c;
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(d) < 1e-12) {
      return [a, c];
    }
    const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
    const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
    const r = Math.hypot(ax - ux, ay - uy);
    const ta = Math.atan2(ay - uy, ax - ux);
    const norm = (t) => ((t - ta) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    const tb = norm(Math.atan2(by - uy, bx - ux));
    const tc = norm(Math.atan2(cy - uy, cx - ux));
    const sweep = tb < tc ? tc : tc - 2 * Math.PI;
    const n = segmentsFor(r, sweep);
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = ta + (sweep * i) / n;
      pts.push([ux + r * Math.cos(t), uy + r * Math.sin(t), a[2] ?? 0]);
    }
    pts[0] = a;
    pts[n] = c;
    return pts;
  }

  /** How many chords an arc of radius `r` (file units) over `sweep` radians needs: ARC_SAG_M at most, 64 a circle at least. */
  function segmentsFor(r, sweep) {
    const tol = ARC_SAG_M / scale;
    const step = r > tol ? 2 * Math.acos(1 - tol / r) : Math.PI / 2;
    const n = Math.max(Math.ceil((CIRCLE_SEGMENTS * Math.abs(sweep)) / (2 * Math.PI)), Math.ceil(Math.abs(sweep) / step));
    return Math.min(MAX_ARC_SEGMENTS, Math.max(2, n));
  }

  /** Points on a circle from angle `from` to `to` (radians), counter-clockwise when `ccw`. */
  function arc(circle, from, to, ccw) {
    const m = placement(circle.Position);
    const r = num(circle.Radius);
    let sweep = ccw ? to - from : from - to;
    sweep = ((sweep % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    if (sweep < 1e-12) {
      sweep = 2 * Math.PI;
    }
    const n = segmentsFor(r, sweep);
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = from + ((ccw ? 1 : -1) * sweep * i) / n;
      pts.push(apply(m, [r * Math.cos(a), r * Math.sin(a), 0]));
    }
    return pts;
  }

  /** An IfcLine as { point, direction }: C(u) = Pnt + u * Dir, Dir an IfcVector with its magnitude. */
  function lineOf(c) {
    const v = get(c.Dir);
    const d = normalise(direction(v?.Orientation) ?? [1, 0, 0]);
    const magnitude = num(v?.Magnitude ?? 1);
    return { point: point(c.Pnt), direction: d.map((x) => x * (Number.isFinite(magnitude) ? magnitude : 1)) };
  }

  /** A trim: its point and its parameter, either may be null. */
  function trim(values) {
    const found = { point: null, parameter: null };
    for (const v of list(values)) {
      const line = isRef(v) ? get(v) : null;
      if (line?.type === W.IFCCARTESIANPOINT) {
        found.point = point(v);
      } else if (v && typeof v === "object" && typeof v.value === "number") {
        found.parameter = v.value;
      } else if (typeof v === "number") {
        found.parameter = v;
      }
    }
    return found;
  }

  function trimmed(c) {
    const basis = get(c.BasisCurve);
    const a = trim(c.Trim1);
    const b = trim(c.Trim2);
    const sense = bool(c.SenseAgreement);
    const prefer = String(c.MasterRepresentation?.value ?? "UNSPECIFIED");
    // Which trims to go by: the preferred kind where both trims have it, else whichever both have.
    const byPoint = a.point && b.point;
    const byParameter = a.parameter !== null && b.parameter !== null;
    const usePoint = byPoint && (prefer === "CARTESIAN" || !byParameter);
    if (basis?.type === W.IFCLINE) {
      if (usePoint) {
        return { points: [a.point, b.point], type: "IfcTrimmedCurve(IfcLine)" };
      }
      if (byParameter) {
        const { point: p, direction: d } = lineOf(basis);
        const at = (t) => p.map((x, i) => x + d[i] * t);
        return { points: [at(a.parameter), at(b.parameter)], type: "IfcTrimmedCurve(IfcLine)" };
      }
      return { refuse: "IfcTrimmedCurve on IfcLine without two matching trims" };
    }
    if (basis?.type === W.IFCCIRCLE) {
      let from;
      let to;
      if (usePoint) {
        const inv = invertRigid(placement(basis.Position));
        const angleOf = (p) => {
          const [x, y] = apply(inv, p);
          return Math.atan2(y, x);
        };
        from = angleOf(a.point);
        to = angleOf(b.point);
      } else if (byParameter) {
        from = a.parameter * angle;
        to = b.parameter * angle;
      } else {
        return { refuse: "IfcTrimmedCurve on IfcCircle without two matching trims" };
      }
      // The trimmed curve runs from Trim1 to Trim2: along the circle when SenseAgreement, against it when not.
      return { points: arc(basis, from, to, sense), type: "IfcTrimmedCurve(IfcCircle)" };
    }
    return { refuse: `IfcTrimmedCurve on ${basis ? typeName(basis.type) : "nothing"} is not read` };
  }

  // -------------------------------------------------------------- placement

  /** Why a placement chain cannot be followed, or null when it can. */
  function placementProblem(h) {
    let p = get(h);
    let depth = 0;
    while (p) {
      if (p.type !== W.IFCLOCALPLACEMENT) {
        return `placement chain holds ${typeName(p.type)}, which is not followed`;
      }
      if (!p.RelativePlacement) {
        return "IfcLocalPlacement without RelativePlacement";
      }
      if (++depth > 64) {
        return "placement chain loops";
      }
      p = p.PlacementRelTo ? get(p.PlacementRelTo) : null;
    }
    return null;
  }

  // -------------------------------------------------------------- one by one

  const round = (v) => Math.round(v * 1e6) / 1e6;
  for (let i = 0; i < ids.size(); i++) {
    const id = ids.get(i);
    const grid = get(id);
    if (!grid) {
      continue;
    }
    const name = grid.Name?.value ?? "";
    if (!grid.ObjectPlacement) {
      out.refused.push({ id, name, reason: "IfcGrid has no ObjectPlacement (required by the schema: WR41 / HasPlacement)" });
      continue;
    }
    const problem = placementProblem(grid.ObjectPlacement);
    if (problem) {
      out.refused.push({ id, name, reason: problem });
      continue;
    }
    // File units, the grid's frame -> world metres, Z up.
    const world = api.GetWorldTransformMatrix(modelID, grid.ObjectPlacement.value);
    const toWorld = multiply([scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, 1], world);
    const structure = containerOf.get(id) ?? null;
    const entry = {
      id,
      guid: grid.GlobalId?.value ?? null,
      name,
      predefinedType: grid.PredefinedType?.value ?? null,
      container: structure ? { id: structure.expressID, type: typeName(structure.type), name: structure.Name?.value ?? "" } : null,
      elevation: round(apply(toWorld, [0, 0, 0])[2]),
      axes: [],
    };
    const read = [];
    for (const [key, which] of [["UAxes", "U"], ["VAxes", "V"], ["WAxes", "W"]]) {
      for (const h of list(grid[key])) {
        const axis = get(h);
        if (!axis) {
          continue;
        }
        const tag = axis.AxisTag?.value ?? null;
        const sameSense = bool(axis.SameSense);
        const c = curve(axis.AxisCurve);
        if (c.refuse) {
          out.refused.push({ id: axis.expressID, grid: id, tag, list: which, reason: c.refuse });
          continue;
        }
        read.push({ axis, tag, which, sameSense, c });
      }
    }
    // An unbounded IfcLine runs over the span of the grid's bounded axes, projected on it.
    const bounded = read.filter((r) => r.c.points).flatMap((r) => r.c.points);
    for (const r of read) {
      let { points } = r.c;
      if (r.c.line) {
        if (bounded.length === 0) {
          out.refused.push({ id: r.axis.expressID, grid: id, tag: r.tag, list: r.which, reason: "unbounded IfcLine with no bounded axis in its grid to span it by" });
          continue;
        }
        const { point: p, direction: d } = r.c.line;
        const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1;
        let lo = Infinity;
        let hi = -Infinity;
        for (const q of bounded) {
          const t = ((q[0] - p[0]) * d[0] + (q[1] - p[1]) * d[1] + (q[2] - p[2]) * d[2]) / dd;
          lo = Math.min(lo, t);
          hi = Math.max(hi, t);
        }
        const pad = (hi - lo) * LINE_OVERHANG;
        const at = (t) => p.map((x, k) => x + d[k] * t);
        points = [at(lo - pad), at(hi + pad)];
      }
      if (!points || points.length < 2) {
        out.refused.push({ id: r.axis.expressID, grid: id, tag: r.tag, list: r.which, reason: "AxisCurve has fewer than two points" });
        continue;
      }
      const run = r.sameSense ? points : [...points].reverse();
      entry.axes.push({
        id: r.axis.expressID,
        tag: r.tag,
        list: r.which,
        sameSense: r.sameSense,
        curve: r.c.type,
        bounded: !r.c.line,
        points: run.map((q) => apply(toWorld, q).map(round)),
      });
    }
    out.grids.push(entry);
  }
  return out;
}

/**
 * The colour grids are drawn in: one teal that reads on the light and the dark
 * background alike (black would be inverted by the theme, inkOf, and be lost on a
 * light canvas; blue is the selection's). Not a file colour: IfcGridAxis has none.
 */
export const GRID_COLOUR = [0.0, 0.56, 0.58];
/** The axes' chain line (long dash, gap, short dash, gap), metres in the model. */
export const GRID_DASH = [1.6, 0.3, 0.3, 0.3];

/**
 * The grids in the viewer's frame, as drawAnnotations draws them: one entry per
 * grid with its axes as chain lines and each tag at both ends of its axis, in a
 * circle, lying level (world XY) and reading along world X (`styles[0]` the axes,
 * `styles[1]` the circles). An end that another tagged axis of the grid shares (a
 * radial grid's centre) gets no tag, so they do not pile up there, as long as the
 * axis keeps one at its other end (review N2). `size` is the tag's text height in metres.
 */
export function gridsToViewer(data, { size = 0.6, colour = GRID_COLOUR } = {}) {
  const frame = viewerFrame(1, data?.coordination ?? IDENTITY);
  const out = { annotations: [], styles: [{ colour, width: 0.03 }, { colour, width: 0.025 }], skipped: {}, limited: 0 };
  const pattern = dashPattern([[GRID_DASH[0], GRID_DASH[1]], [GRID_DASH[2], GRID_DASH[3]]], 0.05);
  const radius = size * 0.85;
  for (const grid of data?.grids ?? []) {
    const entry = { id: grid.id, host: grid.id, grid: true, name: grid.name, texts: [], lines: [], strokes: [], fills: [] };
    const axisLines = [];
    const circles = [];
    // How many tagged axes end at each point (1 mm): a shared end is left untagged.
    const endKey = (p) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)},${Math.round(p[2] * 1000)}`;
    const endCount = new Map();
    for (const axis of grid.axes) {
      if (axis.tag) {
        for (const key of new Set([endKey(axis.points[0]), endKey(axis.points[axis.points.length - 1])])) {
          endCount.set(key, (endCount.get(key) ?? 0) + 1);
        }
      }
    }
    for (const axis of grid.axes) {
      // Dashed in the grid's own metres (a rigid move keeps lengths), then into the viewer's frame.
      const segments = dashed(axis.points, pattern);
      for (let k = 0; k < segments.length; k += 3) {
        axisLines.push(...apply(frame, [segments[k], segments[k + 1], segments[k + 2]]));
      }
      if (!axis.tag) {
        continue;
      }
      const ends = [[axis.points[0], axis.points[1]], [axis.points[axis.points.length - 1], axis.points[axis.points.length - 2]]];
      const closed = Math.hypot(...ends[0][0].map((v, i) => v - ends[1][0][i])) < 1e-6;
      let tagged = closed ? ends.slice(0, 1) : ends.filter(([end]) => endCount.get(endKey(end)) < 2);
      if (tagged.length === 0) {
        tagged = ends.slice(0, 1);
      }
      for (const [end, next] of tagged) {
        // The bubble sits just past the end, on the axis's line.
        const out2 = normalise([end[0] - next[0], end[1] - next[1], 0]);
        const centre = [end[0] + out2[0] * radius, end[1] + out2[1] * radius, end[2]];
        for (let s = 0; s < 32; s++) {
          const a0 = (s / 32) * 2 * Math.PI;
          const a1 = ((s + 1) / 32) * 2 * Math.PI;
          circles.push(
            ...apply(frame, [centre[0] + radius * Math.cos(a0), centre[1] + radius * Math.sin(a0), centre[2]]),
            ...apply(frame, [centre[0] + radius * Math.cos(a1), centre[1] + radius * Math.sin(a1), centre[2]]),
          );
        }
        // Level (world XY), reading along world X: right for a level grid, the only kind the schema's 2D axes make
        // once placed without a tilt. Matrix: text frame -> viewer frame.
        const at = apply(frame, centre);
        const xAxis = apply(frame, [1, 0, 0]).map((v, i) => v - apply(frame, [0, 0, 0])[i]);
        const yAxis = apply(frame, [0, 1, 0]).map((v, i) => v - apply(frame, [0, 0, 0])[i]);
        const zAxis = cross(xAxis, yAxis);
        entry.texts.push({
          text: axis.tag,
          matrix: [...xAxis, 0, ...yAxis, 0, ...zAxis, 0, ...at, 1],
          height: size,
          align: "middle-center",
          colour,
          background: null,
          font: null,
          bold: true,
          italic: false,
        });
      }
    }
    entry.strokes.push({ style: 0, lines: axisLines }, { style: 1, lines: circles });
    out.annotations.push(entry);
  }
  return out;
}

// ------------------------------------------------------ a person's own choice

/** Where a person's last on or off of the rail's # is kept (localStorage, per origin), as the "i"'s is. */
export const GRIDS_KEY = "mv-grids";

/** The remembered on (true) or off (false), or null when none was chosen or storage is refused. */
export function rememberedGrids(storage = globalThis.localStorage) {
  try {
    const value = storage?.getItem(GRIDS_KEY);
    return value === "on" ? true : value === "off" ? false : null;
  } catch {
    return null;
  }
}

export function rememberGrids(on, storage = globalThis.localStorage) {
  try {
    storage?.setItem(GRIDS_KEY, on ? "on" : "off");
  } catch {
    // Storage refused (a sandboxed frame, private mode): the choice lasts this page only.
  }
}

// ------------------------------------------------ copies and the fallback

/** Two points the same in plan (x, y), within `tol` metres. */
const samePlan = (a, b, tol) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;

/** Whether grids `a` and `b` are copies: the same tags on the same lists, each axis the same in plan within `tol`. */
function copies(a, b, tol) {
  if (a.axes.length !== b.axes.length) {
    return false;
  }
  const left = [...b.axes];
  for (const axis of a.axes) {
    const at = left.findIndex((other) => other.tag === axis.tag && other.list === axis.list
      && other.points.length === axis.points.length
      && (axis.points.every((p, i) => samePlan(p, other.points[i], tol))
        || axis.points.every((p, i) => samePlan(p, other.points[other.points.length - 1 - i], tol))));
    if (at < 0) {
      return false;
    }
    left.splice(at, 1);
  }
  return true;
}

/**
 * The grids that are copies of each other (Revit writes one per storey): the same
 * tags and the same axes in plan within `tol` metres (1 mm), differing only in
 * elevation. Each set of copies is `{ ids, elevations }`, lowest first; a grid
 * with no copy is a set of one.
 */
export function gridCopies(data, tol = 0.001) {
  const sets = [];
  const grids = [...(data?.grids ?? [])].sort((a, b) => a.elevation - b.elevation);
  for (const grid of grids) {
    const set = sets.find((s) => copies(s.first, grid, tol));
    if (set) {
      set.ids.push(grid.id);
      set.elevations.push(grid.elevation);
    } else {
      sets.push({ first: grid, ids: [grid.id], elevations: [grid.elevation] });
    }
  }
  return sets.map(({ ids, elevations }) => ({ ids, elevations }));
}

/**
 * Of each set of copies, the one to draw: with no cut (`cut` null), the lowest; under a
 * level cut at `cut` (the same frame as `elevations`), the highest the cut leaves on
 * screen: at least `clear` (1 mm) below it, as the cut clips what lies above. A copy
 * just above the cut must not be chosen: it would be clipped away and no grid shown
 * (review S1). With every copy above the cut, the lowest (clipped too: none is in
 * view). Returns the ids NOT to draw.
 */
export function hiddenCopies(sets, cut = null, clear = 0.001) {
  const hidden = new Set();
  for (const { ids, elevations } of sets) {
    let keep = 0;
    if (cut !== null) {
      for (let i = 0; i < ids.length; i++) {
        if (elevations[i] <= cut - clear) {
          keep = i;
        }
      }
    }
    ids.forEach((id, i) => i !== keep && hidden.add(id));
  }
  return hidden;
}

/** The fragments versions whose writing of grid points was read and baked: 3.4.8 to 3.6.2 stamp themselves and write x, y, z. */
export const READ_WRITERS = { from: "3.4.8", to: "3.6.2" };

/** -1, 0 or 1 as version `a` is before, the same as or after `b` ("3.4.8"); null when either is not one. */
function compareVersions(a, b) {
  const parse = (v) => /^(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? ""))?.slice(1).map(Number) ?? null;
  const [x, y] = [parse(a), parse(b)];
  if (!x || !y) {
    return null;
  }
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) {
      return x[i] < y[i] ? -1 : 1;
    }
  }
  return 0;
}

/**
 * How fragments wrote the axis `curves` of one .frag (flat numbers in each grid's own
 * metres), decided once for the whole .frag, since one writer wrote every curve in it
 * (review M1, 2026-12-16; read from the packed npm builds):
 * - 3.4.8 to 3.6.2 stamp their version into the metadata and write x, y, z per point
 *   (a 2D point gets z 0): `{ stride: 3 }`.
 * - 3.4.5, 3.4.6 and 3.4.7 also write x, y, z, but stamp nothing (there is no 3.4.4).
 * - 3.4.3 stamps nothing and writes each point as the file has it: x, y for a 2D point
 *   (IfcGridAxis WR1; what Revit writes), x, y, z for a 3D one.
 * So for an unstamped .frag the numbers decide: a count that is not a multiple of 3 cannot
 * come from a triple writer, so it is 3.4.3, read curve by curve (`{ stride: "file" }`:
 * pairs when the count is even, else triples); every count a multiple of 3 with every
 * third number 0 (the z of a 2D point) is 3.4.5 to 3.4.7 (`{ stride: 3 }`); every count a
 * multiple of 3 and some z not 0 is either, and is refused (`{ stride: null, reason }`)
 * rather than drawn wrong. A stamp newer than READ_WRITERS (or one that does not parse) is
 * read as triples only when its numbers pass the same test, else refused.
 */
export function pointLayout(curves, version = null) {
  const counted = (curves ?? []).filter((c) => (c?.length ?? 0) > 0);
  const triples = counted.every((c) => c.length % 3 === 0);
  const flat = triples && counted.every((c) => c.every((v, i) => i % 3 !== 2 || v === 0));
  if (version) {
    const after = compareVersions(version, READ_WRITERS.from);
    const before = compareVersions(version, READ_WRITERS.to);
    if (after !== null && after >= 0 && before <= 0) {
      return { stride: 3 };
    }
    return flat
      ? { stride: 3 }
      : { stride: null, reason: `cannot tell how fragments ${version} wrote its points: a version not read here (${READ_WRITERS.from} to ${READ_WRITERS.to} were), and they do not read as x, y, z with z 0` };
  }
  if (!triples) {
    return { stride: "file" };
  }
  return flat
    ? { stride: 3 }
    : { stride: null, reason: "cannot tell how fragments wrote its points: no version stamp (3.4.3 writes x, y; 3.4.5 to 3.4.7 x, y, z), and every count fits x, y, z but not with z 0" };
}

/** The point size of one curve under `layout` (pointLayout), or null when its numbers cannot be cut into points. */
export function strideOf(curve, layout) {
  const n = curve?.length ?? 0;
  const size = layout?.stride === "file" ? (n % 2 === 0 ? 2 : 3) : layout?.stride ?? null;
  return size && n >= 2 * size && n % size === 0 ? size : null;
}

/** The note for an unstamped .frag: only 3.4.8 and later list the axes they left out (`unsupportedAxes`). */
export const UNLISTED_AXES = "this writer does not list the axes it left out: curved, trimmed or offset axes may be missing";

/**
 * Grids from what fragments' importer stored in a .frag (its `ThatOpenGrid` items'
 * `data`: `{ id, transform, uAxes, vAxes, wAxes }`, 3.4.8 also `guid` and
 * `unsupportedAxes`, 3.6.2 also `name`; `transform` taking the grid's own metres to the viewer's frame,
 * coordination included), in readGrids' form: for a .frag handed over by a host (one
 * baked elsewhere, BESLUT 20). Only the straight point-list axes fragments keeps
 * (IfcPolyline, IfcIndexedPolyCurve through its points: up to 3.4.8 an arc of one was joined
 * straight, 3.6.2 follows its Segments and leaves an axis with an arc out, listed); the points are cut as
 * pointLayout decides for the whole .frag, and when it cannot tell, every grid is refused
 * with its reason. Every axis that does not come out as at least two points, every grid
 * left with no axis, and what fragments itself says it left out are in `refused`; a grid
 * with no axis drawn is not counted among `grids`. `complete` is false for an unstamped
 * writer (before 3.4.8), which lists none of the axes it left out (`note` says so). NOT
 * knowable from the stored data: a grid without an ObjectPlacement (fragments puts it at
 * the identity), which axes an unstamped writer skipped, and a 3.4.3 .frag whose every
 * count is a multiple of 3 with some z not 0 (refused, see pointLayout). Drawn WRONG,
 * not refused (BESLUT 32): a 3.4.3 .frag with no 2-point axis, every count a multiple of
 * 6 and every third number 0 (read as triples), and a 3.4.3 3D axis beside 2D ones (read
 * as pairs).
 */
export function gridsFromStored(items, gridCount = null, { version = null } = {}) {
  const out = {
    schema: null, grids: [], refused: [], coordination: [...IDENTITY], mapConversion: null, fallback: "fragments",
    writer: version ?? "unstamped (3.4.3, or 3.4.5 to 3.4.7)", complete: Boolean(version), note: version ? null : UNLISTED_AXES,
  };
  // Fragments stores nothing for a grid it could not read (3.4.8: one placed by an IfcAxis2Placement2D throws;
  // 3.4.3: any trouble, an untagged axis say, loses every grid): the IFCGRID items it kept say how many there were.
  if (Number.isFinite(gridCount) && gridCount > (items?.length ?? 0)) {
    out.refused.push({ id: null, grid: null, tag: null, list: null, reason: `fragments stored ${items?.length ?? 0} of the model's ${gridCount} grids` });
  }
  const layout = pointLayout((items ?? []).flatMap((item) => ["uAxes", "vAxes", "wAxes"].flatMap((key) => (item?.[key] ?? []).map((axis) => axis.curve ?? []))), version);
  for (const item of items ?? []) {
    const t = item?.transform;
    if (!Array.isArray(t) || t.length !== 16) {
      out.refused.push({ id: null, grid: item?.id ?? null, tag: null, list: null, reason: "fragments stored the grid without a transform" });
      continue;
    }
    if (layout.stride === null) {
      out.refused.push({ id: null, grid: item.id ?? null, tag: null, list: null, reason: layout.reason });
      continue;
    }
    // The viewer's frame (Y up) back to world, Z up: (x, y, z) -> (x, -z, y), so gridsToViewer puts it back.
    const toWorld = (p) => {
      const v = apply(t, p);
      return [v[0], -v[2], v[1]].map((x) => Math.round(x * 1e6) / 1e6);
    };
    const grid = { id: item.id, guid: item.guid ?? null, name: item.name ?? "", predefinedType: null, container: null, elevation: toWorld([0, 0, 0])[2], axes: [] };
    for (const [key, which] of [["uAxes", "U"], ["vAxes", "V"], ["wAxes", "W"]]) {
      for (const axis of item[key] ?? []) {
        const c = axis.curve ?? [];
        const stride = strideOf(c, layout);
        const points = [];
        for (let k = 0; stride && k + stride <= c.length; k += stride) {
          points.push(toWorld([c[k], c[k + 1], stride === 3 ? c[k + 2] : 0]));
        }
        if (points.length >= 2) {
          grid.axes.push({ id: null, tag: axis.tag || null, list: which, sameSense: null, curve: "fragments", bounded: true, points });
        } else {
          out.refused.push({ id: null, grid: item.id, tag: axis.tag || null, list: which, reason: `fragments stored ${c.length} numbers for the axis, not two points or more` });
        }
      }
    }
    for (const left of item.unsupportedAxes ?? []) {
      out.refused.push({ id: null, grid: item.id, tag: left.tag || null, list: null, reason: `fragments left out a ${left.curveType} axis` });
    }
    if (grid.axes.length > 0) {
      out.grids.push(grid);
    } else {
      out.refused.push({ id: null, grid: item.id, tag: null, list: null, reason: "no axis of the grid could be drawn from what fragments stored" });
    }
  }
  return out;
}
