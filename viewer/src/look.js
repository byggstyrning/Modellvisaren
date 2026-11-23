/**
 * Looking around (the viewer's "Titta runt", setNavigationMode("look")): the
 * arithmetic, with no three.js and no DOM, so the unit tests can check it
 * (test/look.test.mjs). Vectors are `[x, y, z]` in the scene: metres, Y up.
 *
 * A drag turns the camera where it stands, the way one looks around a room; the
 * wheel moves it toward the cursor and back; the right and middle buttons pan.
 * No key moves it. The camera itself stays camera-controls' (src/engine/index.js,
 * enterLook): the orbit point is held LOOK_DISTANCE in front of the camera, so
 * turning about it is turning in place, and every listener on the camera's moves
 * (fragments streaming tiles in, the key light, the cut's arrow, the point
 * clouds) keeps working unchanged in either mode.
 */

/** The orbit point's distance in front of the camera while looking around. Turning about it moves the camera this much at most, twice. */
export const LOOK_DISTANCE = 1e-3;

/** How far up or down the view can be turned while looking around, in radians: 85°, never over the top. */
export const PITCH_LIMIT = (85 * Math.PI) / 180;

/** `v` at length 1; null for a vector of no length. */
export function unit(v) {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length > 1e-12 ? v.map((part) => part / length) : null;
}

/**
 * The direction looked in on entering the mode: the camera's own, unless it is
 * steeper than PITCH_LIMIT (a plan, looking straight down), which is tipped
 * back to the limit along its heading - or, with no heading of its own, along
 * the screen's up, `up` (the camera's up vector).
 */
export function lookDirection(direction, up = [0, 0, -1], limit = PITCH_LIMIT) {
  const d = unit(direction) ?? [0, 0, -1];
  const pitch = Math.asin(Math.max(-1, Math.min(1, d[1])));
  if (Math.abs(pitch) <= limit) {
    return d;
  }
  const heading = unit([d[0], 0, d[2]]) ?? unit([up[0], 0, up[2]]) ?? [0, 0, -1];
  const clamped = Math.sign(pitch) * limit;
  return [heading[0] * Math.cos(clamped), Math.sin(clamped), heading[2] * Math.cos(clamped)];
}

/**
 * camera-controls' polar angle range for the pitch range. Its polar angle is
 * that of the camera's offset FROM the orbit point, which while looking around
 * points backwards: looking up by `p` is a polar angle of π/2 + p.
 */
export function polarRange(limit = PITCH_LIMIT) {
  return { min: Math.PI / 2 - limit, max: Math.PI / 2 + limit };
}

/**
 * How far in front of the camera the orbit point goes on going back to Orbit:
 * on what is straight ahead when that is near enough to orbit about
 * (`hitDistance`, metres, null when nothing is ahead), else a room's depth
 * scaled to the model, so the next orbit turns about something near.
 */
export function orbitDistance(hitDistance, radius) {
  const r = Number.isFinite(radius) && radius > 0 ? radius : 10;
  if (Number.isFinite(hitDistance) && hitDistance >= 0.3 && hitDistance <= Math.max(4 * r, 50)) {
    return hitDistance;
  }
  return Math.min(25, Math.max(3, r / 4));
}

/**
 * The step for one wheel notch, metres: forward on a wheel turned away from the
 * user (deltaY < 0). A metre in an ordinary building (model radius 20 m), half
 * a metre at least, five at most, whatever the device reports for a notch.
 */
export function wheelStep(deltaY, radius) {
  if (!deltaY) {
    return 0;
  }
  const r = Number.isFinite(radius) && radius > 0 ? radius : 10;
  return -Math.sign(deltaY) * Math.min(5, Math.max(0.5, r / 20));
}

/**
 * Metres the camera pans for `pixels` of drag, at `depth` metres in front of it,
 * in a view `height` pixels tall with vertical field of view `fov` (degrees):
 * what is at that depth follows the pointer.
 */
export function panMetres(pixels, depth, height, fov) {
  if (!(height > 0)) {
    return 0;
  }
  return (pixels * 2 * depth * Math.tan((fov * Math.PI) / 360)) / height;
}

/** Whether a key pressed with focus on `target` is typing, not a command: an input, a list, a text area, editable text. */
export function isTyping(target) {
  if (!target || typeof target !== "object") {
    return false;
  }
  const tag = String(target.tagName ?? "").toUpperCase();
  return tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || Boolean(target.isContentEditable);
}

/**
 * The step for a pinch while looking around, metres forward (negative: back): what is
 * `depth` metres ahead grows on screen as the fingers spread from `before` to `after`
 * pixels apart - an object's size on screen goes as one over its distance, so the camera
 * goes from `depth` to `depth * before / after`. At most 90 % of the way to that depth,
 * so a wide spread never steps through it.
 */
export function pinchStep(depth, before, after) {
  if (!(depth > 0) || !(before > 0) || !(after > 0)) {
    return 0;
  }
  return Math.min(depth * (1 - before / after), 0.9 * depth);
}

/** Where two fingers are: their midpoint `[x, y]` and their distance, pixels. */
export function twoFingers(a, b) {
  return { mid: [(a.x + b.x) / 2, (a.y + b.y) / 2], spread: Math.hypot(a.x - b.x, a.y - b.y) };
}
