/**
 * A camera VIEW (getView, setView, the home view): where the eye is and what it
 * looks at, `{ position, target, frame }`. Pure arithmetic, no three.js, so the
 * unit tests can check it (test/view.test.mjs).
 *
 * Two frames:
 * - "scene" (the default): the viewer's own scene, metres, Y up. Fragments puts
 *   the first model's own coordinates at the scene's origin, so a scene view
 *   holds only while the same model opens first.
 * - "model": the IFC placement frame turned Y up, N(X, Y, Z) = (X, Z, -Y): the
 *   same whatever opens first. It is the project hub's saved home
 *   (`viewer_home`, `frame: "model"`). Scene = model + the fragments base
 *   coordinates (`origin`, the first model's), so a model view needs a model open.
 *
 * Points may come as `[x, y, z]` or `{ x, y, z }`; they go out as arrays.
 */

const finite = (n) => typeof n === "number" && Number.isFinite(n);

/** `[x, y, z]` from `[x, y, z]` or `{ x, y, z }`, or null when it is not three finite numbers. */
export function point(value) {
  if (Array.isArray(value)) {
    return value.length >= 3 && value.slice(0, 3).every(finite) ? value.slice(0, 3).map((v) => v + 0) : null;
  }
  if (value && typeof value === "object" && finite(value.x) && finite(value.y) && finite(value.z)) {
    return [value.x + 0, value.y + 0, value.z + 0];
  }
  return null;
}

/**
 * A view as the viewer keeps it, `{ position, target, frame }`, or null when it
 * is not one: two points, apart, and a frame of "scene" (the default) or "model".
 */
export function parseView(value) {
  if (!value || typeof value !== "object") {
    return null;
  }
  const position = point(value.position);
  const target = point(value.target);
  const frame = value.frame === undefined || value.frame === null ? "scene" : value.frame;
  if (!position || !target || (frame !== "scene" && frame !== "model")) {
    return null;
  }
  if (Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]) < 1e-6) {
    return null;
  }
  return { position, target, frame };
}

/**
 * `view` in scene coordinates: as it is for "scene", shifted by `origin` (the
 * fragments base coordinates, `[x, y, z, ...]`) for "model". Null for a model
 * view while there is no origin (nothing open yet).
 */
export function toScene(view, origin) {
  if (view.frame !== "model") {
    return { position: [...view.position], target: [...view.target], frame: "scene" };
  }
  if (!Array.isArray(origin) || origin.length < 3 || !origin.slice(0, 3).every(finite)) {
    return null;
  }
  const shift = (p) => p.map((v, i) => v + origin[i]);
  return { position: shift(view.position), target: shift(view.target), frame: "scene" };
}

/** A scene view (`{ position, target }`) in `frame`: "scene" as it is, "model" less `origin`. Null for "model" with no origin. */
export function fromScene(view, frame, origin) {
  if (frame !== "model") {
    return { position: [...view.position], target: [...view.target], frame: "scene" };
  }
  if (!Array.isArray(origin) || origin.length < 3 || !origin.slice(0, 3).every(finite)) {
    return null;
  }
  const shift = (p) => p.map((v, i) => v - origin[i] + 0);
  return { position: shift(view.position), target: shift(view.target), frame: "model" };
}
