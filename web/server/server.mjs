/**
 * Modellvisaren's server: the web version's files, and the converted models people upload
 * to it from a computer and open on their phones (store.mjs). Node only, no dependencies.
 *
 *   GET    api/health                                 alive, which version, how much is stored
 *   GET    api/models                                 { models: [...], store: { bytes, limit } }
 *   GET    api/models/<id>?offset=&length=[&rev=]     a slice of a model's bytes (at most 32 MiB)
 *   POST   api/models/upload?project=&name=&ifcSize=&ifcModified=&format=&total=&offset=0
 *   POST   api/models/upload?id=&upload=&offset=      the next slice of that upload
 *   DELETE api/models/<id>
 *   POST   api/diag                                   a report from a device's self-test (JSON)
 *   app/...                                           never: those addresses are the iPhone app's own
 *   anything else                                     the site (static.mjs)
 *
 * There is no login. It is reached only over the tailnet (web/deploy/), and two guards keep
 * pages on other sites from using it through someone's browser: requests must name a host it
 * is meant to be reached by (an IP address, localhost or a *.ts.net name; a DNS rebinding
 * attack names another), and a write must come from this site's own pages.
 *
 *   MV_DATA=<dir> MV_SITE=<dir> [MV_PORT=8080] node server/server.mjs
 */

import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GiB, StoreError, openStore } from "./store.mjs";
import { serveStatic } from "./static.mjs";

const DIAG_MAX = 4 * 1024 * 1024;
const DIAG_KEEP = 500;

/** A host this server is meant to be reached by: an IP address, localhost or a tailnet name. */
export function hostAllowed(host) {
  const name = String(host ?? "").toLowerCase().replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1");
  return name === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || name.includes(":") || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(name);
}

/** A write from this site's own pages (or from no browser at all: the app, curl). */
export function writeAllowed(headers) {
  const site = headers["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "none") {
    return false;
  }
  if (headers.origin) {
    try {
      return new URL(headers.origin).host === headers.host;
    } catch {
      return false;
    }
  }
  return true;
}

function send(response, status, body, headers = {}) {
  const text = body === undefined ? "" : JSON.stringify(body);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...(text ? { "Content-Length": Buffer.byteLength(text) } : {}),
    ...headers,
  });
  response.end(text);
}

