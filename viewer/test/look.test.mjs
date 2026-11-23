import { test } from "node:test";
import assert from "node:assert/strict";
import { PITCH_LIMIT, isTyping, lookDirection, orbitDistance, panMetres, pinchStep, polarRange, twoFingers, unit, wheelStep } from "../src/look.js";

const close = (a, b, within = 1e-9) => assert.ok(Math.abs(a - b) <= within, `${a} is not within ${within} of ${b}`);
const closeAll = (a, b, within = 1e-9) => a.forEach((x, i) => close(x, b[i], within));

test("entering Titta runt keeps the camera's own direction", () => {
  const d = unit([3, -1, -4]);
  closeAll(lookDirection(d), d);
  closeAll(lookDirection([0, 0, -1]), [0, 0, -1]);
});

test("a view steeper than the limit is tipped back to it along its heading", () => {
  const steep = unit([0.01, -1, 0]);
  const tipped = lookDirection(steep);
  close(Math.asin(tipped[1]), -PITCH_LIMIT);
  assert.ok(tipped[0] > 0 && Math.abs(tipped[2]) < 1e-9, `heading lost: ${tipped}`);
  close(Math.hypot(...tipped), 1);
  // Straight down (a plan) has no heading: the screen's up gives it.
  const plan = lookDirection([0, -1, 0], [0, 0.1, -0.9]);
  close(Math.asin(plan[1]), -PITCH_LIMIT);
  assert.ok(plan[2] < 0 && Math.abs(plan[0]) < 1e-9);
});

test("the pitch stops short of straight up and down, in camera-controls' polar angles", () => {
  const { min, max } = polarRange();
  close(min, Math.PI / 2 - PITCH_LIMIT);
  close(max, Math.PI / 2 + PITCH_LIMIT);
  assert.ok(min > 0 && max < Math.PI);
  // The polar angle is the camera's offset from the orbit point: minus the direction, so up by p is pi/2 + p.
  const pitch = 0.4;
  const offset = [0, -Math.sin(pitch), Math.cos(pitch)];
  close(Math.acos(offset[1]), Math.PI / 2 + pitch);
});

test("back to Orbit the orbit point goes onto what is ahead, or a room's depth away", () => {
  assert.equal(orbitDistance(6.5, 40), 6.5);
  assert.equal(orbitDistance(null, 40), 10);
  assert.equal(orbitDistance(0.05, 40), 10);
  assert.equal(orbitDistance(5000, 40), 10);
  assert.equal(orbitDistance(null, 2), 3);
  assert.equal(orbitDistance(null, 1000), 25);
  assert.equal(orbitDistance(null, NaN), 3);
});

test("a wheel notch is a metre in a building, forward when turned away, within half a metre and five", () => {
  assert.equal(wheelStep(-100, 20), 1);
  assert.equal(wheelStep(3, 20), -1);
  assert.equal(wheelStep(-1, 2), 0.5);
  assert.equal(wheelStep(-1, 1e6), 5);
  assert.equal(wheelStep(0, 20), 0);
  assert.equal(wheelStep(-1, NaN), 0.5);
});

test("a pan moves what is at the depth under the pointer as far as the pointer", () => {
  // 90° field of view, 1000 px tall, 5 m away: the view is 10 m tall there, 1 cm a pixel.
  close(panMetres(100, 5, 1000, 90), 1);
  close(panMetres(-50, 10, 500, 90), -2);
  assert.equal(panMetres(100, 5, 0, 90), 0);
});

test("keys typed into an input, a list, a text area or editable text are not shortcuts", () => {
  assert.equal(isTyping({ tagName: "INPUT" }), true);
  assert.equal(isTyping({ tagName: "select" }), true);
  assert.equal(isTyping({ tagName: "TEXTAREA" }), true);
  assert.equal(isTyping({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(isTyping({ tagName: "CANVAS" }), false);
  assert.equal(isTyping(null), false);
});


test("a pinch while looking around: spread is forward, pinched is back, never through what is ahead", () => {
  assert.equal(pinchStep(10, 100, 200), 5, "twice as far apart: what is 10 m ahead looks twice as big, 5 m ahead");
  assert.equal(pinchStep(10, 200, 100), -10, "half as far apart: twice the distance");
  assert.equal(pinchStep(10, 100, 100), 0);
  assert.equal(pinchStep(10, 10, 1000), 9, "at most 90 % of the way");
  assert.equal(pinchStep(0, 100, 200), 0);
  assert.equal(pinchStep(10, 0, 200), 0);
  assert.deepEqual(twoFingers({ x: 0, y: 0 }, { x: 30, y: 40 }), { mid: [15, 20], spread: 50 });
});
