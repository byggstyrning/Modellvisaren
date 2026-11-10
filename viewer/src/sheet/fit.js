/**
 * Where the model lies on a sheet: each plan view fitted to the model, and an
 * element's footprint laid on the sheet through that fit.
 *
 * An element the sheet draws under its ElementId needs none of this: its
 * outline is what the sheet draws (pdf-elements.js). But a sheet draws far
 * from everything that lies within it: a room without a fill, a ceiling on a
 * floor plan, a slab under the walls. For those rows of the table the outline
 * comes from the MODEL, and has to be put on the sheet.
 *
 * The elements the sheet does draw say where: each is a pair, its box on the
 * sheet and its box in the model. A plan view is the model seen from above at
 * a scale, so from the pairs of one view come one scale, one of the eight ways
 * a plan can be turned and mirrored, and one offset. Nothing is assumed about
 * the sheet's scale or the project's coordinates: a view the pairs do not
 * agree on (a section, an elevation, a 3D view) gets no fit, and nothing is
 * laid on it.
 *
 * Pure: points and boxes in, numbers and path data out; test/fit.test.mjs
 * asserts on it. The model's frame is the viewer's: metres, Y up, the IFC's
 * X and Y being x and -z. A plan point is `[x, -z]`, so it reads as the IFC's.
 */

/** A scene point or box corner `[x, y, z]` as a plan point `[u, v]` (the IFC's X and Y). */
export const plan = (point) => [point[0], -point[2]];

/** The eight ways a plan lies on a sheet: four quarter turns, each also mirrored. */
const TURNS = [
  [1, 0, 0, 1], [0, 1, -1, 0], [-1, 0, 0, -1], [0, -1, 1, 0],
  [1, 0, 0, -1], [0, 1, 1, 0], [-1, 0, 0, 1], [0, -1, -1, 0],
];

/** Too few pairs to trust: a fit of three elements fits anything. */
const MIN_PAIRS = 8;
/** A view is fitted when half its pairs land within this of where the sheet draws them, in metres. */
const MAX_RESIDUAL = 0.35;

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? NaN : sorted[Math.floor(sorted.length / 2)];
};

export function quantile(values, share) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? NaN : sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(share * (sorted.length - 1))))];
}

/** A plan point on the sheet, through a fit. */
export function toSheet(fit, [u, v]) {
  const [a, b, c, d] = fit.turn;
  return [fit.scale * (a * u + b * v) + fit.offset[0], fit.scale * (c * u + d * v) + fit.offset[1]];
}

/**
 * The fit of one view from its pairs `[{ sheet: [x, y], model: [u, v] }]`
 * (centres: points on the sheet, metres in plan):
 * `{ scale, turn, offset, residual, pairs }`, `scale` in points per metre and
 * `residual` the median distance, in metres, between where a pair's element is
 * drawn and where the fit puts it. Null when the pairs are too few or do not
 * agree.
 */
export function fitView(pairs) {
  if (pairs.length < MIN_PAIRS) {
    return null;
  }
  // The scale: how far apart two elements are on the sheet over how far apart they are in the
  // model. The median over many couples, so a few elements drawn elsewhere (a legend) do not count.
  const ratios = [];
  const step = Math.max(1, Math.floor(pairs.length / 60));
  for (let i = 0; i < pairs.length; i += step) {
    for (let j = i + step; j < pairs.length; j += step) {
      const apart = Math.hypot(pairs[i].model[0] - pairs[j].model[0], pairs[i].model[1] - pairs[j].model[1]);
      if (apart > 1) {
        ratios.push(Math.hypot(pairs[i].sheet[0] - pairs[j].sheet[0], pairs[i].sheet[1] - pairs[j].sheet[1]) / apart);
      }
    }
  }
  const scale = median(ratios);
  if (!(scale > 0)) {
    return null;
  }
  let best = null;
  for (const turn of TURNS) {
    const [a, b, c, d] = turn;
    const turned = pairs.map(({ model: [u, v] }) => [scale * (a * u + b * v), scale * (c * u + d * v)]);
    const offset = [
      median(pairs.map((pair, i) => pair.sheet[0] - turned[i][0])),
      median(pairs.map((pair, i) => pair.sheet[1] - turned[i][1])),
    ];
    const residual = median(pairs.map((pair, i) =>
      Math.hypot(pair.sheet[0] - turned[i][0] - offset[0], pair.sheet[1] - turned[i][1] - offset[1]))) / scale;
    if (!best || residual < best.residual) {
      best = { scale, turn, offset, residual, pairs: pairs.length };
    }
  }
  return best.residual <= MAX_RESIDUAL ? best : null;
}