async function readBody(request, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > max) {
      throw new StoreError(413, { error: "too-large", message: `at most ${max} bytes` });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * The request handler. `store` from store.mjs; `site` the folder web/build.mjs filled;
 * `diag` where device reports go; `info` what api/health tells about this build.
 */
export function createApp({ store, site, diag, info = {} }) {
  const started = Date.now();

  async function handle(request, response) {
    const url = new URL(request.url, "http://x");
    let path;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return send(response, 400, { error: "bad-request", message: "a bad path" });
    }
    const query = Object.fromEntries(url.searchParams);
    const method = request.method;

    if (!hostAllowed(request.headers.host)) {
      return send(response, 421, { error: "wrong-host", message: "not served under this name" });
    }
    if (path === "/app" || path.startsWith("/app/")) {
      return send(response, 404, { error: "not-found", message: "app/ is the iPhone app's own" });
    }
    if (path.startsWith("/api/")) {
      if (method !== "GET" && method !== "HEAD" && !writeAllowed(request.headers)) {
        return send(response, 403, { error: "forbidden", message: "only this site's own pages may change it" });
      }
      return api(path.slice(5), method, query, request, response);
    }
    if (method !== "GET" && method !== "HEAD") {
      return send(response, 405, { error: "method", message: "the site is read only" });
    }
    if (!(await serveStatic(site, path, request, response))) {
      send(response, 404, { error: "not-found", message: "no such file" });
    }
  }

  async function api(path, method, query, request, response) {
    let match;
    if (path === "health" && method === "GET") {
      return send(response, 200, {
        ok: true,
        ...info,
        started,
        models: store.list().length,
        bytes: store.used(),
        free: await store.free(),
      });
    }
    if (path === "models" && method === "GET") {
      return send(response, 200, {
        models: store.list(),
        store: { bytes: store.used(), limit: store.limits.storeMax, modelMax: store.limits.modelMax },
      });
    }
    if (path === "models/upload" && method === "POST") {
      const length = request.headers["content-length"];
      if (length === undefined) {
        return send(response, 411, { error: "length-required", message: "Content-Length is required" });
      }
      const result = await store.receive(query, request, Number(length));
      return send(response, result.model ? 201 : 200, result);
    }
    if ((match = /^models\/([^/]+)$/.exec(path))) {
      const id = match[1];
      if (method === "GET" || method === "HEAD") {
        const slice = store.slice(id, { offset: query.offset, length: query.length, rev: query.rev ?? null });
        response.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": slice.length,
          // A slice of a named revision never changes: the browser may keep it.
          "Cache-Control": query.rev ? "private, max-age=31536000, immutable" : "no-store",
          "X-Content-Type-Options": "nosniff",
          "X-MV-Rev": slice.entry.rev,
        });
        if (method === "HEAD" || slice.length === 0) {
          return response.end();
        }
        return new Promise((done) => {
          const stream = createReadStream(slice.file, { start: slice.start, end: slice.start + slice.length - 1 });
          stream.on("error", () => {
            response.destroy();
            done();
          });
          stream.on("end", done);
          stream.pipe(response);
        });
      }
      if (method === "DELETE") {
        return (await store.remove(id)) ? send(response, 204) : send(response, 404, { error: "not-found", message: "no such model" });
      }
    }
    if (path === "diag" && method === "POST") {
      const body = await readBody(request, DIAG_MAX);
      let report;
      try {
        report = JSON.parse(body.toString("utf8"));
      } catch {
        return send(response, 400, { error: "bad-request", message: "a report is JSON" });
      }
      await mkdir(diag, { recursive: true });
      const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}`;
      await writeFile(join(diag, `${id}.json`), JSON.stringify({ received: Date.now(), userAgent: request.headers["user-agent"], ...report }, null, 1));
      const kept = (await readdir(diag)).filter((name) => name.endsWith(".json")).sort();
      for (const name of kept.slice(0, Math.max(0, kept.length - DIAG_KEEP))) {
        await rm(join(diag, name), { force: true });
      }
      return send(response, 201, { id });
    }
    return send(response, 404, { error: "not-found", message: "no such API" });
  }

  return async (request, response) => {
    const begun = Date.now();
    try {
      await handle(request, response);
    } catch (error) {
      if (error instanceof StoreError) {
        // The client may still be sending a body the store refused; it is not read.
        if (!response.headersSent) {
          send(response, error.status, error.body, { Connection: "close" });
        }
      } else {
        console.error(request.method, request.url, error);
        if (!response.headersSent) {
          send(response, 500, { error: "internal", message: String(error?.message ?? error) });
        } else {
          response.destroy();
        }
      }
    } finally {
      if (request.url.startsWith("/api/") && !request.url.startsWith("/api/health")) {
        console.log(`${new Date().toISOString()} ${request.method} ${request.url.slice(0, 120)} ${response.statusCode} ${Date.now() - begun} ms`);
      }
    }
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = resolve(process.env.MV_DATA ?? "data");
  const site = resolve(process.env.MV_SITE ?? "dist");
  const port = Number(process.env.MV_PORT ?? 8080);
  const bytes = (name, fallback) => (process.env[name] ? Number(process.env[name]) : fallback);
  const store = await openStore(data, {
    modelMax: bytes("MV_MODEL_MAX", 1 * GiB),
    storeMax: bytes("MV_STORE_MAX", 10 * GiB),
    reserve: bytes("MV_RESERVE", 3 * GiB),
  });
  const sweep = () => store.sweep().then((removed) => removed.length && console.log("swept", removed.join(", "))).catch((error) => console.error("sweep", error));
  await sweep();
  setInterval(sweep, 3600e3).unref();
  const info = { version: process.env.MV_VERSION ?? "dev", commit: process.env.MV_COMMIT ?? "" };
  const server = createServer(createApp({ store, site, diag: join(data, "diag"), info }));
  // A slice upload of 32 MiB over a slow link takes a while; the defaults would cut it.
  server.requestTimeout = 10 * 60e3;
  server.listen(port, "0.0.0.0", () => console.log(`modellvisaren ${info.version} on :${port}, site ${site}, data ${data}`));
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
