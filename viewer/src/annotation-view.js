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
 * than a pixel nor wider than MAX_PIXELS (three's fat lines, their width in
 * pixels worked out per vertex from its depth: metreWideLines). A line with no
 * width given is drawn DEFAULT_WIDTH wide.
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
/** What no style colours. */
const COLOUR = "#ff7a1a";
/** The widest a line is drawn, in pixels, however near. */
const MAX_PIXELS = 24;
/**
 * The width (metres in the model) of a line whose IfcCurveStyle gives none, or
 * that has no style: a thin pen, 0.18 mm on paper at 1:100 (the converter's own
 * fallback pen), so such lines keep their weight against styled ones as you zoom.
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

function label(t, material, theme) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  const family = t.font ? `"${String(t.font).replace(/"/g, "")}", "Segoe UI", sans-serif` : `"Segoe UI", sans-serif`;
  const font = `${t.italic ? "italic " : ""}${t.bold ? "bold " : ""}${PIXELS * 0.8}px ${family}`;
  context.font = font;
  const lines = String(t.text).split(/\r?\n/);
  const width = Math.max(1, ...lines.map((line) => Math.ceil(context.measureText(line).width)));
  canvas.width = width + 8;
  canvas.height = PIXELS * lines.length;
  context.font = font;
  if (t.background) {
    // A text on a background is drawn in its colours on the canvas, not tinted by the material.
    context.fillStyle = css(inkOf(t.background, theme));
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = css(inkOf(t.colour ?? [0, 0, 0], theme));
  } else {
    // White on the canvas: the material gives the colour, so a selected label can change it.
    context.fillStyle = "#ffffff";
  }
  context.textBaseline = "middle";
  lines.forEach((line, i) => context.fillText(line, 4, PIXELS * (i + 0.5)));
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  const h = t.height * lines.length;
  const w = (h * canvas.width) / canvas.height;
  const [ax, ay] = anchor(t.align);
  const geometry = new THREE.PlaneGeometry(w, h);
  geometry.translate(w * (0.5 - ax), h * (0.5 - ay), 0);
  const mesh = new THREE.Mesh(geometry, material.clone());
  mesh.material.map = texture;
  if (t.background) {
    mesh.material.color.set("#ffffff");
  }
  return mesh;
}

/**
 * A fat-line material whose `linewidth` is metres in the model, not pixels:
 * the width in pixels is worked out per vertex from that vertex's own depth
 * (projectionMatrix[1][1] / w is pixels per metre over half the screen, for
 * perspective and orthographic cameras alike), then kept between 1 and
 * MAX_PIXELS. A drawing seen at a slant is thick where it is near and thin
 * where it is far, as on a sheet; one width for a whole style, measured at its
 * centre, was right only when looking straight at it.
 */
export function metreWideLines(material) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.maxPixels = { value: MAX_PIXELS };
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", "uniform float maxPixels;\nvoid main() {")
      .replace(
        "offset *= linewidth;",
        `float pixelsWide = linewidth * resolution.y * 0.5 * projectionMatrix[ 1 ][ 1 ]
          / max( 1e-6, ( position.y < 0.5 ) ? clipStart.w : clipEnd.w );
        offset *= clamp( pixelsWide, 1.0, maxPixels );`,
      );
  };
  material.customProgramCacheKey = () => "metre-wide-lines";
  return material;
}

/**
 * The drawing of one model's annotations: `{ group, count, labels, left, hit(raycaster), mark, setTheme, dispose }`.
 * `data` is readAnnotations' answer; `model` is the fragments model it belongs to.
 */
