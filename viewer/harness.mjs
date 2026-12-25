/**
 * The bench: the BUILT viewer (app/Assets/viewer, `npm run build` first) served
 * the way the app serves it, without an app.
 *
 *   node harness.mjs path\to\model.ifc [more.ifc ...] [sheet.pdf ...] [port]
 *   node harness.mjs [port]     no model: open /sheet.html and pick the IFCs with its Öppna IFC…
 *
 * Open http://localhost:5180/index.html?model=/model/<file name> and the page
 * opens that model as if the app had said `open`. Every model given is served
 * by its file name, so `bench.receive` can open the others beside it. What the page would post to
 * the app goes to the console and to `window.bench.sent`; `window.bench.receive`
 * plays the app's side. It never ships: it is not in the build output.
 */

import { createServer } from "node:http";
import { open as openFile, readFile, stat } from "node:fs/promises";
import { basename, dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const bundle = resolve(here, "..", "app", "Assets", "viewer");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".ifc": "application/octet-stream",
  ".mvpc": "application/octet-stream",
  ".pdf": "application/pdf",
  ".json": "application/json; charset=utf-8",
};

/**
 * Serves the built viewer and `models` (paths) on `port`. `mounts` serves more
 * folders as they are: `{ "/lib/": "dist/lib" }` (the library canary). Resolves
 * to `{ port, url(name), close() }` once it listens.
 */
export function startBench({ models = [], port = 5180, mounts = {} } = {}) {
  /** The models served, by file name. */
  const isSheet = (arg) => extname(arg).toLowerCase() === ".pdf";
  const served = new Map(models.filter((arg) => !isSheet(arg)).map((arg) => [basename(resolve(arg)), resolve(arg)]));
  /** The sheet PDFs given beside the models, by file name: the Ritning page's (sheet.html). */
  const sheets = new Map(models.filter(isSheet).map((arg) => [basename(resolve(arg)), resolve(arg)]));

  /** The bench's stand-in for the app's .frag cache: in memory, keyed by file name. */
  const cached = new Map();
  const pending = new Map();
  /** The files a page has handed over to be saved, by name: the bench keeps them where the app would ask for a place. */
  const exported = new Map();

  const server = createServer(async (request, response) => {
    const address = new URL(request.url, "http://x");
    const path = decodeURIComponent(address.pathname);
    try {
      if (path.startsWith("/export/") && request.method === "POST") {
        // A file for the person to keep, as the page hands it to the app (host.js saveFile).
        const chunks = [];
        for await (const chunk of request) {
          chunks.push(chunk);
        }
        const name = path.slice("/export/".length);
        exported.set(name, Buffer.concat(chunks));
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ saved: true, name, path: `C:\\bench\\${name}` }));
        return;
      }
      if (path.startsWith("/export/") && exported.has(path.slice("/export/".length))) {
        response.writeHead(200, { "Content-Type": "application/octet-stream" });
        response.end(exported.get(path.slice("/export/".length)));
        return;
      }
      if (path.startsWith("/cache/") && request.method === "POST") {
        // A slice of a converted model, as the page hands it to the app.
        const chunks = [];
        for await (const chunk of request) {
          chunks.push(chunk);
        }
        const key = path.slice("/cache/".length);
        const total = Number(address.searchParams.get("total"));
        const offset = Number(address.searchParams.get("offset"));
        const target = pending.get(key) ?? Buffer.alloc(total);
        Buffer.concat(chunks).copy(target, offset);
        pending.set(key, target);
        if (offset + Buffer.concat(chunks).length >= total) {
          cached.set(key, target);
          pending.delete(key);
          console.log(`cached ${key}: ${total} bytes`);
        }
        response.writeHead(200);
        response.end();
        return;
      }
      if (path.startsWith("/cache/") && path.endsWith(".frag") && cached.has(path.slice(7, -5))) {
        const offset = Number(address.searchParams.get("offset"));
        const length = Number(address.searchParams.get("length"));
        response.writeHead(200, { "Content-Type": "application/octet-stream" });
        response.end(cached.get(path.slice(7, -5)).subarray(offset, offset + length));
        return;
      }
      let file;
      if (path.startsWith("/sheet/") && sheets.has(basename(path))) {
        // A sheet PDF, whole, as the app serves it to the Ritning page.
        response.writeHead(200, { "Content-Type": "application/pdf" });
        response.end(await readFile(sheets.get(basename(path))));
        return;
      }
      const asked = path.startsWith("/model/") ? served.get(basename(path)) : undefined;
      if (asked) {
        // As the app serves it: ?size, or a slice by ?offset=&length=, never whole.
        if (address.searchParams.has("size")) {
          const key = basename(asked);
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(JSON.stringify({
            size: (await stat(asked)).size,
            cacheKey: key,
            frag: cached.has(key) ? { url: `/cache/${encodeURIComponent(key)}.frag`, size: cached.get(key).byteLength } : null,
          }));
          return;
        }
        const offset = Number(address.searchParams.get("offset"));
        const length = Number(address.searchParams.get("length"));
        if (!(length > 0 && length <= 32 * 1024 * 1024 && offset >= 0)) {
          throw new Error("slices only");
        }
        const handle = await openFile(asked, "r");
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
        const mount = Object.keys(mounts).find((prefix) => path.startsWith(prefix));
        const base = mount ? resolve(mounts[mount]) : bundle;
        const rest = mount ? path.slice(mount.length) : path === "/" ? "index.html" : path;
        file = normalize(join(base, rest));
        if (!file.startsWith(base)) {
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
  });
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => {
      const { port: actual } = server.address();
      done({
        port: actual,
        url: (name) => `http://127.0.0.1:${actual}/index.html${name ? `?model=/model/${encodeURIComponent(name)}` : ""}`,
        close: () => new Promise((closed) => server.close(closed)),
      });
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const portArg = args.find((arg) => /^\d+$/.test(arg));
  const models = args.filter((arg) => arg !== portArg);
  const bench = await startBench({ models, port: Number(portArg ?? 5180) });
  const pdfs = models.filter((arg) => extname(arg).toLowerCase() === ".pdf");
  const ifcs = models.filter((arg) => !pdfs.includes(arg));
  console.log(bench.url(ifcs[0] ? basename(resolve(ifcs[0])) : null));
  // The Ritning page, with every model and every sheet given; with none, its own Öppna IFC opens the person's files.
  const part = (kind, list) => list.map((arg) => `${kind}=/${kind}/${encodeURIComponent(basename(resolve(arg)))}`);
  const given = [...part("model", ifcs), ...part("sheet", pdfs)];
  console.log(`http://127.0.0.1:${bench.port}/sheet.html${given.length > 0 ? `?${given.join("&")}` : ""}`);
}
