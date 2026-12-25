// Bake an IFC to a .frag with a given fragments install, the server converter's settings
// (default importer settings, distanceThreshold 100000, raw:false = deflated).
//   node bake-any.mjs <node_modules dir> <in.ifc> <out.frag>
import fs from "node:fs"; import { pathToFileURL } from "node:url";
const [nm, inp, out] = process.argv.slice(2);
const FRAGS = await import(pathToFileURL(`${nm}/@thatopen/fragments/dist/index.mjs`).href);
const importer = new FRAGS.IfcImporter();
importer.wasm = { absolute: true, path: `${nm}/web-ifc/`.replace(/\/g, "/") };
importer.distanceThreshold = 100000;
const w = console.warn; const warns = []; console.warn = (...a) => warns.push(String(a[0]).slice(0, 160));
const frag = await importer.process({ bytes: new Uint8Array(fs.readFileSync(inp)), id: "m" });
console.warn = w;
fs.writeFileSync(out, frag);
const v = JSON.parse(fs.readFileSync(`${nm}/@thatopen/fragments/package.json`, "utf8")).version;
console.log(`fragments ${v}: ${out.split(/[\/]/).pop()} ${frag.byteLength} bytes; warnings ${warns.length}`);
