/**
 * Section caps: a cut solid is drawn FILLED where the cut goes through it,
 * not as an empty shell.
 *
 * Every IFC solid reaches the GPU as its closed surface, and a clipping plane
 * removes what is in front of the cut without closing it: through the opening
 * one sees the inside of the far faces. Those inside faces are BACK faces,
 * and they are visible exactly where the line of sight enters the solid
 * through the cut - which is the solid's cross-section, seen from wherever
 * the camera is. So a back face is drawn in a flat, unlit colour of its own:
 * the cut reads as solid material. A hollow object stays hollow: through the
 * bore of a pipe one sees the FRONT of its inner wall, so only the 12 mm of
 * wall is filled, not the hole.
 *
 * Only while a cut is on. Three.js compiles a material with
 * NUM_CLIPPING_PLANES > 0 exactly when the renderer has clipping planes, so
 * the cap costs nothing uncut, and a camera that strays inside a solid uncut
 * sees nothing new.
 *
 * Translucent materials (glazing) are left alone: through a pane its own back
 * face shows whether or not anything is cut, and a cap there would paint
 * every window.
 */

/** How dark the cut face is against the element's own colour. */
export const CAP_SHADE = 0.62;

/** The line the cap replaces: where the lit colour becomes the output. */
const ANCHOR = "#include <opaque_fragment>";

/** The cap, ahead of the anchor: back faces take the shaded, unlit colour. */
export const CAP_CHUNK = `#if NUM_CLIPPING_PLANES > 0
	if ( ! gl_FrontFacing ) outgoingLight = diffuseColor.rgb * ${CAP_SHADE.toFixed(2)};
#endif
${ANCHOR}`;

/** A fragment shader with the cap in it. Throws if three.js moved the anchor. */
export function withCap(fragmentShader) {
  if (!fragmentShader.includes(ANCHOR)) {
    throw new Error("section caps: the fragment shader has no opaque_fragment");
  }
  return fragmentShader.replace(ANCHOR, CAP_CHUNK);
}

function onBeforeCompile(shader) {
  shader.fragmentShader = withCap(shader.fragmentShader);
}

/** Whether `material` gets a cap: an opaque, lit mesh material. */
export function cappable(material) {
  return Boolean(material?.isMeshLambertMaterial) && !material.transparent && material.opacity >= 1;
}

/**
 * Gives `material` its cap. Its back faces are drawn from now on (they are
 * what the cap is painted on), so it becomes double-sided.
 */
export function capMaterial(material, DoubleSide) {
  if (!cappable(material) || material.userData.sectionCap) {
    return false;
  }
  material.side = DoubleSide;
  material.onBeforeCompile = onBeforeCompile;
  // One program for every capped material of the same kind, not one per
  // material; the chunk is the same for all.
  material.customProgramCacheKey = () => "section-cap";
  material.userData.sectionCap = true;
  material.needsUpdate = true;
  return true;
}
