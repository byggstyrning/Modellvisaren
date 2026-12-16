/**
 * IfcAnnotation, the way the standard means it: the TEXT of its IfcTextLiteral
 * items, laid in the plane its placement gives, its CURVES as lines and its
 * FILL AREAS filled and hatched - each as its presentation styles say.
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
 * Read: IfcTextLiteral and IfcTextLiteralWithExtent (one line's height from an
 * IfcTextStyleFontModel's FontSize, else the extent's shared by its lines, else
 * DEFAULT_HEIGHT_M); IfcPolyline, IfcIndexedPolyCurve (its IfcLineIndex and
 * IfcArcIndex segments, or straight through its points), IfcCompositeCurve,
 * IfcTrimmedCurve of an IfcLine or IfcCircle, IfcCircle, IfcGeometricCurveSet /
 * IfcGeometricSet, and IfcAnnotationFillArea with its holes.
 *
 * Styles, from the IfcStyledItem of an item or of the set around it:
 * IfcCurveStyle (colour, width, IfcCurveStyleFont / ...AndScaling /
 * IfcDraughtingPreDefinedCurveFont dashes, cut here), IfcFillAreaStyle (a colour
 * fills; each IfcFillAreaStyleHatching becomes lines clipped to the area, in its
 * own curve style), IfcTextStyle (colour, background, font, weight, slant, size).
 * A fill area's boundary is drawn when a curve style says how, or when it has
 * no style at all. Anything else is counted in `skipped`, not guessed at.
 *
 * Pure apart from the web-ifc API it is handed: test/annotations.test.mjs and
 * test/annotation-styles.test.mjs run it on small IFCs in Node. Also here: the
 * cache format, a .frag with the annotations after it (packCache / unpackCache).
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

// ------------------------------------------------------------ dashes and hatches

/**
 * A dash pattern as the lengths to walk: visible, invisible, visible, ... A
 * visible length of 0 is a dot; it is drawn `dot` long, taken from the gap
 * after it, so the pattern keeps its length. Null when there is nothing to dash.
 */
export function dashPattern(pairs, dot) {
  const out = [];
  for (const [visible, invisible] of pairs) {
    const v = visible > 0 ? visible : dot;
    out.push(v, Math.max(0, invisible - (visible > 0 ? 0 : v)));
  }
  const total = out.reduce((a, b) => a + b, 0);
  return total > 0 && out.some((x, i) => i % 2 === 1 && x > 0) ? out : null;
}

/** Most pieces one dashed polyline is cut into; past it, it is drawn whole. */
const MAX_DASHES = 20000;

/**
 * A polyline ([x, y, z] points) as segment ends, six numbers a segment, cut by
 * a dash pattern (dashPattern) when one is given. `phase` is how far into the
 * pattern the first point is.
 */
export function dashed(points, pattern, phase = 0) {
  const out = [];
  const whole = () => {
    for (let k = 1; k < points.length; k++) {
      out.push(...points[k - 1], ...points[k]);
    }
    return out;
  };
  if (!pattern) {
    return whole();
  }
  const total = pattern.reduce((a, b) => a + b, 0);
  let length = 0;
  for (let k = 1; k < points.length; k++) {
    length += Math.hypot(...points[k].map((v, i) => v - points[k - 1][i]));
  }
  if (length / total > MAX_DASHES) {
    return whole();
  }
  // Where in the pattern the walk is: which length, and how far into it.
  let at = ((phase % total) + total) % total;
  let index = 0;
  while (at >= pattern[index]) {
    at -= pattern[index];
    index = (index + 1) % pattern.length;
  }
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1];
    const b = points[k];
    const len = Math.hypot(...b.map((v, i) => v - a[i]));
    const point = (t) => a.map((v, i) => v + ((b[i] - v) * t) / len);
    let t = 0;
    while (t < len) {
      const step = Math.min(pattern[index] - at, len - t);
      if (index % 2 === 0 && step > 0) {
        out.push(...point(t), ...point(t + step));
      }
      t += step;
      at += step;
      if (at >= pattern[index] - 1e-12) {
        at = 0;
        index = (index + 1) % pattern.length;
      }
    }
  }
  return out;
}

/** Most hatch lines one fill area gets; a hatching that needs more is left out and counted. */
export const MAX_HATCH_LINES = 4000;

