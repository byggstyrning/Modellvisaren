/**
 * Draws a model's IfcAnnotations (src/annotations.js read them) the way their
 * styles say: each curve in its IfcCurveStyle's colour and width, its dashes
 * already cut; each IfcAnnotationFillArea filled in its IfcFillAreaStyle's
 * colour, its hatching as lines; each text as a flat label in its
 * IfcTextStyle's colour, font and size, lying in the plane its placement gives
 * - plan text on the floor, elevation text on its wall, as the file says. What
 * no style is given for keeps the viewer's own colour. One group per model,
 * laid where fragments laid the model (autoCoordinate moves every model after
 * the first).
 *
 * Widths are lengths in the model, as IfcCurveStyle gives them, so a line is as
 * wide on screen as it is on the drawing at the zoom shown, and never thinner
 * than a pixel (three's fat lines, their width set for each frame).
 *
 * On the dark theme the file's black and white change places, as in a CAD
 * program: a drawing made for paper is black on white. (A text on a
 * background colour keeps the colours it was drawn in until it is drawn again.)
 *
 * The section cut clips them like the model: the renderer's clipping planes
 * are global. A click on a label, a line or a fill is answered by `hit` with
 * the annotation, which src/viewer.js selects like an element.
 */

import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";

/** Pixels per text line on the canvas a label is drawn on. */
const PIXELS = 64;
/** Labels drawn at most per model; past it the rest are left out and counted. */
export const MAX_LABELS = 20000;
/**
 * How far each kind of annotation is pulled toward the viewer in depth (WebGL
 * polygon offset; negative is nearer): fills in front of a surface they lie on,
 * lines in front of fills, text in front of both.
 */
export const DEPTH = {
  fill: { polygonOffsetFactor: -1, polygonOffsetUnits: -4 },
  line: { polygonOffsetFactor: -1, polygonOffsetUnits: -8 },
  text: { polygonOffsetFactor: -1, polygonOffsetUnits: -12 },
};
/** What no style colours. */
const COLOUR = "#ff7a1a";
/** The widest a line is drawn, in pixels, however near. */
const MAX_PIXELS = 24;
/**
 * The width of a line whose IfcCurveStyle gives none (or that has no style): 0.018 m in
 * the model, a 0.18 mm pen at 1:100 - the converter's own fallback pen. Drawn as 1-pixel
 * hairlines, a drawing's filled-region boundaries and hatching had no weight at all
 * beside the ostskivor's pen-table widths (user, 2026-11-24).
 */
export const DEFAULT_WIDTH = 0.018;

/** Where the text's origin sits in its box, by IfcBoxAlignment. */
function anchor(align) {
  const [v, h] = String(align).includes("-") ? String(align).split("-") : ["bottom", align];
  const x = h === "right" ? 1 : h === "middle" || h === "center" ? 0.5 : 0;
  const y = v === "top" ? 1 : v === "middle" || v === "center" ? 0.5 : 0;
  return [x, y];
}

/**
 * The colour a file colour is drawn in: black and white change places on the
 * dark theme (both ends, so a white masking fill is the dark of the view).
 */
export function inkOf(rgb, theme) {
  if (!rgb) {
    return null;
  }
  if (theme !== "light") {
    const max = Math.max(...rgb);
    const min = Math.min(...rgb);
    if (max < 0.12) {
      return [0.92, 0.92, 0.92];
    }
    if (min > 0.95) {
      return [0.12, 0.12, 0.12];
    }
  }
  return rgb;
}

const css = (rgb) => `rgb(${rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)).join(",")})`;

/** Pixels per metre at a point, for the camera drawing now. */
function pixelsPerMetre(camera, height, point) {
  if (camera.isOrthographicCamera) {
    return (height * camera.zoom) / Math.max(1e-9, camera.top - camera.bottom);
  }
  const distance = Math.max(0.5, camera.position.distanceTo(point));
  return height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * distance);
}

/**
 * Annotations are drawn in CHUNKS: what lies within one CELL (metres, the model's
 * own frame) of the same place goes together, each chunk with its own fills (one
 * mesh per colour), lines (one per style) and text (one mesh per atlas page). A
 * chunk off screen is skipped by three's frustum culling, and LOD() hides what is
 * too small on screen to read. One mesh per label (each with a canvas texture) and
 * lines spanning every sheet made the 154 MB Ostskiva facade drawings 16,170 draw
 * calls a frame against a model's 45 (2026-11-24).
 */
