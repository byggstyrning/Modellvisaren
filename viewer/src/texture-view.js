/**
 * Draws the textures read from an IFC (./textures.js) over the model's own bodies.
 *
 * Fragments draws every body in its style's colour; a textured body is drawn again here, the
 * same triangles with their texture coordinates and the image, a hair nearer the eye (PULL_NEAR,
 * and a polygon offset) so it wins over the colour underneath. The item stays fragments': picked, measured and boxed
 * there. What this draws follows it:
 * - placed in the model's own root (`model.object`), so it moves, shows and hides with the model;
 * - hidden with the item (`setHidden`), and taken away while the item is drawn in another colour
 *   (selected, a host's or filter's colour, a ghost: `setCovered`), so fragments' colour shows;
 * - cut by the same planes (three's global clipping planes), and while a cut is on its back faces
 *   are not drawn, so a cut body shows its cap (engine/caps.js) and not the texture's inside.
 *
 * One mesh per image and model, every textured item of that image merged in it: a thousand walls
 * sharing one tile are one draw call and one upload. Hiding an item rebuilds the index without its
 * triangles.
 */

import * as THREE from "three";
import { IMAGE_TYPES } from "./textures.js";

/**
 * How far the texture is drawn toward the eye, in metres: PULL_NEAR plus PULL_PER_METRE of the distance.
 * fragments' own copy of a body is not exactly the IFC's: a face turned 30 degrees came out 15-30 um off its
 * plane (fragments 3.4.8), and a polygon offset of a few depth units is less than that close up (at 3 m a
 * unit is ~2 um), so part of the face showed fragments' colour. Pulled 0.1 mm close up and ~1 mm at 50 m,
 * the texture wins at every distance and still stays behind anything a centimetre in front of the face.
 * The vertex moves along its line of sight, so it lands on the same pixel; lighting and the cut use the
 * true position.
 */
const PULL_NEAR = 1e-4;
const PULL_PER_METRE = 2e-5;

/** The texture's back faces go while a cut is on: there the cap is drawn (engine/caps.js). */
function onBeforeCompile(shader) {
  shader.vertexShader = shader.vertexShader.replace(
    "#include <project_vertex>",
    `#include <project_vertex>
	{
		float eyeDistance = length( mvPosition.xyz );
		float pull = ${PULL_NEAR.toExponential()} + ${PULL_PER_METRE.toExponential()} * eyeDistance;
		vec3 pulled = projectionMatrix[ 2 ][ 3 ] == 0.0
			? mvPosition.xyz + vec3( 0.0, 0.0, pull )
			: mvPosition.xyz * ( 1.0 - pull / max( eyeDistance, 1e-6 ) );
		gl_Position = projectionMatrix * vec4( pulled, 1.0 );
	}`,
  );
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <clipping_planes_fragment>",
    `#include <clipping_planes_fragment>
#if NUM_CLIPPING_PLANES > 0
	if ( ! gl_FrontFacing ) discard;
#endif`,
  );
}