/** Whether a pair lies where a fit puts it: within three times the fit's own residual, and never less than 0.3 m. */
export function agrees(pair, fit) {
  const [x, y] = toSheet(fit, pair.model);
  return Math.hypot(x - pair.sheet[0], y - pair.sheet[1]) <= Math.max(fit.residual * 3, 0.3) * fit.scale;
}

/**
 * A view fitted with several models open, each tried by itself: `candidates`
 * is `[{ model, pairs }]`, the pairs of each model with the view's elements.
 *
 * A sheet is ONE Revit file's, and its ElementIds mean that file's elements.
 * Another model open beside it (the structure beside the architecture) numbers
 * its own elements, and where a number of its happens to be one the sheet
 * draws, the pair lies anywhere. So the models are never pooled: the view takes
 * the fit of the model with the most pairs that fit at all, and every model is
 * then counted against it. `{ fit, model, agreeing, tallies }`: the pairs of
 * the fitted model that lie where the fit puts them, and per model how many of
 * its pairs there are and how many agree. Null when no model fits.
 */
export function fitModels(candidates) {
  let best = null;
  for (const { model, pairs } of candidates) {
    const fit = fitView(pairs);
    if (fit && (!best || pairs.length > best.pairs.length)) {
      best = { fit, model, pairs };
    }
  }
  if (!best) {
    return null;
  }
  const tallies = new Map();
  for (const { model, pairs } of candidates) {
    tallies.set(model, { pairs: pairs.length, agreeing: pairs.filter((pair) => agrees(pair, best.fit)).length });
  }
  return { fit: best.fit, model: best.model, agreeing: best.pairs.filter((pair) => agrees(pair, best.fit)), tallies };
}

/**
 * The models whose ElementIds a sheet does not mean: those that share numbers
 * with what the sheet draws, of which fewer than half lie where the sheet's
 * fitted views put them. `tallies` is one Map per fitted view, as fitModels
 * gives them. A model with no number in common is not among them: nothing says
 * it is another file's, and nothing of it is claimed to be drawn.
 */
export function foreignModels(tallies) {
  const total = new Map();
  for (const view of tallies) {
    for (const [model, { pairs, agreeing }] of view) {
      const sum = total.get(model) ?? { pairs: 0, agreeing: 0 };
      sum.pairs += pairs;
      sum.agreeing += agreeing;
      total.set(model, sum);
    }
  }
  return new Set([...total].filter(([, sum]) => sum.pairs > 0 && sum.agreeing * 2 < sum.pairs).map(([model]) => model));
}

/**
 * The heights a fitted view shows, from the model boxes of the elements it
 * draws (`[{ min: [x, y, z], max }]`): `[low, high]` in metres. A plan draws
 * one storey, and what lies on another is not on it though it lies within its
 * outline. Low is where most of them stand; high is where the TALLEST of them
 * reach, bar a few: most of what a plan draws is low (doors, furniture), and
 * with a high of "most of them" the storey ended at the door heads and the
 * ceilings above were left out (A-40-1-110-00: 2.35 m).
 */
export function heightBand(boxes) {
  return [quantile(boxes.map((box) => box.min[1]), 0.1), quantile(boxes.map((box) => box.max[1]), 0.97)];
}