export const CELL = 16;

/**
 * What a chunk shows, by the drawing's SCALE on screen where it is (pixels per metre):
 * nothing when the chunk itself is under `hidden` pixels; its lines from `lines` px/m
 * (an 11 m sheet some 90 pixels wide); its text once a line of it is `text` pixels
 * high. By the chunk's size, bigger chunks drew fine lines from further off; by the
 * size of what is in it, a readable sheet lost its hatching and dimension ticks.
 */
export const LOD = { hidden: 2, lines: 8, text: 4 };

/**
 * A line is drawn as a plain GL line (cheap) until its width is wider than this on
 * screen, then as a fat line (three's LineSegments2: a quad a segment, costly). Fat
 * lines are built only for chunks seen that close. The 154 MB facade drawings have
 * 855,000 segments: all fat, a federated view took seconds a frame (2026-11-24).
 */
export const FAT_PIXELS = 1.5;

/** How far plain lines are pulled toward the viewer, in clip space (they have no polygon offset): in front of the fills. */
const LINE_BIAS = 4e-6;

/** The parts a chunk draws: `radius` its size in pixels, `ppm` pixels per metre at it, `textHeight` its labels' line height in metres. */
export function lodOf(radius, ppm = Infinity, textHeight = Infinity) {
  const shown = radius >= LOD.hidden;
  return {
    shown,
    lines: shown && ppm >= LOD.lines,
    text: shown && textHeight * ppm >= LOD.text,
  };
}

/** The atlas a chunk's labels are drawn on: at most this wide and tall, in canvas pixels; more labels start a new page. */
const ATLAS = 4096;

/**
 * The box an annotation takes, `{ min, max }` in the model's frame: its texts' anchors,
 * its fills' outer rings, its lines' ends (every SAMPLE-th, enough for a box).
 */
const SAMPLE = 8;
export function extentOf(annotation) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const add = (x, y, z) => {
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  };
  for (const t of annotation.texts ?? []) {
    add(t.matrix[12], t.matrix[13], t.matrix[14]);
  }
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  for (const f of annotation.fills ?? []) {
    m.fromArray(f.matrix);
    const r = f.rings?.[0] ?? [];
    for (let i = 0; i + 1 < r.length; i += 2) {
      v.set(r[i], r[i + 1], 0).applyMatrix4(m);
      add(v.x, v.y, v.z);
    }
  }
  const lists = [annotation.lines ?? [], ...(annotation.strokes ?? []).map((x) => x.lines)];
  for (const l of lists) {
    const segments = l.length / 6;
    const step = Math.max(1, Math.floor(segments / 64)) * 6;
    for (let i = 0; i + 5 < l.length; i += step) {
      add(l[i], l[i + 1], l[i + 2]);
      add(l[i + 3], l[i + 4], l[i + 5]);
    }
    if (l.length >= 6) {
      add(l[l.length - 3], l[l.length - 2], l[l.length - 1]);
    }
  }
  return min[0] === Infinity ? { min: [0, 0, 0], max: [0, 0, 0] } : { min, max };
}

/**
 * The annotations by chunk: a Map from a key to `{ annotations }`. A chunk holds
 * annotations of about one size near one another: an annotation goes in the cell of
 * its box's middle, on a grid as coarse as it is big (CELL, 2 CELL, 4 CELL...). Sheets
 * share chunks: one chunk per sheet made 3,551 chunks and 7,000 draw calls; hiding a
 * sheet rebuilds the chunks it is in instead (setHidden). A crop
 * frame round a whole sheet so no longer makes the chunk of a small detail as big as
 * the sheet, which kept it from being culled or simplified on screen.
 */
export function chunksOf(annotations, cell = CELL) {
  const chunks = new Map();
  for (const annotation of annotations) {
    const { min, max } = extentOf(annotation);
    const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    const level = size > cell ? Math.ceil(Math.log2(size / cell)) : 0;
    const grid = cell * 2 ** level;
    const key = `${level}|${[0, 1, 2].map((k) => Math.floor((min[k] + max[k]) / 2 / grid)).join(",")}`;
    if (!chunks.has(key)) {
      chunks.set(key, { annotations: [] });
    }
    chunks.get(key).annotations.push(annotation);
  }
  return chunks;
}

