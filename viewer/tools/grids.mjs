/**
 * Prints the grids of an IFC as JSON, the way the viewer reads them
 * (src/grids.js readGrids): each axis's tag, list (U/V/W) and points in the
 * model's world frame, metres, Z up, before the viewer's scene transform.
 * For comparing with IfcOpenShell.
 *
 *   node tools/grids.mjs model.ifc [--coordinate-to-origin]
 *
 * Without the flag web-ifc's coordination matrix is the identity, so the points
 * are the file's own world coordinates (in metres). With it, the matrix the
 * viewer moves the model by is printed in `coordination` (the points stay world).
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import { readGrids } from "../src/grids.js";

const W = createRequire(import.meta.url)("web-ifc");
const [file, ...flags] = process.argv.slice(2);
if (!file) {
  console.error("usage: node tools/grids.mjs model.ifc [--coordinate-to-origin]");
  process.exit(2);
}
const api = new W.IfcAPI();
await api.Init();
const id = api.OpenModel(new Uint8Array(fs.readFileSync(file)), { COORDINATE_TO_ORIGIN: flags.includes("--coordinate-to-origin") });
// The coordination matrix is only known once geometry has been streamed, as in the conversion.
if (flags.includes("--coordinate-to-origin")) {
  api.StreamAllMeshes(id, () => {});
}
const grids = readGrids(api, id, W);
api.CloseModel(id);
process.stdout.write(`${JSON.stringify(grids, null, 1)}\n`);