/** Whether an element with this model box belongs to a view: its middle within the view's heights, and its centre on the sheet within the view's crop. */
export function inView(box, fit, band, clip, slack = 0.2) {
  const middle = (box.min[1] + box.max[1]) / 2;
  if (middle < band[0] - slack || middle > band[1] + slack) {
    return false;
  }
  const [x, y] = toSheet(fit, plan([(box.min[0] + box.max[0]) / 2, 0, (box.min[2] + box.max[2]) / 2]));
  return !clip || (x >= clip[0] && x <= clip[2] && y >= clip[1] && y <= clip[3]);
}

/** An element with more triangles than this is laid as its box: a footprint of a chair's every screw is not worth its path. */
const MAX_TRIANGLES = 20000;

/** A model box on the sheet, as a rectangle's path and box. */
export function boxOutline(box, fit, digits = 2) {
  const corners = [[box.min[0], box.min[2]], [box.max[0], box.min[2]], [box.max[0], box.max[2]], [box.min[0], box.max[2]]]
    .map(([x, z]) => toSheet(fit, plan([x, 0, z])));
  const n = (value) => Number(value.toFixed(digits));
  const d = `M${corners.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`;
  const xs = corners.map((corner) => corner[0]);
  const ys = corners.map((corner) => corner[1]);
  return { fill: d, edge: d, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}

/**
 * An element's footprint on the sheet, from its triangles in the scene
 * (`Float32Array`, nine numbers a triangle): `{ fill, edge, box }`, SVG path
 * data in the sheet's space.
 *
 * Only the faces that look UP are projected: seen from above they cover the
 * element exactly once where it is a plain solid, so `fill` is their triangles,
 * all wound the same way and filled nonzero - no polygon is ever united. `edge`
 * is the edges only one of them has: the outline, and that of any hole.
 * An element with nothing facing up (or too much of everything) is its box.
 */
export function footprint(triangles, fit, box, digits = 2) {
  const count = triangles.length / 9;
  if (count === 0 || count > MAX_TRIANGLES) {
    return boxOutline(box, fit, digits);
  }
  const n = (value) => Number(value.toFixed(digits));
  const fills = [];
  const edges = new Map();
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < triangles.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = triangles.subarray(i, i + 9);
    // The face's normal, upward part: (b - a) x (c - a), its y.
    const up = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const size = Math.hypot(bx - ax, by - ay, bz - az) * Math.hypot(cx - ax, cy - ay, cz - az);
    if (!(up > size * 1e-3)) {
      continue;
    }
    let points = [[ax, 0, az], [bx, 0, bz], [cx, 0, cz]].map((point) => toSheet(fit, plan(point)).map(n));
    const area = (points[1][0] - points[0][0]) * (points[2][1] - points[0][1]) - (points[2][0] - points[0][0]) * (points[1][1] - points[0][1]);
    if (area === 0) {
      continue;
    }
    if (area < 0) {
      points = [points[0], points[2], points[1]];
    }
    fills.push(`M${points.map(([x, y]) => `${x} ${y}`).join("L")}Z`);
    for (let k = 0; k < 3; k++) {
      const p = points[k];
      const q = points[(k + 1) % 3];
      bounds[0] = Math.min(bounds[0], p[0]);
      bounds[1] = Math.min(bounds[1], p[1]);
      bounds[2] = Math.max(bounds[2], p[0]);
      bounds[3] = Math.max(bounds[3], p[1]);
      const forward = `${p[0]} ${p[1]}L${q[0]} ${q[1]}`;
      const back = `${q[0]} ${q[1]}L${p[0]} ${p[1]}`;
      // An edge two faces share runs once each way: it is inside, and goes.
      if (edges.has(back)) {
        edges.delete(back);
      } else {
        edges.set(forward, (edges.get(forward) ?? 0) + 1);
      }
    }
  }
  if (fills.length === 0) {
    return boxOutline(box, fit, digits);
  }
  return { fill: fills.join(""), edge: [...edges.keys()].map((edge) => `M${edge}`).join(""), box: bounds };
}
