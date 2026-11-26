/**
 * DWG and DXF drawings in the view, beside the models and the scans.
 *
 * The app reads the drawing (app/Services/Drawings/DrawingReader.cs) and hands
 * the page JSON in the shape of a model's IfcAnnotations: per entity its lines
 * by style, its texts and its fills, in the drawing's own coordinates (metres,
 * Z up) less `origin`. It is drawn by the annotations' own renderer
 * (annotation-view.js), so lines, text, fills, the level of detail and the
 * theme's black and white work as they do for an IfcAnnotation.
 *
 * Placed as a point cloud is (BESLUT 3): by its own coordinates, in the first
 * model's when one is open. Nothing bridges two coordinate systems.
 */

import * as THREE from "three";
import { drawAnnotations } from "./annotation-view.js";

export function createDrawings({ scene, theme = "dark", ink = null }) {
  const drawings = new Map();
  let placement = new THREE.Matrix4();

  /** The drawing's frame (metres, Z up, less its origin) to the scene. */
  function matrixOf(drawing) {
    const [x, y, z] = drawing.data.origin ?? [0, 0, 0];
    return placement.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z));
  }

  return {
    drawings,
    /** Adds a drawing: `{ id, name, data }` (the reader's JSON). */
    add({ id, name, data }) {
      const holder = new THREE.Object3D();
      holder.matrixAutoUpdate = false;
      const drawing = { id, name, data, visible: true, view: null };
      holder.matrix.copy(matrixOf(drawing));
      holder.updateMatrixWorld(true);
      drawing.view = drawAnnotations(data, { object: holder }, { theme, ink, markLines: true, linesFrom: 0, hairlines: true });
      drawing.view.group.name = "Drawing";
      scene.add(drawing.view.group);
      drawings.set(id, drawing);
      return drawing;
    },
    /** Where project coordinates (metres, Z up) go in the scene: the clouds' placement (viewer.js placeClouds). */
    place(matrix) {
      placement = matrix.clone();
      for (const drawing of drawings.values()) {
        drawing.view.place(matrixOf(drawing));
      }
    },
    setVisible(id, on) {
      const drawing = drawings.get(id);
      if (drawing) {
        drawing.visible = Boolean(on);
        drawing.view.group.visible = drawing.visible;
      }
    },
    /** Each drawing's level of detail, before a frame. */
    update(camera, height) {
      for (const drawing of drawings.values()) {
        drawing.view.update(camera, height);
      }
    },
    /** The nearest entity under the ray: `{ drawing, annotation, distance }`, or null. */
    hit(raycaster, metresPerPixel = () => 0.03) {
      let best = null;
      for (const drawing of drawings.values()) {
        if (!drawing.visible) {
          continue;
        }
        // A line is hit within a few pixels of it, whatever the zoom.
        const centre = drawing.view.box().getCenter(new THREE.Vector3());
        const found = drawing.view.hit(raycaster, { lineThreshold: 4 * metresPerPixel(centre) });
        if (found && (!best || found.distance < best.distance)) {
          best = { ...found, drawing };
        }
      }
      return best;
    },
    mark(annotation, colour) {
      for (const drawing of drawings.values()) {
        drawing.view.mark(drawing.data.annotations.includes(annotation) ? annotation : null, colour);
      }
    },
    setTheme(next) {
      theme = next;
      for (const drawing of drawings.values()) {
        drawing.view.setTheme(next);
      }
    },
    setInk(next) {
      ink = next;
      for (const drawing of drawings.values()) {
        drawing.view.setInk(next);
      }
    },
    clear() {
      for (const drawing of drawings.values()) {
        drawing.view.dispose();
      }
      drawings.clear();
    },
  };
}
