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
import { open as openFile, readFile, stat } from "node:fs/promises";
import { basename, dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const bundle = resolve(here, "..", "app", "Assets", "viewer");
const [modelArg, portArg] = process.argv.slice(2);
const model = modelArg ? resolve(modelArg) : null;
const port = Number(portArg ?? 5180);

/** The bench's stand-in for the app's .frag cache: one entry, in memory. */
let cached = null;
const pending = new Map();

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

createServer(async (request, response) => {
  const address = new URL(request.url, "http://x");
  const path = decodeURIComponent(address.pathname);
  try {
    if (path.startsWith("/cache/") && request.method === "POST") {
      // A slice of a converted model, as the page hands it to the app.
      const chunks = [];
      for await (const chunk of request) {
        chunks.push(chunk);
      }
      const total = Number(address.searchParams.get("total"));
      const offset = Number(address.searchParams.get("offset"));
      const target = pending.get("bench") ?? Buffer.alloc(total);
      Buffer.concat(chunks).copy(target, offset);
      pending.set("bench", target);
      if (offset + Buffer.concat(chunks).length >= total) {
        cached = target;
        pending.delete("bench");
        console.log(`cached ${total} bytes`);
      }
      response.writeHead(200);
      response.end();
      return;
    }
    if (path === "/cache/bench.frag" && cached) {
      const offset = Number(address.searchParams.get("offset"));
      const length = Number(address.searchParams.get("length"));
      response.writeHead(200, { "Content-Type": "application/octet-stream" });
      response.end(cached.subarray(offset, offset + length));
      return;
    }
    let file;
    if (path.startsWith("/model/") && model && basename(path) === basename(model)) {
      // As the app serves it: ?size, or a slice by ?offset=&length=, never whole.
      if (address.searchParams.has("size")) {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({
          size: (await stat(model)).size,
          cacheKey: "bench",
          frag: cached ? { url: "/cache/bench.frag", size: cached.byteLength } : null,
        }));
        return;
      }
      const offset = Number(address.searchParams.get("offset"));
      const length = Number(address.searchParams.get("length"));
      if (!(length > 0 && length <= 32 * 1024 * 1024 && offset >= 0)) {
        throw new Error("slices only");
      }
      const handle = await openFile(model, "r");
      try {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, offset);
        response.writeHead(200, { "Content-Type": "application/octet-stream" });
        response.end(buffer.subarray(0, bytesRead));
      } finally {
        await handle.close();
      }
      return;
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
