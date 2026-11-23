import { test } from "node:test";
import assert from "node:assert/strict";
import { createTaps } from "../src/taps.js";

const mouse = (type, x, y, extra = {}) => ({ type, pointerType: "mouse", pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y, ...extra });
const finger = (id, x, y, primary = id === 10) => ({ pointerType: "touch", pointerId: id, isPrimary: primary, button: 0, clientX: x, clientY: y });

test("the mouse: a left click within 5 px is a tap, as before; a drag, the right button or a tool is not", () => {
  const taps = createTaps();
  taps.down(mouse("down", 100, 100), true);
  assert.equal(taps.up(mouse("up", 103, 102)), true);
  taps.down(mouse("down", 100, 100), true);
  assert.equal(taps.up(mouse("up", 105, 100)), false, "5 px is a drag");
  taps.down(mouse("down", 100, 100, { button: 2 }), true);
  assert.equal(taps.up(mouse("up", 100, 100, { button: 2 })), false);
  taps.down(mouse("down", 100, 100), false);
  assert.equal(taps.up(mouse("up", 100, 100)), false, "a press on a tool is no tap on the model");
  assert.equal(taps.up(mouse("up", 100, 100)), false, "an up with no down");
});

test("a finger: a tap within 10 px", () => {
  const taps = createTaps();
  taps.down(finger(10, 50, 50), true);
  assert.equal(taps.up(finger(10, 57, 55)), true);
  taps.down(finger(10, 50, 50), true);
  assert.equal(taps.up(finger(10, 50, 61)), false);
});

test("a pinch is never a tap, whichever finger lifts first and however little they moved", () => {
  const taps = createTaps();
  taps.down(finger(10, 50, 50), true);
  taps.down(finger(11, 150, 150), true);
  assert.equal(taps.up(finger(11, 150, 150)), false);
  assert.equal(taps.up(finger(10, 50, 50)), false);
  taps.down(finger(10, 50, 50), true);
  taps.down(finger(11, 150, 150), true);
  assert.equal(taps.up(finger(10, 50, 50)), false, "the first finger up first");
  assert.equal(taps.up(finger(11, 150, 150)), false);
  taps.down(finger(10, 60, 60), true);
  assert.equal(taps.up(finger(10, 60, 60)), true, "the next one-finger tap works");
});

test("a finger the browser took over, or a lost pointerup, does not stop the next tap", () => {
  const taps = createTaps();
  taps.down(finger(10, 50, 50), true);
  taps.cancel(finger(10, 50, 50));
  assert.equal(taps.up(finger(10, 50, 50)), false);
  taps.down(finger(10, 50, 50), true);
  taps.down(finger(11, 70, 70), true);
  // Neither up arrives (lifted outside the window). The next gesture's first finger is primary:
  taps.down(finger(12, 80, 80, true), true);
  assert.equal(taps.up(finger(12, 81, 80)), true);
});
