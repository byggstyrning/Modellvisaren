/**
 * Elements drawn whole, whatever is cut: see-through, with dashed edges. A section box in the portal goes around a
 * room and the user drags it smaller: the walls around are cut, the room stays.
 *
 * They go in the engine's OVERLAY, as the cut's own outline does (gizmo.js), with shaders that have no clipping chunks,
 * so no cut reaches them, and over the model, so no wall hides them. The element in the model itself is the host's to
 * hide (showOnlyGuids), or it is drawn twice.
 */

import * as THREE from "three";

/** The dashes, in metres along an edge. */
const DASH = 0.28;
const GAP = 0.18;
/** Faces meeting at less than this are one face: no edge between them. */
const EDGE_DEGREES = 25;

const VERTEX = /* glsl */ `
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const FILL = /* glsl */ `
  uniform vec3 colour;
  uniform float opacity;
  void main() {
    gl_FragColor = vec4(colour, opacity);
  }
`;
const DASHED_VERTEX = /* glsl */ `
  attribute float along;
  varying float vAlong;
  void main() {
    vAlong = along;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const DASHED = /* glsl */ `
  uniform vec3 colour;
  varying float vAlong;
  void main() {
    if (mod(vAlong, ${(DASH + GAP).toFixed(2)}) > ${DASH.toFixed(2)}) discard;
    gl_FragColor = vec4(colour, 1.0);
  }
`;

/** One geometry from `parts` (fragments' MeshData), in the scene through `world`. */
export function mergeParts(parts, world) {
  const positions = [];
  const indices = [];
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  for (const part of parts) {
    if (!part.positions || !part.indices) {
      continue;
    }
    // Structured-cloned from the worker: its fields, not its methods.
    matrix.fromArray(part.transform.elements).premultiply(world);
    const start = positions.length / 3;
    for (let i = 0; i < part.positions.length; i += 3) {
      point.set(part.positions[i], part.positions[i + 1], part.positions[i + 2]).applyMatrix4(matrix);
      positions.push(point.x, point.y, point.z);
    }
    for (const index of part.indices) {
      indices.push(start + index);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

/** `geometry`'s edges, each carrying its distance from its own start, so each starts on a dash. */
function edgesOf(geometry) {
  const edges = new THREE.EdgesGeometry(geometry, EDGE_DEGREES);
  const position = edges.getAttribute("position");
  const along = new Float32Array(position.count);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let i = 0; i + 1 < position.count; i += 2) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    along[i + 1] = a.distanceTo(b);
  }
  edges.setAttribute("along", new THREE.BufferAttribute(along, 1));
  return edges;
}

/** Draws in `scene` (the engine's overlay). */
export function createUncut(scene) {
  const group = new THREE.Group();
  group.renderOrder = 5;
  group.visible = false;
  scene.add(group);

  function clear() {
    for (const child of [...group.children]) {
      child.geometry.dispose();
      child.material.dispose();
      group.remove(child);
    }
    group.visible = false;
  }

  return {
    clear,
    /** `[{ geometry, colour, edge, opacity }]`, replacing what is drawn. */
    show(items) {
      clear();
      for (const { geometry, colour, edge, opacity } of items) {
        const fill = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
          vertexShader: VERTEX,
          fragmentShader: FILL,
          uniforms: { colour: { value: new THREE.Color(colour) }, opacity: { value: opacity } },
          transparent: true,
          depthWrite: false,
          depthTest: false,
          side: THREE.DoubleSide,
          clipping: false,
        }));
        const lines = new THREE.LineSegments(edgesOf(geometry), new THREE.ShaderMaterial({
          vertexShader: DASHED_VERTEX,
          fragmentShader: DASHED,
          uniforms: { colour: { value: new THREE.Color(edge) } },
          depthTest: false,
          clipping: false,
        }));
        lines.renderOrder = 6;
        group.add(fill, lines);
      }
      group.visible = items.length > 0;
    },
    /** For the bench. */
    get parts() {
      return group.children;
    },
  };
}
