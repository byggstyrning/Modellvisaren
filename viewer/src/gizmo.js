/**
 * The section gizmo: the cut drawn in the model - the outline of a plane the
 * size of the model - with a double arrow through its middle that is grabbed
 * and dragged to move the cut. src/viewer.js owns the cut; this draws it and
 * says whether a pointer is on the arrow.
 *
 * It goes in the engine's OVERLAY (engine.overlay), drawn on top of the
 * model. It has no fill: the cut faces, filled where the cut goes through
 * material (caps.js), show where the cut is; the outline shows how far it
 * reaches.
 *
 * UNCLIPPED ON PURPOSE. The cut is a GLOBAL renderer clipping plane, and three
 * applies those to every material that carries the clipping shader chunks -
 * which every built-in material does. The gizmo lies exactly in the cut, so a
 * built-in material would flicker in and out of it, and the arrow's far half
 * would be cut off. A ShaderMaterial without the clipping chunks is never
 * clipped, so the gizmo is drawn with those.
 */

import * as THREE from "three";

const VERTEX = /* glsl */ `
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 colour;
  uniform float opacity;
  void main() {
    gl_FragColor = vec4(colour, opacity);
  }
`;

function flat(colour, opacity, { depthTest = true } = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      colour: { value: new THREE.Color(colour) },
      opacity: { value: opacity },
    },
    transparent: opacity < 1,
    depthWrite: false,
    depthTest,
    side: THREE.DoubleSide,
    // Explicit: no clipping chunks in the shader, so the cut never cuts this.
    clipping: false,
  });
}

/** The layer of the arrows' finger-sized grab volumes: hit by a touch only. */
const TOUCH_LAYER = 1;

/** A raycaster that reaches the finger grab volumes for a touch, and only then. */
function reach(raycaster, touch) {
  raycaster.layers.set(0);
  if (touch) {
    raycaster.layers.enable(TOUCH_LAYER);
  }
}

/**
 * A double arrow along local +Z, with an invisible, wider volume to catch the mouse, and a
 * wider one still for a finger: on layer 1, which only a touch's raycast includes
 * (TOUCH_LAYER), so the mouse grabs exactly as before. A fingertip covers about 44 px.
 */
function buildArrow(material) {
  const arrow = new THREE.Object3D();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.4, 12), material);
  shaft.rotation.x = Math.PI / 2;
  const headUp = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 20), material);
  headUp.rotation.x = Math.PI / 2;
  headUp.position.z = 0.85;
  const headDown = headUp.clone();
  headDown.rotation.x = -Math.PI / 2;
  headDown.position.z = -0.85;
  const grab = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 2.1, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  grab.rotation.x = Math.PI / 2;
  const fingerGrab = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.5, 2.4, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  fingerGrab.rotation.x = Math.PI / 2;
  fingerGrab.layers.set(TOUCH_LAYER);
  for (const part of [shaft, headUp, headDown]) {
    part.renderOrder = 12;
  }
  arrow.add(shaft, headUp, headDown, grab, fingerGrab);
  return arrow;
}

/**
 * The arrows that resize a section box: on each axis one on each of its two sides,
 * drawn over the model, keeping their size on screen as the camera moves. Any of the
 * axes can have them at once.
 */
