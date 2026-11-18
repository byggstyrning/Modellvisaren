/**
 * Writes canary-cloud.mvpc: a small scan of the canary IFC (canary.ifc) in that
 * IFC's own coordinates (metres, Z up) - points 1 cm in front of wall A's face
 * (IFC y = -0.01, x 0.5..9.5, z 0.2..2.8), in a red the canary can tell from
 * the model, and a patch of floor just above the slab (z 0.005) in front of it,
 * without a colour of its own.
 *
 *   node test/fixtures/make-cloud.mjs      (from viewer/)
 *
 * The file is committed; this is how it was made.
 */

import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSmallCloud } from "../../src/pointcloud/format.js";

let seed = 20261118;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const points = [];
for (let i = 0; i < 16000; i++) {
  points.push([0.5 + rnd() * 9, -0.01, 0.2 + rnd() * 2.6, 20000 + Math.floor(rnd() * 20000), 230, 30, 30, 255]);
}
for (let i = 0; i < 8000; i++) {
  points.push([1 + rnd() * 8, -3 + rnd() * 2, 0.005, 40000 + Math.floor(rnd() * 20000), 0, 0, 0, 0]);
}
const bytes = buildSmallCloud(points, { leaf: 3000 });
const out = join(dirname(fileURLToPath(import.meta.url)), "canary-cloud.mvpc");
await writeFile(out, bytes);
console.log(`${out}: ${points.length} points, ${bytes.byteLength} bytes`);
