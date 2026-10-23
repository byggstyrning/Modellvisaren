/**
 * Draws a model's IfcAnnotations (src/annotations.js read them): each text as
 * a flat label lying in the plane its IfcTextLiteral's placement gives - plan
 * text on the floor, elevation text on its wall, as the file says - and every
 * curve as a line. One group per model, laid where fragments laid the model
 * (autoCoordinate moves every model after the first).
 *
 * The section cut clips them like the model: the renderer's clipping planes
 * are global. A click on a label is answered by `hit` with the annotation's
 * express id, which src/viewer.js selects like an element.
 */

import * as THREE from "three";

/** Pixels per text line on the canvas a label is drawn on. */
const PIXELS = 64;
/** Labels drawn at most per model; past it the rest are left out and counted. */
export const MAX_LABELS = 20000;
const COLOUR = "#ff7a1a";

/** Where the text's origin sits in its box, by IfcBoxAlignment. */
function anchor(align) {
  const [v, h] = String(align).includes("-") ? String(align).split("-") : ["bottom", align];
  const x = h === "right" ? 1 : h === "middle" || h === "center" ? 0.5 : 0;
  const y = v === "top" ? 1 : v === "middle" || v === "center" ? 0.5 : 0;
  return [x, y];
}

function label(text, height, align, material) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  const font = `${PIXELS * 0.8}px "Segoe UI", sans-serif`;
  context.font = font;
  const lines = String(text).split(/\r?\n/);
  const width = Math.max(1, ...lines.map((line) => Math.ceil(context.measureText(line).width)));
  canvas.width = width + 8;
  canvas.height = PIXELS * lines.length;
  context.font = font;
  // White on the canvas: the material gives the colour, so a selected label can change it.
  context.fillStyle = "#ffffff";
  context.textBaseline = "middle";
  lines.forEach((line, i) => context.fillText(line, 4, PIXELS * (i + 0.5)));
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  const h = height * lines.length;
  const w = (h * canvas.width) / canvas.height;
  const [ax, ay] = anchor(align);
  const geometry = new THREE.PlaneGeometry(w, h);
  geometry.translate(w * (0.5 - ax), h * (0.5 - ay), 0);
  const mesh = new THREE.Mesh(geometry, material.clone());
  mesh.material.map = texture;
  return mesh;
}

/**
 * The drawing of one model's annotations: `{ group, count, hit(raycaster), dispose() }`.
 * `data` is readAnnotations' answer; `model` is the fragments model it belongs to.
 */
export function drawAnnotations(data, model) {
  const group = new THREE.Group();
  group.name = "IfcAnnotation";
  group.matrixAutoUpdate = false;
  model.object.updateMatrixWorld(true);
  group.matrix.copy(model.object.matrixWorld);

  const textMaterial = new THREE.MeshBasicMaterial({
    color: COLOUR, transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
  });
  const segments = [];
  const owners = [];
  let labels = 0;
  let left = 0;
  for (const annotation of data?.annotations ?? []) {
    for (const t of annotation.texts) {
      if (labels >= MAX_LABELS) {
        left++;
        continue;
      }
      const mesh = label(t.text, t.height, t.align, textMaterial);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.fromArray(t.matrix);
      mesh.userData.annotation = annotation;
      group.add(mesh);
      labels++;
    }
    for (let i = 0; i < annotation.lines.length; i++) {
      segments.push(annotation.lines[i]);
    }
    for (let i = 0; i < annotation.lines.length / 6; i++) {
      owners.push(annotation);
    }
  }
  if (segments.length > 0) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(segments, 3));
    const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: COLOUR, toneMapped: false }));
    lines.userData.owners = owners;
    group.add(lines);
  }
  group.updateMatrixWorld(true);

  return {
    group,
    count: data?.annotations?.length ?? 0,
    labels,
    left,
    /** The nearest label or line under the ray: `{ annotation, distance }`, or null. */
    hit(raycaster) {
      if (!group.visible) {
        return null;
      }
      raycaster.params.Line = { threshold: 0.05 };
      const [found] = raycaster.intersectObject(group, true)
        .filter((h) => !clipped(h.point, raycaster.clippingPlanes));
      if (!found) {
        return null;
      }
      const annotation = found.object.userData.annotation
        ?? found.object.userData.owners?.[Math.floor((found.index ?? 0) / 2)];
      return annotation ? { annotation, distance: found.distance } : null;
    },
    /** Shows one annotation as selected (or none). */
    mark(annotation, colour) {
      group.traverse((o) => {
        if (o.userData.annotation) {
          o.material.color.set(o.userData.annotation === annotation ? colour : COLOUR);
        }
      });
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