export function createBoxHandles(scene) {
  /** The usual colours of the axes: IFC's X red, Y green, Z blue, and IFC's Y is the scene's Z (markup.js, viewer.css). */
  const AXIS_COLOURS = ["#d9302c", "#2f6fdb", "#2a9d4b"];
  const axes = AXIS_COLOURS.map((colour) => {
    const material = flat(colour, 1, { depthTest: false });
    const arrows = [buildArrow(material), buildArrow(material)];
    for (const arrow of arrows) {
      arrow.visible = false;
      scene.add(arrow);
    }
    return { colour, material, arrows };
  });
  const raycaster = new THREE.Raycaster();
  const zAxis = new THREE.Vector3(0, 0, 1);
  /** The arrows on show, each with its axis and side (0 the low one, 1 the high one). */
  const shown = () => axes.flatMap(({ arrows }, axis) => arrows.flatMap((arrow, side) => (arrow.visible ? [{ arrow, axis, side }] : [])));
  /** Arrows this long on screen, in CSS pixels. */
  const SCREEN_PIXELS = 90;
  return {
    /** On the sides of `box` (THREE.Box3) along each axis (0, 1, 2) in `on` (a Set), hidden on the others. */
    place(box, on) {
      axes.forEach(({ arrows }, axis) => {
        const along = new THREE.Vector3().setComponent(axis, 1);
        arrows.forEach((arrow, side) => {
          arrow.visible = on.has(axis);
          if (!arrow.visible) {
            return;
          }
          arrow.quaternion.setFromUnitVectors(zAxis, along);
          box.getCenter(arrow.position);
          arrow.position.setComponent(axis, (side === 0 ? box.min : box.max).getComponent(axis));
        });
      });
    },
    fitToView(camera, viewportHeight) {
      if (!camera.isPerspectiveCamera || viewportHeight <= 0) {
        return;
      }
      for (const { arrow } of shown()) {
        const distance = camera.position.distanceTo(arrow.position);
        const metresPerPixel = (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / viewportHeight;
        arrow.scale.setScalar((SCREEN_PIXELS / 2) * metresPerPixel);
      }
    },
    /** The nearest arrow the pointer is on, as `{ axis, side }`, or null; `touch`: a finger's wider reach. */
    hit(ndc, camera, touch = false) {
      raycaster.setFromCamera(ndc, camera);
      reach(raycaster, touch);
      let nearest = null;
      let distance = Infinity;
      for (const { arrow, axis, side } of shown()) {
        const [first] = raycaster.intersectObject(arrow, true);
        if (first && first.distance < distance) {
          distance = first.distance;
          nearest = { axis, side };
        }
      }
      return nearest;
    },
    centre: (axis, side) => axes[axis].arrows[side].position,
    get visible() {
      return shown().length > 0;
    },
    /** The axes with arrows, for the bench. */
    get axes() {
      return [...new Set(shown().map(({ axis }) => axis))];
    },
    /** Lights `axis`'s arrows; null lights none. */
    hot(axis) {
      axes.forEach(({ colour, material }, index) => {
        material.uniforms.colour.value.set(colour);
        if (index === axis) {
          material.uniforms.colour.value.lerp(new THREE.Color("#ffffff"), 0.45);
        }
      });
    },
  };
}

/** A section box's outline, in `scene` (the engine's overlay), hidden until placed. */
export function createBoxOutline(scene, accent = "#e8735a") {
  const rim = flat(accent, 0.9, { depthTest: false });
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), rim);
  outline.renderOrder = 11;
  outline.visible = false;
  scene.add(outline);
  return {
    /** Around `box` (THREE.Box3). */
    place(box) {
      box.getCenter(outline.position);
      box.getSize(outline.scale);
      outline.visible = true;
    },
    hide() {
      outline.visible = false;
    },
    get visible() {
      return outline.visible;
    },
    setAccent(colour) {
      rim.uniforms.colour.value.set(colour);
    },
  };
}

