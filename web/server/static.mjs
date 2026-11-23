/**
 * The site's files, as web/build.mjs leaves them in the site folder:
 *
 *   index.html, diag.html, site.json, manifest.webmanifest, icons/   change with every deploy:
 *                                                                    `no-cache`, so a reload
 *                                                                    always asks
 *   a/<version>/...                                                  one version's files, never
 *                                                                    changed once written:
 *                                                                    cached for a year
 *
 * A text file built with `.br` and `.gz` beside it is sent compressed to a browser that
 * takes it. Nothing outside the site folder is ever served.
 */

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

export const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".ifc": "application/octet-stream",
  ".pack": "application/octet-stream",
  ".zip": "application/zip",
};

/** Where `path` (the URL's, decoded) lies in `root`, or null when it would leave it. */
export function resolveIn(root, path) {
  const rest = path === "/" ? "index.html" : path.replace(/^\/+/, "");
  if (rest.includes("\0")) {
    return null;
  }
  const file = normalize(join(root, rest));
  return file.startsWith(root.endsWith(sep) ? root : root + sep) ? file : null;
}

async function fileOf(path) {
  try {
    const info = await stat(path);
    return info.isFile() ? info : null;
  } catch {
    return null;
  }
}

/** Serves `path` from `root`. False when there is no such file (the caller answers 404). */
export async function serveStatic(root, path, request, response) {
  const file = resolveIn(root, path);
  const info = file && (await fileOf(file));
  if (!info) {
    return false;
  }
  const type = TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
  const immutable = path.startsWith("/a/");
  const headers = {
    "Content-Type": type,
    "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    "X-Content-Type-Options": "nosniff",
    Vary: "Accept-Encoding",
  };
  const etag = `"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  if (!immutable) {
    headers.ETag = etag;
    if (request.headers["if-none-match"] === etag) {
      response.writeHead(304, headers);
      response.end();
      return true;
    }
  }
  let send = file;
  let size = info.size;
  const accepts = String(request.headers["accept-encoding"] ?? "");
  for (const [encoding, suffix] of [["br", ".br"], ["gzip", ".gz"]]) {
    if (new RegExp(`\\b${encoding}\\b`).test(accepts)) {
      const packed = await fileOf(file + suffix);
      if (packed) {
        send = file + suffix;
        size = packed.size;
        headers["Content-Encoding"] = encoding;
        break;
      }
    }
  }
  headers["Content-Length"] = size;
  response.writeHead(200, headers);
  if (request.method === "HEAD") {
    response.end();
    return true;
  }
  await new Promise((resolve) => {
    const stream = createReadStream(send);
    stream.on("error", () => {
      response.destroy();
      resolve();
    });
    stream.on("end", resolve);
    stream.pipe(response);
  });
  return true;
}
