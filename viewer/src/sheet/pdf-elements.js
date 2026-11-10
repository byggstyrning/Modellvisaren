/**
 * What a Revit sheet PDF draws, element by element.
 *
 * Revit's PDF export (Document.Export with PDFExportOptions) writes everything
 * an element draws inside `/Element<id> BMC ... EMC`, `<id>` being the
 * element's Revit ElementId - the number an IFC export of the same model
 * writes as the element's `Tag`. So a sheet and a model are joined exactly,
 * with no fitting: what the sheet draws under an id IS that element on the
 * sheet. A PDF that has been through Bluebeam, or printed, has no such marks
 * (claude-kit, formats/pdf/pdf.md).
 *
 * Read from pdf.js's operator list, which the page has anyway to draw the
 * sheet: no second parse, and no engine beside the page (BESLUT 2, 24). Pure:
 * the list and pdf.js's OPS table come in, plain arrays go out, so
 * test/pdf-elements.test.mjs asserts on it with hand-written lists.
 *
 * The operator list as pdf.js 6 gives it (checked on 6.3.289):
 * - `BMC /Element123` is `beginMarkedContent` with args `[{ name }]`; a BDC's
 *   tag (`/ViewRegion<view>-<n>`) is a plain string in `beginMarkedContentProps`.
 * - every path is ONE `constructPath` with args `[paintOp, [Float32Array], minMax]`:
 *   the paint operator, then the path as draw codes (0 moveTo x y, 1 lineTo x y,
 *   2 curveTo x1 y1 x2 y2 x y, 3 quadraticCurveTo x1 y1 x y, 4 closePath), in
 *   the user space of that moment. `endPath` paints nothing: it is a clip.
 * - the CTM is followed through `save`, `restore`, `transform` and the forms
 *   (`paintFormXObjectBegin` carries the form's matrix).
 *
 * Every coordinate that comes out is PDF user space of the page, in points,
 * y up: the space pdf.js's viewport transform maps to the canvas.
 *
 * Measured against Taggverktyget's Python reader (pdfsheet.py) on the SBUF
 * sheets A-40-1-110-00 and A-40-1-160-00, 2026-11-10: the same 1 516 and 69
 * elements with geometry, every bounding box within 0.001 pt, every filled
 * area within 2 %.
 */

/** How many straight pieces a curve is drawn as. */
const CURVE_STEPS = 12;

const IDENTITY = [1, 0, 0, 1, 0, 0];

/** a x b for PDF matrices `[a, b, c, d, e, f]`: b is applied first. */
export function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

/** The ElementId a marked-content tag names (`Element123`), or null. */
export function elementOf(tag) {
  const name = typeof tag === "string" ? tag : tag?.name;
  const found = typeof name === "string" ? /^Element(\d+)$/.exec(name) : null;
  return found ? found[1] : null;
}

/** The view a marked-content tag opens (`ViewRegion4581316-0`), or null. */
export function viewOf(tag) {
  const name = typeof tag === "string" ? tag : tag?.name;
  const found = typeof name === "string" ? /^ViewRegion(\d+)-\d+$/.exec(name) : null;
  return found ? found[1] : null;
}

/**
 * A constructPath's draw codes as subpaths in page space: `[{ points: [[x, y], ...], closed }]`,
 * curves flattened.
 */
export function subpaths(data, ctm) {
  const out = [];
  let points = null;
  let last = [0, 0];
  const at = (x, y) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
  const begin = (x, y) => {
    points = [at(x, y)];
    out.push({ points, closed: false });
    last = [x, y];
  };
  const line = (x, y) => {
    if (!points) {
      begin(x, y);
      return;
    }
    points.push(at(x, y));
    last = [x, y];
  };
  for (let i = 0; i < data.length;) {
    const code = data[i++];
    if (code === 0) {
      begin(data[i], data[i + 1]);
      i += 2;
    } else if (code === 1) {
      line(data[i], data[i + 1]);
      i += 2;
    } else if (code === 2) {
      const [x0, y0] = last;
      const [x1, y1, x2, y2, x3, y3] = [data[i], data[i + 1], data[i + 2], data[i + 3], data[i + 4], data[i + 5]];
      for (let step = 1; step <= CURVE_STEPS; step++) {
        const t = step / CURVE_STEPS;
        const u = 1 - t;
        line(
          u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
          u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
        );
      }
      i += 6;
    } else if (code === 3) {
      const [x0, y0] = last;
      const [x1, y1, x2, y2] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
      for (let step = 1; step <= CURVE_STEPS; step++) {
        const t = step / CURVE_STEPS;
        const u = 1 - t;
        line(u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2);
      }
      i += 4;
    } else if (code === 4) {
      if (points) {
        out[out.length - 1].closed = true;
        points = null;
      }
    } else {
      // A code this reader does not know: stop here rather than read coordinates as codes.
      break;
    }
  }
  return out;
}

/** A ring's signed area (positive: counter-clockwise, y up). */
export function signedArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    sum += x0 * y1 - x1 * y0;
  }
  return sum / 2;
}