/** The font a label is drawn in on the canvas. */
const fontOf = (t) => {
  const family = t.font ? `"${String(t.font).replace(/"/g, "")}", "Segoe UI", sans-serif` : `"Segoe UI", sans-serif`;
  return `${t.italic ? "italic " : ""}${t.bold ? "bold " : ""}${PIXELS * 0.8}px ${family}`;
};

/**
 * The labels of one chunk, on atlas pages: `[{ mesh, runs }]`. Each page is one
 * canvas texture and one mesh of quads; the text is white on it and the vertex
 * colours give each label its colour, so selecting one (mark) or a change of theme
 * only rewrites colours. A label on a background is drawn in its colours on the
 * canvas, with white vertices. `runs`: `{ annotation, first, count, file, fixed }`,
 * the vertices of each label.
 */
function drawLabels(texts, material, theme, cad = false) {
  const measure = document.createElement("canvas").getContext("2d");
  const boxes = texts.map(({ t, annotation }) => {
    measure.font = fontOf(t);
    const lines = String(t.text).split(/\r?\n/);
    const widths = lines.map((line) => Math.ceil(measure.measureText(line).width));
    const width = Math.min(ATLAS, Math.max(1, ...widths) + 8);
    if (!cad) {
      return { t, annotation, lines, w: width, h: PIXELS * lines.length };
    }
    // CAD: the height is the capital letters' (as AutoCAD and a print draw it), the
    // origin a baseline; lines 5/3 of it apart (MTEXT's default spacing). Drawn as a
    // font box, a DWG's labels came out at little over half their size (2026-11-26).
    const cap = Math.max(1, measure.measureText("H").actualBoundingBoxAscent || PIXELS * 0.56);
    const gap = (cap * 5) / 3;
    const top = Math.ceil(cap * 0.45);
    const last = top + cap + gap * (lines.length - 1);
    const h = Math.min(ATLAS, Math.ceil(last + PIXELS * 0.25));
    return { t, annotation, lines, widths, w: width, h, cad: { cap, gap, top, last, text: width - 8 } };
  });
  // Shelves: left to right, a new row when the line is full, a new page when the canvas is.
  const pages = [];
  let page = null;
  for (const box of boxes) {
    if (!page || (page.x + box.w > ATLAS && page.y + page.row + box.h > ATLAS)) {
      page = { boxes: [], x: 0, y: 0, row: 0, width: 0 };
      pages.push(page);
    }
    if (page.x + box.w > ATLAS) {
      page.x = 0;
      page.y += page.row;
      page.row = 0;
    }
    box.x = page.x;
    box.y = page.y;
    page.x += box.w;
    page.row = Math.max(page.row, box.h);
    page.width = Math.max(page.width, page.x);
    page.boxes.push(box);
  }
  return pages.map((p) => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, p.width);
    canvas.height = Math.max(1, p.y + p.row);
    const context = canvas.getContext("2d");
    context.textBaseline = "middle";
    const positions = [];
    const uvs = [];
    const colours = [];
    const index = [];
    const owners = [];
    const runs = [];
    const corner = new THREE.Vector3();
    const matrix = new THREE.Matrix4();
    for (const box of p.boxes) {
      const { t } = box;
      if (t.background) {
        context.fillStyle = css(inkOf(t.background, theme));
        context.fillRect(box.x, box.y, box.w, box.h);
        context.fillStyle = css(inkOf(t.colour ?? [0, 0, 0], theme));
      } else {
        context.fillStyle = "#ffffff";
      }
      context.font = fontOf(t);
      const [ax, ay] = anchor(t.align);
      // The label's corners about its origin, in metres before `matrix`: (u, v) 0..1 across the box, v up.
      let cornerOf;
      if (box.cad) {
        const { cap, gap, top, last, text } = box.cad;
        context.textBaseline = "alphabetic";
        box.lines.forEach((line, i) =>
          context.fillText(line, box.x + 4 + (text - box.widths[i]) * ax, box.y + top + cap + gap * i));
        context.textBaseline = "middle";
        const s = t.height / cap;
        const ox = 4 + text * ax;
        const oy = top + (last - top) * (1 - ay);
        cornerOf = (u, v) => [(u * box.w - ox) * s, (oy - (1 - v) * box.h) * s];
      } else {
        box.lines.forEach((line, i) => context.fillText(line, box.x + 4, box.y + PIXELS * (i + 0.5)));
        const h = t.height * box.lines.length;
        const w = (h * box.w) / box.h;
        cornerOf = (u, v) => [w * (u - ax), h * (v - ay)];
      }
      matrix.fromArray(t.matrix);
      const first = positions.length / 3;
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const [cx, cy] = cornerOf(u, v);
        corner.set(cx, cy, 0).applyMatrix4(matrix);
        positions.push(corner.x, corner.y, corner.z);
        uvs.push((box.x + u * box.w) / canvas.width, 1 - (box.y + (1 - v) * box.h) / canvas.height);
        colours.push(1, 1, 1);
      }
      index.push(first, first + 1, first + 2, first, first + 2, first + 3);
      owners.push(box.annotation, box.annotation);
      runs.push({ annotation: box.annotation, first, count: 4, file: t.colour ?? null, fixed: Boolean(t.background) });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
    geometry.setIndex(index);
    geometry.computeBoundingSphere();
    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 4;
    texture.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(geometry, material.clone());
    mesh.material.map = texture;
    mesh.userData.owners = owners;
    mesh.renderOrder = 3;
    return { mesh, runs };
  });
}

