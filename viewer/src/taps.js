/**
 * Which presses on the model are taps, the presses that pick an element: no three.js and
 * no DOM, so test/taps.test.mjs checks it with made-up pointer events.
 *
 * With a mouse a tap is the left button pressed and let go within 5 px, as it always was.
 * With fingers a tap is one finger, down and up within 10 px (a fingertip wobbles more),
 * and nothing else: a pinch or a two-finger pan that ends with one finger lifting is not
 * a tap, nor is a press the browser took over (pointercancel).
 */

export const MOUSE_SLOP = 5;
export const TOUCH_SLOP = 10;

export function createTaps() {
  /** The press that may become a tap: `{ id, x, y, slop }`, or null. */
  let pressed = null;
  /** Fingers on the screen now. */
  let fingers = 0;

  return {
    /** A pointerdown; `onModel`: it is on the model, not on a tool over it. */
    down(event, onModel) {
      if (event.pointerType === "touch") {
        // The first finger of a gesture is the primary one: counting starts again there,
        // so a finger lifted where no pointerup reached us never stops taps for good.
        fingers = event.isPrimary ? 1 : fingers + 1;
        if (fingers > 1) {
          pressed = null;
          return;
        }
      }
      pressed = event.button === 0 && event.isPrimary !== false && onModel
        ? { id: event.pointerId, x: event.clientX, y: event.clientY, slop: event.pointerType === "touch" ? TOUCH_SLOP : MOUSE_SLOP }
        : null;
    },
    /** A pointerup: true when it ends a tap. */
    up(event) {
      if (event.pointerType === "touch") {
        fingers = Math.max(0, fingers - 1);
      }
      const press = pressed;
      if (!press || event.pointerId !== press.id) {
        return false;
      }
      pressed = null;
      return event.button === 0 && Math.hypot(event.clientX - press.x, event.clientY - press.y) < press.slop;
    },
    /** A pointercancel: the browser took the pointer over. */
    cancel(event) {
      if (event.pointerType === "touch") {
        fingers = Math.max(0, fingers - 1);
      }
      if (pressed?.id === event.pointerId) {
        pressed = null;
      }
    },
  };
}