/**
 * The hatch lines of one hatching over a fill area, clipped to it: `rings` are
 * its boundaries (flat x, y lists; the first the outer one, holes after it,
 * read even-odd), `angle` the lines' direction (radians), `spacing` the step
 * from one line to the next as [along, across] the lines, `origin` a point the
 * reference line goes through. Gives segment ends (six numbers a segment, z 0),
 * dashed by `pattern` measured from where each line starts; null when the
 * hatching would need more than MAX_HATCH_LINES lines.
 */
export function hatch(rings, { angle, spacing, origin = [0, 0], pattern = null }) {
  const [along, across] = spacing;
  if (!(Math.abs(across) > 0)) {
    return [];
  }
  const d = [Math.cos(angle), Math.sin(angle)];
  const n = [-d[1], d[0]];
  const step = [along * d[0] + across * n[0], along * d[1] + across * n[1]];
  let lo = Infinity;
  let hi = -Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 2) {
      const s = ((ring[i] - origin[0]) * n[0] + (ring[i + 1] - origin[1]) * n[1]) / across;
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
    }
  }
  if (!Number.isFinite(lo)) {
    return [];
  }
  const first = Math.ceil(lo);
  const last = Math.floor(hi);
  if (last - first + 1 > MAX_HATCH_LINES) {
    return null;
  }
  const out = [];
  for (let k = first; k <= last; k++) {
    const base = [origin[0] + k * step[0], origin[1] + k * step[1]];
    const cuts = [];
    for (const ring of rings) {
      const count = ring.length / 2;
      for (let i = 0; i < count; i++) {
        const j = (i + 1) % count;
        const p = [ring[2 * i] - base[0], ring[2 * i + 1] - base[1]];
        const q = [ring[2 * j] - base[0], ring[2 * j + 1] - base[1]];
        const dp = p[0] * n[0] + p[1] * n[1];
        const dq = q[0] * n[0] + q[1] * n[1];
        // Half-open, so a line through a corner is cut once, not twice.
        if (dp > 0 !== dq > 0) {
          const tp = p[0] * d[0] + p[1] * d[1];
          const tq = q[0] * d[0] + q[1] * d[1];
          cuts.push(tp + (dp / (dp - dq)) * (tq - tp));
        }
      }
    }
    cuts.sort((a, b) => a - b);
    for (let c = 0; c + 1 < cuts.length; c += 2) {
      const [t0, t1] = [cuts[c], cuts[c + 1]];
      if (t1 - t0 <= 0) {
        continue;
      }
      const at = (t) => [base[0] + t * d[0], base[1] + t * d[1], 0];
      out.push(...dashed([at(t0), at(t1)], pattern, t0));
    }
  }
  return out;
}

// ------------------------------------------------------------------ the reader

/** IfcDraughtingPreDefinedColour by name. */
const PREDEFINED_COLOURS = {
  black: [0, 0, 0], red: [1, 0, 0], green: [0, 1, 0], blue: [0, 0, 1],
  yellow: [1, 1, 0], magenta: [1, 0, 1], cyan: [0, 1, 1], white: [1, 1, 1],
};
/** IfcDraughtingPreDefinedCurveFont by name, in multiples of the curve's width. */
const PREDEFINED_FONTS = {
  dashed: [[12, 6]], dotted: [[0, 4]], "dash dot": [[12, 4], [0, 4]],
  "dash dot dot": [[12, 4], [0, 4], [0, 4]], "dotted dash": [[0, 4], [12, 4]],
};

/**
 * Every IfcAnnotation of an open model that has text, curves or fills:
 *
 *   { annotations: [{ id, name, texts, lines, strokes, fills }], styles, skipped, limited }
 *
 * - `texts`: `{ text, matrix, height, align, colour, font, bold, italic, background }`.
 *   `matrix` (16, column-major) places the text's own frame - reading direction
 *   along X, up along Y - in the viewer's frame; `height` is one line's, in metres.
 *   `colour` ([r, g, b], 0..1), `font` and the rest are null when no IfcTextStyle says.
 * - `lines`: the curves no style was given for, a flat list of segment ends in the
 *   viewer's frame, six numbers a segment.
 * - `strokes`: the styled ones, `{ style, lines }`, `style` an index into `styles`
 *   (`{ colour, width }`, width in metres, 0 when the file gives none). Dashes
 *   (IfcCurveStyleFont) are already cut, so a stroke is plain segments.
 * - `fills`: IfcAnnotationFillArea's solid fill, `{ colour, matrix, rings }`: the
 *   boundaries as flat x, y lists in the area's own plane (the first is the
 *   outer one), and `matrix` taking that plane to the viewer's frame. Its
 *   hatching (IfcFillAreaStyleHatching) comes out as strokes.
 *
 * - `host`: the express id (fragments' localId) of the element that aggregates or
 *   nests the annotation (an ostskiva's sheet), or null.
 *
 * `skipped` counts the item and style types not read; `limited` the hatchings
 * left out for needing more than MAX_HATCH_LINES lines.
 */
