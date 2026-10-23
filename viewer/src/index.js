/**
 * The library: the viewer every app embeds. Built by `npm run build:lib` into
 * dist/lib/ and published as @byggstyrning/viewer (lib/README.md says how to
 * use it, lib/index.d.ts is its types).
 *
 * THREE is the library's own copy of three.js: a host that draws in the view
 * (viewer.scene) uses it, never a second copy of its own.
 */

export { createViewer, FORMAT } from "./viewer.js";
export { PROTOCOL } from "./protocol.js";
export * as THREE from "three";
