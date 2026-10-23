/**
 * IfcAnnotation, the way the standard means it: the TEXT of its IfcTextLiteral
 * items, laid in the plane its placement gives, and its CURVES as lines.
 *
 * Fragments cannot show them. Its importer keeps an element only for the
 * triangles web-ifc makes of it, and a text or a polyline has none, so an
 * annotation of text and lines is dropped without a trace (claude-kit,
 * thatopen.md). This module reads them from web-ifc instead, while the
 * conversion worker has the model open anyway (src/convert-worker.js), and
 * gives back plain data in the viewer's frame; src/viewer.js draws it.
 *
 * The viewer's frame is the one fragments draws in: metres, Y up, and moved by
 * web-ifc's coordination matrix (COORDINATE_TO_ORIGIN). An IFC point p (file
 * units, Z up) lands at  C · (x, z, -y)·s  with s the length unit in metres and
 * C the coordination matrix (checked against web-ifc's own meshes, 2026-10-14).
 *
 * Read: IfcTextLiteral and IfcTextLiteralWithExtent (its height from the
 * extent, else from an IfcTextStyleFontModel's FontSize, else DEFAULT_HEIGHT_M);
 * IfcPolyline, IfcIndexedPolyCurve (straight through its points),
 * IfcCompositeCurve, IfcTrimmedCurve of an IfcLine or IfcCircle, IfcCircle,
 * IfcGeometricCurveSet / IfcGeometricSet, and IfcAnnotationFillArea's
 * outlines. Anything else is counted in `skipped`, not guessed at.
 *
 * Pure apart from the web-ifc API it is handed: test/annotations.test.mjs runs
 * it on a small IFC in Node. Also here: the cache format, a .frag with the
 * annotations after it (packCache / unpackCache).
 */

/** Text height when the file gives none, in metres. */
export const DEFAULT_HEIGHT_M = 0.25;
/** Segments of a full circle. */
const CIRCLE_SEGMENTS = 48;

// ------------------------------------------------------------- 4x4, column-major

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function multiply(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += a[k * 4 + r] * b[c * 4 + k];
      }
      out[c * 4 + r] = sum;
    }
  }
  return out;
}

export function apply(m, [x, y, z]) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

const normalise = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};
const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];

/** An IfcAxis2Placement2D/3D as a matrix (file units). */
function axisMatrix(location, axis, refDirection) {
  const z = normalise(axis ?? [0, 0, 1]);
  let x = refDirection ?? [1, 0, 0];
  // The X axis is the reference direction made perpendicular to Z.
  const d = x[0] * z[0] + x[1] * z[1] + x[2] * z[2];
  x = normalise([x[0] - d * z[0], x[1] - d * z[1], x[2] - d * z[2]]);
  const y = cross(z, x);
  const [px, py, pz] = location ?? [0, 0, 0];
  return [...x, 0, ...y, 0, ...z, 0, px, py, pz, 1];
}

/**
 * The map from the IFC's frame (file units, Z up) to the viewer's: scale to
 * metres, Y up, then the coordination matrix.
 */
export function viewerFrame(scale, coordination = IDENTITY) {
  const yUp = [scale, 0, 0, 0, 0, 0, -scale, 0, 0, scale, 0, 0, 0, 0, 0, 1];
  return multiply(coordination, yUp);
}

/** A placement in the IFC frame -> the same placement in the viewer's, unscaled (a rigid move). */
function rigid(frame, scale, m) {
  const r = multiply(frame, m);
  for (let c = 0; c < 3; c++) {
    for (let k = 0; k < 3; k++) {
      r[c * 4 + k] /= scale;
    }
  }
  return r;
}

// ------------------------------------------------------------------ the reader

/**
 * Every IfcAnnotation of an open model that has text or curves:
 * `{ annotations: [{ id, name, texts: [{ text, matrix, height, align }], lines }], skipped }`.
 * `matrix` (16, column-major) places the text's own frame - reading direction
 * along X, up along Y - in the viewer's frame; `lines` is a flat list of
 * segment ends, six numbers a segment. `skipped` counts item types not read.
 */