/** Builds the gizmo and adds it to `scene` (the engine's overlay), hidden. */
export function createGizmo(scene, accent = "#e8735a") {
  let hovered = false;
  const root = new THREE.Object3D();
  root.visible = false;
  root.renderOrder = 10;
  scene.add(root);

  // The plane's outline: unit square in XY, scaled to the model and turned so
  // its normal (local +Z) is the cut's direction.
  const rim = flat(accent, 0.9, { depthTest: false });
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)), rim);
  outline.renderOrder = 11;
  const plane = new THREE.Object3D();
  plane.add(outline);
  root.add(plane);

  // The arrow: a shaft and a head at each end along local +Z, drawn over the
  // model (no depth test) so it can always be found and grabbed. A wider,
  // invisible hit volume makes it easy to catch with the mouse.
  const handle = flat(accent, 1, { depthTest: false });
  const arrow = buildArrow(handle);
  root.add(arrow);

  const raycaster = new THREE.Raycaster();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const centre = new THREE.Vector3();
  /**
   * The arrow's size in the model when the camera stands back: a tenth of the
   * model. Zoomed in, it is smaller than that - see `fitToView`.
   */
  let arrowLength = 1;

  /** The arrow's length on screen, in CSS pixels, when the model is zoomed in on. */
  const SCREEN_PIXELS = 120;

  return {
    /** The point on the cut the arrow stands on, in scene space. */
    centre,

    /**
     * Places the gizmo for a cut along `direction` (unit array) at `offset`,
     * sized from the model's box (THREE.Box3). The arrow stands where `anchor`
     * (a THREE.Vector3: the clicked point of a face cut) meets the cut, or in the
     * middle of the outline without one.
     */
    place(direction, offset, box, anchor = null) {
      const d = new THREE.Vector3(...direction);
      root.quaternion.setFromUnitVectors(zAxis, d);
      // The plane is sized to the model's outline ACROSS the cut: the box's
      // eight corners measured along the plane's own two axes. Sized from the
      // box diagonal instead, it filled the view and hid the model.
      const u = new THREE.Vector3(1, 0, 0).applyQuaternion(root.quaternion);
      const v = new THREE.Vector3(0, 1, 0).applyQuaternion(root.quaternion);
      let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
      for (const x of [box.min.x, box.max.x]) {
        for (const y of [box.min.y, box.max.y]) {
          for (const z of [box.min.z, box.max.z]) {
            const corner = new THREE.Vector3(x, y, z);
            uMin = Math.min(uMin, corner.dot(u));
            uMax = Math.max(uMax, corner.dot(u));
            vMin = Math.min(vMin, corner.dot(v));
            vMax = Math.max(vMax, corner.dot(v));
          }
        }
      }
      const width = Math.max(uMax - uMin, 0.1);
      const height = Math.max(vMax - vMin, 0.1);
      // The outline's centre, on the cut.
      const uMid = (uMin + uMax) / 2;
      const vMid = (vMin + vMax) / 2;
      root.position.copy(u).multiplyScalar(uMid).addScaledVector(v, vMid).addScaledVector(d, offset);
      // The arrow: where the click was, slid along the cut's direction onto it.
      const uAt = anchor ? anchor.dot(u) : uMid;
      const vAt = anchor ? anchor.dot(v) : vMid;
      arrow.position.set(uAt - uMid, vAt - vMid, 0);
      centre.copy(u).multiplyScalar(uAt).addScaledVector(v, vAt).addScaledVector(d, offset);
      plane.scale.set(width * 1.06, height * 1.06, 1);
      arrowLength = Math.max(Math.max(width, height) * 0.1, 0.5);
      arrow.scale.setScalar(arrowLength);
      root.visible = true;
    },

    /**
     * Keeps the arrow the same size ON SCREEN as the camera closes in. Its
     * size in the model is the smaller of two: a tenth of the model (what it
     * is with the camera standing back - it never grows beyond that) and
     * what makes it SCREEN_PIXELS long at its distance from the camera. So
     * zooming out it shrinks with the model, zooming in it stays put on
     * screen instead of filling it. Called on every camera move.
     */
    fitToView(camera, viewportHeight) {
      if (!root.visible || !camera.isPerspectiveCamera || viewportHeight <= 0) {
        return;
      }
      const distance = camera.position.distanceTo(centre);
      const metresPerPixel = (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / viewportHeight;
      // The arrow spans about two units of its own geometry (heads at +-1).
      const onScreen = (SCREEN_PIXELS / 2) * metresPerPixel;
      arrow.scale.setScalar(Math.min(arrowLength, onScreen));
    },

    hide() {
      root.visible = false;
    },

    /** Takes the gizmo out of the scene for good (a kept cut taken off). */
    dispose() {
      scene.remove(root);
      root.traverse((part) => part.geometry?.dispose());
      rim.dispose();
      handle.dispose();
    },

    /** The arrow's current scale in the model (for the bench). */
    get arrowScale() {
      return arrow.scale.x;
    },

    get visible() {
      return root.visible;
    },

    /** Whether the pointer at normalised device coordinates `ndc` is on the arrow; `touch`: a finger's wider reach. */
    onArrow(ndc, camera, touch = false) {
      if (!root.visible) {
        return false;
      }
      raycaster.setFromCamera(ndc, camera);
      reach(raycaster, touch);
      return raycaster.intersectObject(arrow, true).length > 0;
    },

    /** Highlights the arrow while it is hovered or dragged: the accent, lightened. */
    hot(on) {
      hovered = on;
      handle.uniforms.opacity.value = 1;
      handle.uniforms.colour.value.set(accent);
      if (on) {
        handle.uniforms.colour.value.lerp(new THREE.Color("#ffffff"), 0.45);
      }
    },

    /** Draws the gizmo in `colour` (the theme's accent, which changes with it). */
    setAccent(colour) {
      accent = colour;
      rim.uniforms.colour.value.set(colour);
      this.hot(hovered);
    },
  };
}

/**
 * The point an orbit turns about, while the drag lasts (StreamBIM shows one too):
 * a ring and a dot facing the camera, drawn over the model, the same size on screen
 * wherever it is.
 */
export function createPivot(scene, accent = "#e8735a") {
  const material = flat(accent, 0.9, { depthTest: false });
  const marker = new THREE.Object3D();
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 1, 32), material);
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.22, 16), material);
  for (const part of [ring, dot]) {
    part.renderOrder = 13;
    marker.add(part);
  }
  marker.visible = false;
  scene.add(marker);
  /** Its radius on screen, CSS pixels. */
  const SCREEN_PIXELS = 11;
  return {
    show(point) {
      marker.position.copy(point);
      marker.visible = true;
    },
    hide() {
      marker.visible = false;
    },
    get visible() {
      return marker.visible;
    },
    /** Where it is, for the bench. */
    get point() {
      return marker.position.toArray();
    },
    fitToView(camera, viewportHeight) {
      if (!marker.visible || !camera.isPerspectiveCamera || viewportHeight <= 0) {
        return;
      }
      marker.quaternion.copy(camera.quaternion);
      const distance = camera.position.distanceTo(marker.position);
      const metresPerPixel = (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / viewportHeight;
      marker.scale.setScalar(SCREEN_PIXELS * metresPerPixel);
    },
    setAccent(colour) {
      material.uniforms.colour.value.set(colour);
    },
  };
}