/**
 * The drawing of one model's annotations: `{ group, count, labels, left, chunks,
 * update(camera, height), setHidden(localIds), hit(raycaster), mark, setTheme, dispose }`.
 * `data` is readAnnotations' answer; `model` is the fragments model it belongs to. Call
 * `update` before each frame: it chooses what each chunk shows (LOD).
 *
 * A chunk is drawn in few calls whatever its colours: one mesh for its fills, one fat
 * line object per line WIDTH, one mesh per atlas page of text, each colour carried by
 * the vertices, the materials shared by every chunk.
 */
/** Whether a file colour is ink without hue - black, white or grey - which the ink colour replaces (setInk). */
export function neutral(rgb) {
  return !rgb || Math.max(...rgb) - Math.min(...rgb) < 0.08;
}

/**
 * `cadText` (a DWG's, src/drawings.js and src/drawing-page.js): a text's height is its
 * capitals' and its origin a baseline, as CAD has them, and text is drawn at every
 * zoom, as CAD and a PDF show it; an IFC sheet's labels keep the font box and the LOD.
 */
export function drawAnnotations(data, model, { theme = "dark", ink = null, markLines = false, linesFrom = LOD.lines, cadText = false } = {}) {
  const group = new THREE.Group();
  group.name = "IfcAnnotation";
  group.matrixAutoUpdate = false;
  model.object.updateMatrixWorld(true);
  group.matrix.copy(model.object.matrixWorld);

  // IN FRONT of a surface in the same plane - an ostskiva's own body, whose face the
  // exporter puts the drawing on - and behind the lines and text (DEPTH).
  const fillMaterial = new THREE.MeshBasicMaterial({
    color: "#ffffff", vertexColors: true, side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, ...DEPTH.fill,
  });
  const lineMaterials = new Map();
  /**
   * The fat-line material for a WIDTH in metres. The width on screen is worked out for
   * each vertex in the shader from its own depth (pixels per metre there: resolution.y
   * x projection[1][1] / 2w), clamped to 1..MAX_PIXELS: a line seen at a slant is wider
   * near and narrower far, as on the drawing. One width for the whole object, from its
   * middle, was only right looking straight at the drawing (user, 2026-11-24).
   */
  const lineMaterial = (width) => {
    if (!lineMaterials.has(width)) {
      const material = new LineMaterial({
        color: 0xffffff, vertexColors: true, linewidth: 1, toneMapped: false, polygonOffset: true, ...DEPTH.line,
      });
      material.uniforms.lineMetres = { value: width };
      material.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace("uniform float linewidth;", "uniform float linewidth;\n\t\tuniform float lineMetres;")
          .replace("offset *= linewidth;", `{
            vec4 at = ( position.y < 0.5 ) ? clipStart : clipEnd;
            float pixels = lineMetres > 0.0
              ? clamp( lineMetres * resolution.y * projectionMatrix[ 1 ][ 1 ] * 0.5 / max( at.w, 1e-6 ), 1.0, ${MAX_PIXELS.toFixed(1)} )
              : linewidth;
            offset *= pixels;
          }`);
      };
      lineMaterials.set(width, material);
    }
    return lineMaterials.get(width);
  };
  const textMaterial = new THREE.MeshBasicMaterial({
    color: "#ffffff", vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
    polygonOffset: true, ...DEPTH.text,
  });
  const thinMaterial = new THREE.LineBasicMaterial({ color: "#ffffff", vertexColors: true, toneMapped: false });
  thinMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>",
      `#include <project_vertex>\n\tgl_Position.z -= ${LINE_BIAS.toExponential()} * gl_Position.w;`);
  };
  const styleOf = (style) => data?.styles?.[style] ?? {};

  /** The colour drawn for a file colour (null: the viewer's own), into `out` (linear). */
  const colour = new THREE.Color();
  const tint = (file) => (file ? colour.setRGB(...inkOf(file, theme), THREE.SRGBColorSpace) : colour.set(COLOUR));

  const size = new THREE.Vector2();
  const centre = new THREE.Vector3();
  const chunks = [];
  let labels = 0;
  let left = 0;
  /** The hosts (localIds) whose annotations are hidden now. */
  let hiddenHosts = new Set();
  let selected = null;

  /** Fills one colour attribute from `runs` (`{ file, first, count }`, in vertices), `fixed` runs white, the selected one in its colour. */
  function paint(array, runs) {
    for (const run of runs) {
      if (selected && run.annotation === selected.annotation && (run.text || (markLines && run.line))) {
        colour.set(selected.colour);
      } else if (ink && !run.fixed && (run.text || (run.line && run.file && neutral(run.file)))) {
        // The ink colour (setInk), as a PDF viewer replaces a document's colours: every label,
        // and black, white and grey lines; coloured lines and the fills keep theirs.
        colour.set(ink);
      } else if (run.fixed) {
        colour.set("#ffffff");
      } else {
        tint(run.file);
      }
      for (let i = run.first; i < run.first + run.count; i++) {
        array[i * 3] = colour.r;
        array[i * 3 + 1] = colour.g;
        array[i * 3 + 2] = colour.b;
      }
    }
  }

  /** The drawing of one chunk, of the annotations whose host is not hidden: its objects, added to `chunk.group`. */
  function build(chunk) {
    for (const object of [...chunk.group.children]) {
      object.geometry.dispose();
      if (object.material === textMaterial || object.material.map) {
        object.material.map?.dispose();
        if (object.material !== textMaterial) {
          object.material.dispose();
        }
      }
      chunk.group.remove(object);
    }
    chunk.parts = [];
    const shown = chunk.annotations.filter((a) => a.host === null || a.host === undefined || !hiddenHosts.has(a.host));

    // Fills: one mesh, vertex colours.
    const positions = [];
    const owners = [];
    const fillRuns = [];
    const v = new THREE.Vector3();
    const m = new THREE.Matrix4();
    for (const annotation of shown) {
      for (const f of annotation.fills ?? []) {
        m.fromArray(f.matrix);
        const rings = f.rings.map((r) => {
          const pts = [];
          for (let i = 0; i < r.length; i += 2) {
            pts.push(new THREE.Vector2(r[i], r[i + 1]));
          }
          return pts;
        });
        const [outer, ...holes] = rings;
        const flat = [...outer, ...holes.flat()];
        const first = positions.length / 3;
        for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outer, holes)) {
          for (const k of [a, b, c]) {
            v.set(flat[k].x, flat[k].y, 0).applyMatrix4(m);
            positions.push(v.x, v.y, v.z);
          }
          owners.push(annotation);
        }
        fillRuns.push({ annotation, file: f.colour, first, count: positions.length / 3 - first });
      }
    }
    if (positions.length > 0) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      const colours = new Float32Array(positions.length);
      paint(colours, fillRuns);
      geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, fillMaterial);
      mesh.userData.owners = owners;
      mesh.renderOrder = 1;
      chunk.group.add(mesh);
      chunk.parts.push({ kind: "fill", object: mesh, runs: fillRuns });
    }

    // Lines: one fat-line object per width, vertex colours (two per segment).
    const byWidth = new Map();
    for (const annotation of shown) {
      const lists = [[-1, annotation.lines ?? []], ...(annotation.strokes ?? []).map((x) => [x.style, x.lines])];
      for (const [style, segments] of lists) {
        if (segments.length === 0) {
          continue;
        }
        const { colour: file = null, width: given = 0 } = styleOf(style);
        const width = given > 0 ? given : DEFAULT_WIDTH;
        if (!byWidth.has(width)) {
          byWidth.set(width, { positions: [], owners: [], runs: [] });
        }
        const into = byWidth.get(width);
        const first = into.positions.length / 3;
        for (let i = 0; i < segments.length; i++) {
          into.positions.push(segments[i]);
        }
        for (let i = 0; i < segments.length / 6; i++) {
          into.owners.push(annotation);
        }
        into.runs.push({ annotation, file, first, count: segments.length / 3, line: true });
      }
    }
    for (const [width, { positions: ends, owners: lineOwners, runs }] of byWidth) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(ends, 3));
      const colours = new Float32Array(ends.length);
      paint(colours, runs);
      geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
      geometry.computeBoundingSphere();
      const thin = new THREE.LineSegments(geometry, thinMaterial);
      thin.userData.owners = lineOwners;
      thin.userData.perSegment = true;
      thin.renderOrder = 2;
      chunk.group.add(thin);
      chunk.parts.push({ kind: "line", object: thin, fat: null, width, runs, owners: lineOwners });
    }

    // Text: atlas pages.
    // Which labels are drawn at all (MAX_LABELS a model) is decided once, at the first
    // build, over every annotation of the chunk: a rebuild after a hide (setHidden) draws
    // the same ones again, never those the cap left out.
    if (!chunk.allowed) {
      chunk.allowed = new Set();
      for (const annotation of chunk.annotations) {
        for (const t of annotation.texts ?? []) {
          if (labels >= MAX_LABELS) {
            left++;
            continue;
          }
          chunk.allowed.add(t);
          labels++;
        }
      }
      chunk.labels = chunk.allowed.size;
    }
    const texts = [];
    for (const annotation of shown) {
      for (const t of annotation.texts ?? []) {
        if (chunk.allowed.has(t)) {
          texts.push({ t, annotation });
        }
      }
    }
    if (texts.length > 0) {
      for (const page of drawLabels(texts, textMaterial, theme, cadText)) {
        for (const run of page.runs) {
          run.text = true;
        }
        paint(page.mesh.geometry.getAttribute("color").array, page.runs);
        page.mesh.geometry.getAttribute("color").needsUpdate = true;
        chunk.group.add(page.mesh);
        chunk.parts.push({ kind: "text", object: page.mesh, runs: page.runs });
      }
    }
    show(chunk, chunk.lod, chunk.ppm ?? 0);
  }

  /** The fat-line object for a line part, built the first time it is needed (a chunk seen close). */
  function fatOf(chunk, part) {
    if (part.fat) {
      return part.fat;
    }
    const { width } = part;
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(part.object.geometry.getAttribute("position").array);
    geometry.setColors(part.object.geometry.getAttribute("color").array);
    geometry.computeBoundingSphere();
    const material = lineMaterial(width);
    const fat = new LineSegments2(geometry, material);
    fat.userData.owners = part.owners;
    fat.renderOrder = 2;
    fat.visible = false;
    fat.onBeforeRender = (renderer, _scene, camera) => {
      renderer.getSize(size);
      material.resolution.set(size.x, size.y);
      // The width is the shader's, per vertex; this is only what a raycast measures against.
      centre.copy(geometry.boundingSphere.center).applyMatrix4(fat.matrixWorld);
      material.linewidth = Math.min(MAX_PIXELS, Math.max(1, width * pixelsPerMetre(camera, size.y, centre)));
    };
    chunk.group.add(fat);
    part.fat = fat;
    return fat;
  }

  /**
   * What a chunk shows, by `lod` and `ppm` (pixels per metre at it): fills always, lines
   * plain or fat by their width on screen, text. Returns whether anything changed.
   */
  function show(chunk, lod, ppm) {
    let changed = false;
    const set = (object, on) => {
      if (object && object.visible !== on) {
        object.visible = on;
        changed = true;
      }
    };
    for (const part of chunk.parts) {
      if (part.kind === "line") {
        // linesFrom 0 is a DWG's (src/drawings.js): hairlines, one pixel at every zoom, as CAD shows model space.
        const fat = linesFrom > 0 && lod.lines && part.width * ppm > FAT_PIXELS;
        if (fat) {
          fatOf(chunk, part);
        }
        set(part.object, lod.lines && !fat);
        set(part.fat, fat);
      } else if (part.kind === "text") {
        set(part.object, lod.text);
      }
    }
    return changed;
  }

  /** Every chunk's colours again (theme, selection): `kinds` the parts to repaint. */
  function repaint(kinds) {
    for (const chunk of chunks) {
      for (const part of chunk.parts) {
        if (!kinds.includes(part.kind)) {
          continue;
        }
        if (part.kind === "line") {
          const attribute = part.object.geometry.getAttribute("color");
          paint(attribute.array, part.runs);
          attribute.needsUpdate = true;
          part.fat?.geometry.setColors(attribute.array);
        } else {
          const attribute = part.object.geometry.getAttribute("color");
          paint(attribute.array, part.runs);
          attribute.needsUpdate = true;
        }
      }
    }
  }

  for (const { annotations } of chunksOf(data?.annotations ?? []).values()) {
    const chunk = {
      group: new THREE.Group(), annotations, parts: [], sphere: new THREE.Sphere(), lod: lodOf(Infinity),
      hosts: new Set(annotations.map((a) => a.host).filter((h) => h !== null && h !== undefined)),
    };
    chunk.group.name = "IfcAnnotation chunk";
    const box = new THREE.Box3();
    const heights = [];
    for (const annotation of annotations) {
      const { min, max } = extentOf(annotation);
      box.expandByPoint(new THREE.Vector3(...min)).expandByPoint(new THREE.Vector3(...max));
      for (const t of annotation.texts ?? []) {
        heights.push(t.height);
      }
    }
    heights.sort((a, b) => a - b);
    // Its labels' line height (the median): text shows once that is readable.
    chunk.textHeight = heights[heights.length >> 1] ?? Infinity;
    // A text's box is its anchor: give the chunk room for its labels.
    box.getBoundingSphere(chunk.sphere);
    chunk.sphere.radius = Math.max(chunk.sphere.radius, 0.5);
    build(chunk);
    chunks.push(chunk);
    group.add(chunk.group);
  }
  group.updateMatrixWorld(true);

  let sceneBox = null;
  const world = new THREE.Vector3();
  /** Hidden by the LOD or the filter: not hit either. */
  const isShown = (object) => {
    for (let o = object; o; o = o.parent) {
      if (!o.visible) {
        return false;
      }
    }
    return true;
  };

  return {
    group,
    count: data?.annotations?.length ?? 0,
    labels,
    left,
    /** The chunks, for the bench: `{ group, annotations, parts, sphere, lod, hosts }`. */
    chunks,
    /**
     * The scene box the drawing takes (THREE.Box3), for a fit and for the near and far
     * planes: with few elements, text and lines beyond the elements' own box were cut off.
     */
    box() {
      // Read for every frame (the near and far planes); the drawing does not move, so once.
      if (!sceneBox) {
        group.updateMatrixWorld(true);
        sceneBox = new THREE.Box3();
        const corner = new THREE.Box3();
        for (const chunk of chunks) {
          chunk.sphere.getBoundingBox(corner);
          sceneBox.union(corner.applyMatrix4(group.matrixWorld));
        }
      }
      return sceneBox;
    },
    /** Lays the drawing where `matrix` (THREE.Matrix4, its frame to the scene) says: a DWG placed again once a model opens. */
    place(matrix) {
      group.matrix.copy(matrix);
      group.matrixWorldNeedsUpdate = true;
      group.updateMatrixWorld(true);
      sceneBox = null;
    },
    /**
     * Before a frame: each chunk shows what its size on screen allows (LOD). Returns
     * whether anything changed.
     */
    update(camera, height) {
      if (!group.visible) {
        return false;
      }
      let changed = false;
      for (const chunk of chunks) {
        world.copy(chunk.sphere.center).applyMatrix4(group.matrixWorld);
        const ppm = pixelsPerMetre(camera, height, world);
        // Culled or not as a whole by its sphere (three's frustum test); its detail by what is in it.
        const lod = lodOf(chunk.sphere.radius * ppm, ppm, chunk.textHeight);
        // A DWG's lines are its drawing: drawn from further off than a sheet's (linesFrom, px/m).
        lod.lines = lod.shown && ppm >= linesFrom;
        if (cadText) {
          lod.text = lod.shown;
        }
        chunk.lod = lod;
        chunk.ppm = ppm;
        if (chunk.group.visible !== lod.shown) {
          chunk.group.visible = lod.shown;
          changed = true;
        }
        if (lod.shown && show(chunk, lod, ppm)) {
          changed = true;
        }
      }
      return changed;
    },
    /**
     * The annotations of the elements hidden in the model (`hidden`, a Set of localIds:
     * Isolera, a filter, Dölj, showOnlyGuids) go with them: the chunks holding a
     * drawing whose host changed are drawn again without it. Returns whether anything changed.
     */
    setHidden(hidden) {
      const next = new Set();
      for (const chunk of chunks) {
        for (const host of chunk.hosts) {
          if (hidden.has(host)) {
            next.add(host);
          }
        }
      }
      let changed = false;
      for (const chunk of chunks) {
        if ([...chunk.hosts].some((host) => hiddenHosts.has(host) !== next.has(host))) {
          changed = true;
          chunk.rebuild = true;
        }
      }
      hiddenHosts = next;
      for (const chunk of chunks) {
        if (chunk.rebuild) {
          chunk.rebuild = false;
          build(chunk);
        }
      }
      return changed;
    },
    /** The nearest label, line or fill under the ray that is drawn now: `{ annotation, distance }`, or null. */
    hit(raycaster, { lineThreshold = 0.03 } = {}) {
      if (!group.visible) {
        return null;
      }
      raycaster.params.Line2 = { threshold: 4 };
      // Plain lines: a few centimetres either side (their threshold is in metres), or what the caller says.
      raycaster.params.Line = { threshold: lineThreshold };
      for (const material of lineMaterials.values()) {
        // A raycast before the first frame: the resolution its width is measured in.
        if (material.resolution.x <= 1) {
          material.resolution.set(window.innerWidth, window.innerHeight);
        }
      }
      const [found] = raycaster.intersectObject(group, true)
        .filter((h) => isShown(h.object) && !clipped(h.point, raycaster.clippingPlanes));
      if (!found) {
        return null;
      }
      const { userData } = found.object;
      // A plain line answers with its segment's first vertex, a mesh or a fat line with a face.
      const at = userData.perSegment ? Math.floor((found.index ?? 0) / 2) : found.faceIndex ?? 0;
      const annotation = userData.owners?.[at];
      return annotation ? { annotation, distance: found.distance } : null;
    },
    /** Shows one annotation as selected (or none): its text in `colour`. */
    mark(annotation, markColour) {
      selected = annotation ? { annotation, colour: markColour } : null;
      repaint(markLines ? ["text", "line"] : ["text"]);
    },
    /** Text and black, white or grey lines in `next` (a CSS colour, "#000000" for black), or null for the file's colours on the theme. */
    setInk(next) {
      ink = next || null;
      repaint(["text", "line"]);
    },
    /** "light" or "dark": black and white of the file follow it. */
    setTheme(next) {
      theme = next;
      repaint(["fill", "line", "text"]);
    },
    dispose() {
      group.traverse((o) => {
        o.geometry?.dispose();
        if (o.material && o.material !== textMaterial && o.material.map) {
          o.material.map.dispose();
          o.material.dispose();
        }
      });
      fillMaterial.dispose();
      textMaterial.dispose();
      thinMaterial.dispose();
      for (const material of lineMaterials.values()) {
        material.dispose();
      }
      group.removeFromParent();
    },
  };
}

function clipped(point, planes) {
  return (planes ?? []).some((plane) => plane.distanceToPoint(point) < 0);
}
