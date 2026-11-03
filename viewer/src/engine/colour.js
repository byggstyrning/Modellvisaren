/**
 * A CSS colour as a THREE.Color. three.js parses only some of CSS by itself: `hsl(222 47% 11%)`, the form shadcn's
 * `hsl(var(--primary))` computes to, warns and leaves white, and `oklch()` too. So the browser reads the colour, by
 * painting it on one pixel (`--mv-accent` drew the section cut white in operan-pulse-portal, 2026-11-03).
 */

import * as THREE from "three";

let pixel = null;

/** `value` as a THREE.Color; `fallback`, or white, when it is no CSS colour. A colour's alpha is ignored. */
export function cssColour(value, fallback = "#ffffff") {
  if (value instanceof THREE.Color) {
    return value.clone();
  }
  pixel ??= new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  // An unknown colour leaves fillStyle as it was, so two different starting points tell.
  pixel.fillStyle = "#000000";
  pixel.fillStyle = value;
  const first = pixel.fillStyle;
  pixel.fillStyle = "#ffffff";
  pixel.fillStyle = value;
  if (first !== pixel.fillStyle) {
    return fallback === value ? new THREE.Color(0xffffff) : cssColour(fallback);
  }
  pixel.globalCompositeOperation = "copy";
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
  const over = (c) => (a === 0 ? 0 : Math.round((c * 255) / a));
  return new THREE.Color(`rgb(${Math.min(over(r), 255)}, ${Math.min(over(g), 255)}, ${Math.min(over(b), 255)})`);
}