export function readAnnotations(api, modelID, W) {
  const ids = api.GetLineIDsWithType(modelID, W.IFCANNOTATION);
  const out = { annotations: [], styles: [], skipped: {}, limited: 0 };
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
  // A typed value: web-ifc gives some as { value }, some (IfcPositiveLengthMeasure in a select) as
  // { _representationValue }.
  const num = (v) => (typeof v === "object" && v !== null ? Number(v.value ?? v._representationValue ?? v._internalValue) : Number(v));
  /** A reference to another line (web-ifc's REF), not a typed value. */
  const isRef = (v) => typeof v === "object" && v !== null && v.type === 5 && typeof v.value === "number";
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
  const typeName = (type) => (api.GetNameFromTypeCode ? api.GetNameFromTypeCode(type) : String(type));
  const skip = (type) => {
    const name = typeName(type);
    out.skipped[name] = (out.skipped[name] ?? 0) + 1;
  };

  const { length: scale, angle } = units(api, modelID, W, get, list, num);
  const frame = viewerFrame(scale, api.GetCoordinationMatrix(modelID));

  // ---------------------------------------------------------------- the styles

  /** Item id -> its presentation styles (IfcStyledItem; IFC2X3's assignments opened). */
  const stylesOf = new Map();
  const styled = api.GetLineIDsWithType(modelID, W.IFCSTYLEDITEM);
  for (let i = 0; i < styled.size(); i++) {
    const s = get(styled.get(i));
    const item = s?.Item?.value;
    if (typeof item !== "number") {
      continue;
    }
    const found = stylesOf.get(item) ?? [];
    for (const h of list(s.Styles)) {
      const style = get(h);
      if (style?.type === W.IFCPRESENTATIONSTYLEASSIGNMENT) {
        found.push(...list(style.Styles).map(get).filter(Boolean));
      } else if (style) {
        found.push(style);
      }
    }
    stylesOf.set(item, found);
  }

  const colour = (h) => {
    const c = typeof h?.expressID === "number" ? h : get(h);
    if (c?.type === W.IFCCOLOURRGB) {
      return [num(c.Red), num(c.Green), num(c.Blue)].map((v) => (Number.isFinite(v) ? v : 0));
    }
    if (c?.type === W.IFCDRAUGHTINGPREDEFINEDCOLOUR) {
      return PREDEFINED_COLOURS[String(c.Name?.value ?? "").toLowerCase()] ?? null;
    }
    return null;
  };

  /** IfcCurveStyle -> `{ colour, width (file units), pattern }`, cached by id. */
  const curveStyles = new Map();
  function curveStyle(s) {
    if (curveStyles.has(s.expressID)) {
      return curveStyles.get(s.expressID);
    }
    const width = num(s.CurveWidth);
    const w = Number.isFinite(width) && width > 0 ? width : 0;
    let font = get(s.CurveFont);
    let fontScale = 1;
    if (font?.type === W.IFCCURVESTYLEFONTANDSCALING) {
      fontScale = num(font.CurveFontScaling) || 1;
      font = get(font.CurveFont);
    }
    let pairs = null;
    let unit = fontScale;
    if (font?.type === W.IFCCURVESTYLEFONT) {
      pairs = list(font.PatternList).map(get).filter(Boolean)
        .map((p) => [num(p.VisibleSegmentLength) || 0, num(p.InvisibleSegmentLength) || 0]);
    } else if (font?.type === W.IFCDRAUGHTINGPREDEFINEDCURVEFONT) {
      pairs = PREDEFINED_FONTS[String(font.Name?.value ?? "").toLowerCase()] ?? null;
      // A predefined font has no lengths of its own: in widths, or a few millimetres.
      unit *= w > 0 ? w : 0.002 / scale;
    } else if (font) {
      skip(font.type);
    }
    const scaled = pairs?.map(([v, i]) => [v * unit, i * unit]) ?? null;
    const total = scaled?.reduce((a, [v, i]) => a + v + i, 0) ?? 0;
    const found = {
      colour: colour(s.CurveColour),
      width: w,
      pattern: scaled ? dashPattern(scaled, Math.max(w, total * 0.01)) : null,
    };
    curveStyles.set(s.expressID, found);
    return found;
  }

  /** A curve style's index in `out.styles` (colour and width; the dashes are cut already). */
  const styleIndex = new Map();
  function strokeStyle(style) {
    const key = `${style.colour?.join(",") ?? "-"}|${style.width}`;
    let index = styleIndex.get(key);
    if (index === undefined) {
      index = out.styles.length;
      out.styles.push({ colour: style.colour, width: Math.round(style.width * scale * 1e7) / 1e7 });
      styleIndex.set(key, index);
    }
    return index;
  }

  /** The styles an item is drawn with: its own where it has them, else those it inherits. */
  function resolve(item, inherited) {
    const own = stylesOf.get(item.expressID);
    const all = own && own.length > 0 ? own : inherited;
    const found = { curve: null, fill: null, text: null, all };
    for (const s of all ?? []) {
      if (s.type === W.IFCCURVESTYLE) {
        found.curve ??= s;
      } else if (s.type === W.IFCFILLAREASTYLE) {
        found.fill ??= s;
      } else if (s.type === W.IFCTEXTSTYLE) {
        found.text ??= s;
      } else if (s.type !== W.IFCSURFACESTYLE) {
        skip(s.type);
      }
    }
    return found;
  }

  // ---------------------------------------------------------------- the curves

  /** A curve in the item's frame as polylines (arrays of [x, y, z]). */
  function curve(h, depth = 0) {
    const c = get(h);
    if (!c || depth > 8) {
      return [];
    }
    switch (c.type) {
      case W.IFCPOLYLINE:
        return [list(c.Points).map(point)];
      case W.IFCINDEXEDPOLYCURVE:
        return indexed(c);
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

  // web-ifc gives a segment as { value: [indices] }; only its class tells an arc from a line.
  const ARC_INDEX = [W.IFC4?.IfcArcIndex, W.IFC4X3?.IfcArcIndex].filter((c) => typeof c === "function");

  /** IfcIndexedPolyCurve: straight through its points, or by its Segments (lines and three-point arcs). */
  function indexed(c) {
    const coords = list(get(c.Points)?.CoordList).map((row) => {
      const v = list(row).map(num);
      return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
    });
    const segments = list(c.Segments);
    if (segments.length === 0) {
      return [coords];
    }
    const pts = [];
    for (const s of segments) {
      const at = list(s?.value ?? s).map((i) => coords[num(i) - 1]).filter(Boolean);
      const isArc = ARC_INDEX.some((Arc) => s instanceof Arc) || s?.constructor?.name === "IfcArcIndex";
      const run = isArc && at.length === 3 ? threePointArc(...at) : at;
      pts.push(...(pts.length > 0 ? run.slice(1) : run));
    }
    return [pts];
  }

  function threePointArc(a, b, c) {
    // The circle through three points, in their plane (2D curves: z 0).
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
    let tb = Math.atan2(by - uy, bx - ux);
    let tc = Math.atan2(cy - uy, cx - ux);
    // Sweep from a to c the way that passes b.
    const norm = (t) => ((t - ta) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    tb = norm(tb);
    tc = norm(tc);
    const sweep = tb < tc ? tc : tc - 2 * Math.PI;
    const n = Math.max(2, Math.ceil((CIRCLE_SEGMENTS * Math.abs(sweep)) / (2 * Math.PI)));
    const z = a[2] ?? 0;
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = ta + (sweep * i) / n;
      pts.push([ux + r * Math.cos(t), uy + r * Math.sin(t), z]);
    }
    pts[0] = a;
    pts[n] = c;
    return pts;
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
      const line = isRef(v) ? get(v) : null;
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

  // ------------------------------------------------------------------ the text

  /** What an IfcTextStyle says: `{ size (file units), colour, background, font, bold, italic }`. */
  function textStyle(style) {
    const found = { size: 0, colour: null, background: null, font: null, bold: false, italic: false };
    if (!style) {
      return found;
    }
    const model = get(style.TextFontStyle);
    if (model) {
      found.size = num(model.FontSize) || 0;
      found.font = list(model.FontFamily).map((f) => f?.value ?? f).filter(Boolean)[0] ?? null;
      found.bold = /bold|[6-9]00/i.test(String(model.FontWeight?.value ?? ""));
      found.italic = /italic|oblique/i.test(String(model.FontStyle?.value ?? ""));
    }
    const look = get(style.TextCharacterAppearance);
    if (look?.type === W.IFCTEXTSTYLEFORDEFINEDFONT) {
      found.colour = colour(look.Colour);
      found.background = look.BackgroundColour ? colour(look.BackgroundColour) : null;
    }
    return found;
  }

  /** One line's height in metres: the font's size, else the extent's height shared by its lines. */
  function textHeight(item, style, lineCount) {
    if (style.size > 0) {
      return style.size * scale;
    }
    if (item.type === W.IFCTEXTLITERALWITHEXTENT) {
      const y = num(get(item.Extent)?.SizeInY);
      if (y > 0) {
        return (y * scale) / Math.max(1, lineCount);
      }
    }
    return DEFAULT_HEIGHT_M;
  }

  // ------------------------------------------------------------- the fill areas

  /** IfcFillAreaStyle -> `{ colour, hatchings: [{ style, angle, spacing, origin }] }`. */
  function fillStyle(s) {
    const found = { colour: null, hatchings: [] };
    for (const h of list(s?.FillStyles)) {
      const f = get(h);
      if (!f) {
        continue;
      }
      if (f.type === W.IFCCOLOURRGB || f.type === W.IFCDRAUGHTINGPREDEFINEDCOLOUR) {
        found.colour ??= colour(f);
      } else if (f.type === W.IFCFILLAREASTYLEHATCHING) {
        const line = get(f.HatchLineAppearance);
        let spacing = [0, num(f.StartOfNextHatchLine)];
        if (isRef(f.StartOfNextHatchLine)) {
          // IfcOneDirectionRepeatFactor: the step as a vector, in the hatch line's own axes.
          const vector = get(get(f.StartOfNextHatchLine)?.RepeatFactor);
          const d = direction(vector?.Orientation) ?? [0, 1, 0];
          const m = num(vector?.Magnitude) || 0;
          spacing = [d[0] * m, d[1] * m];
        }
        const start = f.PatternStart ? point(f.PatternStart) : [0, 0, 0];
        const reference = f.PointOfReferenceHatchLine ? point(f.PointOfReferenceHatchLine) : [0, 0, 0];
        found.hatchings.push({
          style: line?.type === W.IFCCURVESTYLE ? curveStyle(line) : { colour: null, width: 0, pattern: null },
          angle: (num(f.HatchLineAngle) || 0) * angle,
          spacing,
          origin: [start[0] + reference[0], start[1] + reference[1]],
        });
      } else {
        skip(f.type);
      }
    }
    return found;
  }

  /** A boundary curve as one flat x, y ring, without the closing point. */
  function ring(h) {
    const pts = curve(h).flat();
    if (pts.length > 1) {
      const [a, b] = [pts[0], pts[pts.length - 1]];
      if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) {
        pts.pop();
      }
    }
    return pts.flatMap(([x, y]) => [x, y]);
  }

  // -------------------------------------------------------------- one by one

  const round = (values) => values.map((v) => Math.round(v * 1e5) / 1e5);

  // The element each annotation belongs to (`host`): the whole that aggregates or nests it -
  // an ostskiva's sheet aggregates its drawing - so the viewer hides it with that element.
  const hostOf = new Map();
  for (const type of [W.IFCRELAGGREGATES, W.IFCRELNESTS]) {
    if (type === undefined) {
      continue;
    }
    const rels = api.GetLineIDsWithType(modelID, type);
    for (let r = 0; r < rels.size(); r++) {
      const rel = get(rels.get(r));
      const whole = rel?.RelatingObject?.value;
      if (typeof whole !== "number") {
        continue;
      }
      for (const part of list(rel.RelatedObjects)) {
        if (typeof part?.value === "number" && !hostOf.has(part.value)) {
          hostOf.set(part.value, whole);
        }
      }
    }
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
    const m = multiply(frame, world);
    const entry = { id, host: hostOf.get(id) ?? null, name: annotation.Name?.value ?? "", texts: [], lines: [], strokes: [], fills: [] };
    const strokes = new Map();
    const stroke = (style, segments) => {
      if (segments.length === 0) {
        return;
      }
      if (!style) {
        entry.lines.push(...segments);
        return;
      }
      const index = strokeStyle(style);
      if (!strokes.has(index)) {
        strokes.set(index, []);
      }
      const into = strokes.get(index);
      for (let k = 0; k < segments.length; k++) {
        into.push(segments[k]);
      }
    };
    const toViewer = (flat) => {
      const moved = [];
      for (let k = 0; k < flat.length; k += 3) {
        moved.push(...apply(m, [flat[k], flat[k + 1], flat[k + 2]]));
      }
      return moved;
    };

    const items = list(shape.Representations).flatMap((r) => list(get(r)?.Items));
    const queue = items.map((h) => ({ h, inherited: null }));
    while (queue.length > 0) {
      const { h, inherited } = queue.shift();
      const item = get(h);
      if (!item) {
        continue;
      }
      const styles = resolve(item, inherited);
      switch (item.type) {
        case W.IFCTEXTLITERAL:
        case W.IFCTEXTLITERALWITHEXTENT: {
          const text = String(item.Literal?.value ?? "");
          const style = textStyle(styles.text);
          const local = placement(item.Placement);
          entry.texts.push({
            text,
            matrix: rigid(frame, scale, multiply(world, local)),
            height: textHeight(item, style, text.split(/\r?\n/).length),
            align: item.BoxAlignment?.value ?? "bottom-left",
            colour: style.colour,
            background: style.background,
            font: style.font,
            bold: style.bold,
            italic: style.italic,
          });
          break;
        }
        case W.IFCGEOMETRICCURVESET:
        case W.IFCGEOMETRICSET:
          queue.push(...list(item.Elements).map((e) => ({ h: e, inherited: styles.all })));
          break;
        case W.IFCANNOTATIONFILLAREA: {
          const rings = [item.OuterBoundary, ...list(item.InnerBoundaries)].map(ring).filter((r) => r.length >= 6);
          const fill = styles.fill ? fillStyle(styles.fill) : null;
          if (rings.length > 0 && fill?.colour) {
            entry.fills.push({ colour: fill.colour, matrix: m.map((v) => Math.round(v * 1e9) / 1e9), rings: rings.map(round) });
          }
          for (const hatching of fill?.hatchings ?? []) {
            const segments = hatch(rings, { ...hatching, pattern: hatching.style.pattern });
            if (segments === null) {
              out.limited++;
            } else {
              stroke(hatching.style, toViewer(segments));
            }
          }
          // The boundary is drawn when a curve style says how, or when nothing says anything.
          if (styles.curve || !fill) {
            const style = styles.curve ? curveStyle(styles.curve) : null;
            for (const r of [item.OuterBoundary, ...list(item.InnerBoundaries)]) {
              for (const pts of curve(r)) {
                stroke(style, toViewer(dashed(pts, style?.pattern ?? null)));
              }
            }
          }
          break;
        }
        case W.IFCCARTESIANPOINT:
          break;
        default: {
          const style = styles.curve ? curveStyle(styles.curve) : null;
          for (const pts of curve(item.expressID)) {
            stroke(style, toViewer(dashed(pts, style?.pattern ?? null)));
          }
        }
      }
    }
    for (const [style, segments] of strokes) {
      entry.strokes.push({ style, lines: round(segments) });
    }
    if (entry.texts.length > 0 || entry.lines.length > 0 || entry.strokes.length > 0 || entry.fills.length > 0) {
      entry.lines = round(entry.lines);
      out.annotations.push(entry);
    }
  }
  return out;
}

/** The length unit in metres and the plane angle unit in radians, from the IfcUnitAssignment. */
export function units(api, modelID, W, get, list, num) {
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
      // The factor is in its UnitComponent: an inch written as 25.4 MILLI METRE is 0.0254 m, as web-ifc places it.
      const measure = get(unit.ConversionFactor);
      factor = num(measure?.ValueComponent) || 1;
      const base = get(measure?.UnitComponent);
      if (base?.type === W.IFCSIUNIT) {
        factor *= PREFIX[base.Prefix?.value] ?? 1;
      }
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