export function readAnnotations(api, modelID, W) {
  const ids = api.GetLineIDsWithType(modelID, W.IFCANNOTATION);
  const out = { annotations: [], skipped: {} };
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
  const num = (v) => (typeof v === "object" && v !== null ? Number(v.value) : Number(v));
  const point = (h) => {
    const p = get(h);
    const c = list(p?.Coordinates).map(num);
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
  const skip = (type) => {
    const name = api.GetNameFromTypeCode ? api.GetNameFromTypeCode(type) : String(type);
    out.skipped[name] = (out.skipped[name] ?? 0) + 1;
  };

  const { length: scale, angle } = units(api, modelID, W, get, list, num);
  const frame = viewerFrame(scale, api.GetCoordinationMatrix(modelID));

  /** A curve in the item's frame as polylines (arrays of [x, y, z]). */
  function curve(h, depth = 0) {
    const c = get(h);
    if (!c || depth > 8) {
      return [];
    }
    switch (c.type) {
      case W.IFCPOLYLINE:
        return [list(c.Points).map(point)];
      case W.IFCINDEXEDPOLYCURVE: {
        const coords = list(get(c.Points)?.CoordList).map((row) => {
          const v = list(row).map(num);
          return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
        });
        return [coords];
      }
      case W.IFCCOMPOSITECURVE:
        return list(c.Segments).flatMap((s) => curve(get(s)?.ParentCurve, depth + 1));
      case W.IFCCIRCLE:
        return [arc(c, 0, 2 * Math.PI)];
      case W.IFCTRIMMEDCURVE:
        return trimmed(c, depth);
      case W.IFCLINE:
        return [];
      default:
        skip(c.type);
        return [];
    }
  }

  function arc(circle, from, to) {
    const m = placement(circle.Position);
    const r = num(circle.Radius);
    let sweep = to - from;
    if (sweep <= 0) {
      sweep += 2 * Math.PI;
    }
    const n = Math.max(2, Math.ceil((CIRCLE_SEGMENTS * sweep) / (2 * Math.PI)));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = from + (sweep * i) / n;
      pts.push(apply(m, [r * Math.cos(a), r * Math.sin(a), 0]));
    }
    return pts;
  }

  /** A trim's point, or its parameter (null when it has neither). */
  function trim(values) {
    const found = { point: null, parameter: null };
    for (const v of list(values)) {
      const line = typeof v?.value === "number" && v.type === 5 ? get(v) : null;
      if (line?.type === W.IFCCARTESIANPOINT) {
        found.point = point(v);
      } else if (v && typeof v === "object" && "value" in v && typeof v.value === "number") {
        found.parameter = v.value;
      }
    }
    return found;
  }

  function trimmed(c, depth) {
    const basis = get(c.BasisCurve);
    const a = trim(c.Trim1);
    const b = trim(c.Trim2);
    const sense = typeof c.SenseAgreement === "object" ? c.SenseAgreement?.value : c.SenseAgreement;
    const forward = sense !== false && sense !== "F";
    if (basis?.type === W.IFCCIRCLE && a.parameter !== null && b.parameter !== null) {
      const [s, e] = forward ? [a.parameter, b.parameter] : [b.parameter, a.parameter];
      return [arc(basis, s * angle, e * angle)];
    }
    if (a.point && b.point) {
      return [[a.point, b.point]];
    }
    if (basis?.type === W.IFCLINE && a.parameter !== null && b.parameter !== null) {
      const p = point(basis.Pnt);
      const v = get(basis.Dir);
      const d = direction(v?.Orientation) ?? [1, 0, 0];
      const len = num(v?.Magnitude ?? 1);
      const at = (t) => p.map((x, i) => x + d[i] * len * t);
      return [[at(a.parameter), at(b.parameter)]];
    }
    skip(c.type);
    return curve(c.BasisCurve, depth + 1);
  }

  function textHeight(item, fallback) {
    if (item.type === W.IFCTEXTLITERALWITHEXTENT) {
      const y = num(get(item.Extent)?.SizeInY);
      if (y > 0) {
        return y * scale;
      }
    }
    try {
      const inverse = api.GetLine(modelID, item.expressID, false, true, "StyledByItem");
      for (const styled of list(inverse?.StyledByItem)) {
        for (const s of list(get(styled)?.Styles)) {
          let style = get(s);
          // IFC2X3: through an IfcPresentationStyleAssignment.
          for (const inner of style?.type === W.IFCPRESENTATIONSTYLEASSIGNMENT ? list(style.Styles) : [s]) {
            style = get(inner);
            if (style?.type === W.IFCTEXTSTYLE) {
              const font = get(style.TextFontStyle);
              const size = num(font?.FontSize);
              if (size > 0) {
                return size * scale;
              }
            }
          }
        }
      }
    } catch {
      // No inverse attributes in this build: the default height.
    }
    return fallback;
  }

  for (let i = 0; i < ids.size(); i++) {
    const id = ids.get(i);
    const annotation = get(id);
    const shape = get(annotation?.Representation);
    if (!shape) {
      continue;
    }
    const world = annotation.ObjectPlacement
      ? api.GetWorldTransformMatrix(modelID, annotation.ObjectPlacement.value)
      : IDENTITY;
    const entry = { id, name: annotation.Name?.value ?? "", texts: [], lines: [] };
    const items = list(shape.Representations).flatMap((r) => list(get(r)?.Items));
    const queue = [...items];
    while (queue.length > 0) {
      const item = get(queue.shift());
      if (!item) {
        continue;
      }
      switch (item.type) {
        case W.IFCTEXTLITERAL:
        case W.IFCTEXTLITERALWITHEXTENT: {
          const local = placement(item.Placement);
          entry.texts.push({
            text: String(item.Literal?.value ?? ""),
            matrix: rigid(frame, scale, multiply(world, local)),
            height: textHeight(item, DEFAULT_HEIGHT_M),
            align: item.BoxAlignment?.value ?? "bottom-left",
          });
          break;
        }
        case W.IFCGEOMETRICCURVESET:
        case W.IFCGEOMETRICSET:
          queue.push(...list(item.Elements));
          break;
        case W.IFCANNOTATIONFILLAREA:
          queue.push(item.OuterBoundary, ...list(item.InnerBoundaries));
          break;
        case W.IFCCARTESIANPOINT:
          break;
        default: {
          const polylines = curve(item.expressID);
          const m = multiply(frame, world);
          for (const pts of polylines) {
            for (let k = 1; k < pts.length; k++) {
              entry.lines.push(...apply(m, pts[k - 1]), ...apply(m, pts[k]));
            }
          }
        }
      }
    }
    if (entry.texts.length > 0 || entry.lines.length > 0) {
      entry.lines = entry.lines.map((v) => Math.round(v * 1e5) / 1e5);
      out.annotations.push(entry);
    }
  }
  return out;
}