export function drawAnnotations(data, model, { theme = "dark" } = {}) {
  const group = new THREE.Group();
  group.name = "IfcAnnotation";
  group.matrixAutoUpdate = false;
  model.object.updateMatrixWorld(true);
  group.matrix.copy(model.object.matrixWorld);

  /** Everything coloured from the file: its own colour, kept for a change of theme. */
  const inked = [];
  const ink = (material, rgb) => {
    material.userData.file = rgb;
    material.color.setRGB(...(inkOf(rgb, theme) ?? [0, 0, 0]), THREE.SRGBColorSpace);
    inked.push(material);
  };

  // ------------------------------------------------------------------- fills
  const fills = new Map();
  for (const annotation of data?.annotations ?? []) {
    for (const f of annotation.fills ?? []) {
      const key = f.colour.join(",");
      if (!fills.has(key)) {
        fills.set(key, { colour: f.colour, positions: [], owners: [] });
      }
      const into = fills.get(key);
      const m = new THREE.Matrix4().fromArray(f.matrix);
      const rings = f.rings.map((r) => {
        const pts = [];
        for (let i = 0; i < r.length; i += 2) {
          pts.push(new THREE.Vector2(r[i], r[i + 1]));
        }
        return pts;
      });
      const [outer, ...holes] = rings;
      const flat = [...outer, ...holes.flat()];
      const v = new THREE.Vector3();
      for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outer, holes)) {
        for (const k of [a, b, c]) {
          v.set(flat[k].x, flat[k].y, 0).applyMatrix4(m);
          into.positions.push(v.x, v.y, v.z);
        }
        into.owners.push(annotation);
      }
    }
  }
  for (const { colour, positions, owners } of fills.values()) {
    if (positions.length === 0) {
      continue;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    // Behind the lines and text in the same plane, which are drawn after it.
    const material = new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2,
    });
    ink(material, colour);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.owners = owners;
    mesh.userData.perFace = 1;
    mesh.renderOrder = 1;
    group.add(mesh);
  }

  // ------------------------------------------------------------------- lines
  const strokes = new Map();
  const into = (style) => {
    if (!strokes.has(style)) {
      strokes.set(style, { positions: [], owners: [] });
    }
    return strokes.get(style);
  };
  for (const annotation of data?.annotations ?? []) {
    const lists = [[-1, annotation.lines ?? []], ...(annotation.strokes ?? []).map((s) => [s.style, s.lines])];
    for (const [style, segments] of lists) {
      if (segments.length === 0) {
        continue;
      }
      const s = into(style);
      for (let i = 0; i < segments.length; i++) {
        s.positions.push(segments[i]);
      }
      for (let i = 0; i < segments.length / 6; i++) {
        s.owners.push(annotation);
      }
    }
  }
  const size = new THREE.Vector2();
  const lines = [];
  for (const [style, { positions, owners }] of strokes) {
    const { colour = null, width: given = 0 } = data?.styles?.[style] ?? {};
    const width = given > 0 ? given : DEFAULT_WIDTH;
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions);
    const material = metreWideLines(new LineMaterial({ linewidth: width, toneMapped: false }));
    if (colour) {
      ink(material, colour);
    } else {
      material.color.set(COLOUR);
    }
    const object = new LineSegments2(geometry, material);
    object.userData.owners = owners;
    object.userData.width = width;
    object.renderOrder = 2;
    object.onBeforeRender = (renderer) => {
      renderer.getSize(size);
      material.resolution.set(size.x, size.y);
    };
    lines.push(object);
    group.add(object);
  }

  // -------------------------------------------------------------------- text
  const textMaterial = new THREE.MeshBasicMaterial({
    color: COLOUR, transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
  });
  let labels = 0;
  let left = 0;
  for (const annotation of data?.annotations ?? []) {
    for (const t of annotation.texts) {
      if (labels >= MAX_LABELS) {
        left++;
        continue;
      }
      const mesh = label(t, textMaterial, theme);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.fromArray(t.matrix);
      mesh.userData.annotation = annotation;
      mesh.renderOrder = 3;
      mesh.userData.fixed = Boolean(t.background);
      if (t.colour && !t.background) {
        ink(mesh.material, t.colour);
        mesh.userData.file = t.colour;
      }
      group.add(mesh);
      labels++;
    }
  }
  group.updateMatrixWorld(true);

  return {
    group,
    /** Around every line, fill and label, in the scene's frame (empty with none). */
    box: new THREE.Box3().setFromObject(group),
    count: data?.annotations?.length ?? 0,
    labels,
    left,
    /** The nearest label, line or fill under the ray: `{ annotation, distance }`, or null. */
    hit(raycaster) {
      if (!group.visible) {
        return null;
      }
      raycaster.params.Line2 = { threshold: 4 };
      for (const object of lines) {
        // A raycast before the first frame: the resolution its width is measured in.
        if (object.material.resolution.x <= 1) {
          object.material.resolution.set(window.innerWidth, window.innerHeight);
        }
      }
      const [found] = raycaster.intersectObject(group, true)
        .filter((h) => !clipped(h.point, raycaster.clippingPlanes));
      if (!found) {
        return null;
      }
      const { userData } = found.object;
      const annotation = userData.annotation ?? userData.owners?.[found.faceIndex ?? 0];
      return annotation ? { annotation, distance: found.distance } : null;
    },
    /** Shows one annotation as selected (or none). */
    mark(annotation, colour) {
      group.traverse((o) => {
        if (o.userData.annotation) {
          if (o.userData.annotation === annotation) {
            o.material.color.set(colour);
          } else if (o.userData.fixed) {
            o.material.color.set("#ffffff");
          } else if (o.userData.file) {
            o.material.color.setRGB(...inkOf(o.userData.file, theme), THREE.SRGBColorSpace);
          } else {
            o.material.color.set(COLOUR);
          }
        }
      });
    },
    /** "light" or "dark": black and white of the file follow it. */
    setTheme(next) {
      theme = next;
      for (const material of inked) {
        material.color.setRGB(...inkOf(material.userData.file, theme), THREE.SRGBColorSpace);
      }
    },
    dispose() {
      group.traverse((o) => {
        o.geometry?.dispose();
        o.material?.map?.dispose();
        o.material?.dispose();
      });
      group.removeFromParent();
    },
  };
}

function clipped(point, planes) {
  return (planes ?? []).some((plane) => plane.distanceToPoint(point) < 0);
}