/** An image from base64 bytes or a URL, as an ImageBitmap the right way up for IFC (0, 0 at its lower left). */
async function decode(texture, base) {
  let blob;
  if (texture.kind === "blob") {
    const binary = atob(texture.data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    blob = new Blob([bytes], { type: IMAGE_TYPES[texture.format] ?? "" });
  } else {
    if (!base) {
      throw new Error(`no address to fetch ${texture.url} beside`);
    }
    const response = await fetch(new URL(texture.url, base));
    if (!response.ok) {
      throw new Error(`${texture.url}: ${response.status}`);
    }
    blob = await response.blob();
  }
  // IFC's T runs up the image and an image's rows run down: flipped as it is decoded.
  return createImageBitmap(blob, { imageOrientation: "flipY", premultiplyAlpha: "none" });
}

/**
 * Draws `data` (annotations.textures) over `model` (engine/model.js). `options`: `renderer`
 * (three's, for the anisotropy), `base` (the IFC's URL, for an IfcImageTexture beside it),
 * `onChange` (a frame is wanted). Resolves to `{ setHidden, setCovered, dispose, stats }`, or
 * null when nothing could be drawn; what could not is said in one line in the log.
 */
export async function drawTextures(data, model, { renderer = null, base = null, onChange = () => {}, name = "" } = {}) {
  const skipped = { ...(data?.skipped ?? {}) };
  const meshes = data?.meshes ?? [];
  const say = () => {
    const reasons = Object.entries(skipped).map(([reason, n]) => `${reason} x${n}`);
    if (reasons.length > 0) {
      console.info(`Modellvisaren: ${name || "a model"}: textures drawn in the style's colour instead: ${reasons.join(", ")}`);
    }
  };
  if (meshes.length === 0) {
    say();
    return null;
  }
  const guids = [...new Set(meshes.map((m) => m.guid))];
  const localIds = await model.localIdsOf(guids);
  const idOf = new Map(guids.map((g, i) => [g, localIds[i]]));

  // Each image once.
  const maps = new Map();
  await Promise.all(Object.entries(data.textures).map(async ([id, texture]) => {
    try {
      const bitmap = await decode(texture, base);
      const map = new THREE.Texture(bitmap);
      map.flipY = false;
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = texture.repeatS ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      map.wrapT = texture.repeatT ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      map.anisotropy = renderer?.capabilities?.getMaxAnisotropy?.() ?? 1;
      map.needsUpdate = true;
      maps.set(Number(id), map);
    } catch (error) {
      const reason = texture.kind === "url" ? "an IfcImageTexture that would not load" : `an IfcBlobTexture (${texture.format}) that would not decode`;
      skipped[reason] = (skipped[reason] ?? 0) + 1;
      console.debug("texture", error);
    }
  }));

  const group = new THREE.Group();
  group.name = "ifc-textures";
  /** One per image: `{ mesh, ranges: Map<localId, [[start, count]]>, total }` */
  const parts = [];
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const byTexture = new Map();
  for (const m of meshes) {
    const localId = idOf.get(m.guid);
    if (localId === null || localId === undefined) {
      skipped["a textured product the model does not draw"] = (skipped["a textured product the model does not draw"] ?? 0) + 1;
      continue;
    }
    if (!maps.has(m.texture)) {
      continue;
    }
    byTexture.set(m.texture, [...(byTexture.get(m.texture) ?? []), { ...m, localId }]);
  }
  for (const [textureId, list] of byTexture) {
    let corners = 0;
    for (const m of list) {
      corners += m.positions.length / 3;
    }
    const positions = new Float32Array(corners * 3);
    const uvs = new Float32Array(corners * 2);
    const ranges = new Map();
    let at = 0;
    for (const m of list) {
      matrix.fromArray(m.matrix);
      const start = at;
      for (let i = 0; i < m.positions.length; i += 3) {
        point.set(m.positions[i], m.positions[i + 1], m.positions[i + 2]).applyMatrix4(matrix);
        positions.set([point.x, point.y, point.z], at * 3);
        uvs.set([m.uvs[(i / 3) * 2], m.uvs[(i / 3) * 2 + 1]], at * 2);
        at++;
      }
      ranges.set(m.localId, [...(ranges.get(m.localId) ?? []), [start, at - start]]);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.computeVertexNormals();
    const material = new THREE.MeshLambertMaterial({
      map: maps.get(textureId),
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
    });
    material.onBeforeCompile = onBeforeCompile;
    material.customProgramCacheKey = () => "ifc-texture";
    const mesh = new THREE.Mesh(geometry, material);
    // Never picked: the item under it is fragments', and is picked there.
    mesh.raycast = () => {};
    mesh.name = `ifc-texture-${textureId}`;
    group.add(mesh);
    parts.push({ mesh, ranges, total: at });
  }
  say();
  if (parts.length === 0) {
    for (const map of maps.values()) {
      map.dispose();
    }
    return null;
  }

  let hidden = new Set();
  let covered = new Set();
  /** The index of what is drawn: every item's triangles but the hidden and covered ones. */
  function rebuild() {
    for (const part of parts) {
      const geometry = part.mesh.geometry;
      const off = [...part.ranges.keys()].filter((id) => hidden.has(id) || covered.has(id));
      if (off.length === 0) {
        geometry.setIndex(null);
        geometry.setDrawRange(0, Infinity);
        part.mesh.visible = true;
        continue;
      }
      const index = [];
      for (const [id, ranges] of part.ranges) {
        if (hidden.has(id) || covered.has(id)) {
          continue;
        }
        for (const [start, count] of ranges) {
          for (let i = start; i < start + count; i++) {
            index.push(i);
          }
        }
      }
      part.mesh.visible = index.length > 0;
      geometry.setIndex(index.length > 0 ? index : null);
    }
    onChange();
  }
  const differs = (a, b) => a.size !== b.size || [...a].some((id) => !b.has(id));

  model.object.add(group);
  onChange();
  return {
    group,
    /** The local ids that are hidden (a Set): their textures go with them. */
    setHidden(ids) {
      const next = new Set(ids);
      if (differs(next, hidden)) {
        hidden = next;
        rebuild();
      }
    },
    /** The local ids drawn in a colour of the viewer's or the host's (a Set): there the colour shows, not the texture. */
    setCovered(ids) {
      const next = new Set(ids);
      if (differs(next, covered)) {
        covered = next;
        rebuild();
      }
    },
    /** For the bench: images, meshes, items, triangles drawn. */
    stats() {
      let triangles = 0;
      for (const part of parts) {
        const g = part.mesh.geometry;
        triangles += part.mesh.visible ? (g.index ? g.index.count : part.total) / 3 : 0;
      }
      return { images: maps.size, meshes: parts.length, items: new Set(parts.flatMap((p) => [...p.ranges.keys()])).size, triangles, skipped };
    },
    dispose() {
      group.removeFromParent();
      for (const part of parts) {
        part.mesh.geometry.dispose();
        part.mesh.material.dispose();
      }
      for (const map of maps.values()) {
        map.source.data?.close?.();
        map.dispose();
      }
    },
  };
}