/** The length unit in metres and the plane angle unit in radians, from the IfcUnitAssignment. */
function units(api, modelID, W, get, list, num) {
  const PREFIX = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 1e1,
    DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9 };
  const found = { length: 1, angle: 1 };
  const ids = api.GetLineIDsWithType(modelID, W.IFCUNITASSIGNMENT);
  if (ids.size() === 0) {
    return found;
  }
  for (const h of list(get(ids.get(0))?.Units)) {
    const unit = get(h);
    const kind = unit?.UnitType?.value;
    if (kind !== "LENGTHUNIT" && kind !== "PLANEANGLEUNIT") {
      continue;
    }
    let factor = 1;
    if (unit.type === W.IFCSIUNIT) {
      factor = PREFIX[unit.Prefix?.value] ?? 1;
    } else if (unit.type === W.IFCCONVERSIONBASEDUNIT) {
      factor = num(get(unit.ConversionFactor)?.ValueComponent) || 1;
    }
    found[kind === "LENGTHUNIT" ? "length" : "angle"] = factor;
  }
  return found;
}

// ------------------------------------------------------------------- the cache

/** After the .frag in a cached entry: the annotations' JSON, its length, and this. */
const MAGIC = "MVANNOT1";

/** A .frag and its annotations as one cache entry. */
export function packCache(frag, annotations) {
  const json = new TextEncoder().encode(JSON.stringify(annotations ?? { annotations: [], skipped: {} }));
  const out = new Uint8Array(frag.byteLength + json.byteLength + 12);
  out.set(frag, 0);
  out.set(json, frag.byteLength);
  new DataView(out.buffer).setUint32(frag.byteLength + json.byteLength, json.byteLength, true);
  out.set(new TextEncoder().encode(MAGIC), out.byteLength - 8);
  return out;
}

/** A cache entry back into its .frag and annotations; one without annotations is a .frag alone. */
export function unpackCache(bytes) {
  const n = bytes.byteLength;
  if (n >= 12 && new TextDecoder().decode(bytes.subarray(n - 8)) === MAGIC) {
    const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(n - 12, true);
    const start = n - 12 - length;
    if (start >= 0) {
      return {
        frag: bytes.subarray(0, start),
        annotations: JSON.parse(new TextDecoder().decode(bytes.subarray(start, n - 12))),
      };
    }
  }
  return { frag: bytes, annotations: null };
}