/** Whether the point is inside the ring (even-odd). */
export function inRing(point, ring) {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * The rings of ONE filled path wound so that a NONZERO fill draws what the
 * path's own even-odd fill does: a ring inside an odd number of the path's
 * other rings is a hole and runs clockwise, every other one counter-clockwise.
 * After that, the paths of many elements can be filled together without two
 * that overlap punching a hole in each other (claude-kit,
 * patterns/svg-overlay-many-paths.md). A path with more rings than
 * `ORIENT_LIMIT` is left as it is: the test is quadratic, and such a path is a
 * hatch, where a wrong hole is not seen.
 */
const ORIENT_LIMIT = 64;
export function orientRings(rings) {
  if (rings.length > ORIENT_LIMIT) {
    return rings;
  }
  return rings.map((ring, index) => {
    let depth = 0;
    for (let other = 0; other < rings.length; other++) {
      if (other !== index && inRing(ring[0], rings[other])) {
        depth++;
      }
    }
    const hole = depth % 2 === 1;
    const clockwise = signedArea(ring) < 0;
    return hole === clockwise ? ring : [...ring].reverse();
  });
}

/**
 * Everything the page draws, by element:
 *
 *   elements  Map from ElementId (text) to
 *             { id, fills: [ring, ...], lines: [polyline, ...], box: [x0, y0, x1, y1], views: [viewId, ...] }
 *             `fills` are closed rings wound for a nonzero fill (orientRings);
 *             `lines` are what the element strokes without filling. An element
 *             that only writes text is not in the map.
 *   views     Map from view id to { id, clip: [x0, y0, x1, y1] | null }: the
 *             sheet's viewports (`/ViewRegion`), each with the box of the first
 *             clip inside it that is smaller than the page - its crop.
 *   marked    how many `/Element` marks the page has at all, drawn or not: 0
 *             means the PDF is not a Revit export with ids.
 *
 * `list` is pdf.js's `{ fnArray, argsArray }`, `OPS` its operator table,
 * `page` the page's box `[x0, y0, x1, y1]` (pdf.js `page.view`).
 */
export function readElements(list, OPS, page = null) {
  const { fnArray: fn, argsArray: args } = list;
  const fills = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const strokes = new Set([OPS.stroke, OPS.closeStroke]);
  const closing = new Set([OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const elements = new Map();
  const views = new Map();
  const seen = new Set();
  const pageArea = page ? Math.abs((page[2] - page[0]) * (page[3] - page[1])) : Infinity;

  let ctm = IDENTITY;
  const saved = [];
  /** The marked-content stack: each `{ element, view }`, inherited from the mark around it. */
  const marks = [];
  const top = () => marks[marks.length - 1] ?? { element: null, view: null };

  for (let i = 0; i < fn.length; i++) {
    const op = fn[i];
    const a = args[i];
    if (op === OPS.save) {
      saved.push(ctm);
    } else if (op === OPS.restore) {
      ctm = saved.pop() ?? ctm;
    } else if (op === OPS.transform) {
      ctm = multiply(ctm, a);
    } else if (op === OPS.paintFormXObjectBegin) {
      saved.push(ctm);
      if (a?.[0]) {
        ctm = multiply(ctm, a[0]);
      }
    } else if (op === OPS.paintFormXObjectEnd) {
      ctm = saved.pop() ?? ctm;
    } else if (op === OPS.beginMarkedContent || op === OPS.beginMarkedContentProps) {
      const around = top();
      const element = elementOf(a?.[0]);
      const view = viewOf(a?.[0]);
      if (element) {
        seen.add(element);
      }
      if (view && !views.has(view)) {
        views.set(view, { id: view, clip: null });
      }
      marks.push({ element: element ?? around.element, view: view ?? around.view });
    } else if (op === OPS.endMarkedContent) {
      marks.pop();
    } else if (op === OPS.constructPath) {
      const paint = a?.[0];
      const data = a?.[1]?.[0];
      if (!data) {
        continue;
      }
      const { element, view } = top();
      if (paint === OPS.endPath) {
        // A clip. The first one in a view region that is smaller than the page is the view's crop.
        const region = view ? views.get(view) : null;
        if (region && !region.clip) {
          const box = boxOf(subpaths(data, ctm).map((s) => s.points));
          if (box && Math.abs((box[2] - box[0]) * (box[3] - box[1])) < pageArea * 0.98) {
            region.clip = box;
          }
        }
        continue;
      }
      const filled = fills.has(paint);
      if (!element || !(filled || strokes.has(paint))) {
        continue;
      }
      const parts = subpaths(data, ctm);
      if (parts.length === 0) {
        continue;
      }
      let entry = elements.get(element);
      if (!entry) {
        entry = { id: element, fills: [], lines: [], box: [Infinity, Infinity, -Infinity, -Infinity], views: [] };
        elements.set(element, entry);
      }
      if (view && !entry.views.includes(view)) {
        entry.views.push(view);
      }
      if (filled) {
        const rings = parts.map((s) => s.points).filter((points) => points.length >= 3);
        entry.fills.push(...orientRings(rings));
        grow(entry.box, rings);
      } else {
        const close = closing.has(paint);
        const lines = parts
          .filter((s) => s.points.length >= 2)
          .map((s) => (s.closed || close ? [...s.points, s.points[0]] : s.points));
        entry.lines.push(...lines);
        grow(entry.box, lines);
      }
    }
  }
  for (const [id, entry] of elements) {
    if (!(entry.box[0] <= entry.box[2])) {
      elements.delete(id);
    }
  }
  return { elements, views, marked: seen.size };
}

function grow(box, lists) {
  for (const points of lists) {
    for (const [x, y] of points) {
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    }
  }
}

function boxOf(lists) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  grow(box, lists);
  return box[0] <= box[2] ? box : null;
}

/** An element's outline as SVG path data in page space: its fills, or its lines when it fills nothing. */
export function pathOf(entry, digits = 2) {
  const n = (v) => Number(v.toFixed(digits));
  const run = (points, close) => `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}${close ? "Z" : ""}`;
  return entry.fills.length > 0
    ? { d: entry.fills.map((ring) => run(ring, true)).join(""), filled: true }
    : { d: entry.lines.map((line) => run(line, false)).join(""), filled: false };
}
