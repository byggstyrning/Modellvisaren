/**
 * The bench: the BUILT viewer (app/Assets/viewer, `npm run build` first) served
 * the way the app serves it, without an app.
 *
 *   node harness.mjs path\to\model.ifc [port]
 *
 * Open http://localhost:5180/index.html?model=/model/<file name> and the page
 * opens that model as if the app had said `open`. What the page would post to
 * the app goes to the console and to `window.bench.sent`; `window.bench.receive`
 * plays the app's side. It never ships: it is not in the build output.
 */

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { basename, dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const bundle = resolve(here, "..", "app", "Assets", "viewer");
const [modelArg, portArg] = process.argv.slice(2);
const model = modelArg ? resolve(modelArg) : null;
const port = Number(portArg ?? 5180);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  try {
    let file;
    if (path.startsWith("/model/") && model && basename(path) === basename(model)) {
      file = model;
    } else {
      file = normalize(join(bundle, path === "/" ? "index.html" : path));
      if (!file.startsWith(bundle)) {
        throw new Error("outside");
      }
    }
    const body = await readFile(file);
    response.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
}).listen(port, () => {
  console.log(`http://localhost:${port}/index.html${model ? `?model=/model/${encodeURIComponent(basename(model))}` : ""}`);
});
