/**
 * The server (web/server/) over real HTTP on a free port, with its data and site in
 * temporary folders. Run: node --test web/test (web/deploy/test.sh unit).
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request as httpRequest } from "node:http";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, hostAllowed, writeAllowed } from "../server/server.mjs";
import { modelId, openStore } from "../server/store.mjs";

const MiB = 1024 * 1024;

/** A bundle as the viewer's packCache makes one: any bytes, then "MVANNOT1". */
function bundle(size, seed = 1) {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size - 8; i++) {
    bytes[i] = (i * 31 + seed * 7) & 0xff;
  }
  bytes.write("MVANNOT1", size - 8, "latin1");
  return bytes;
}

async function start(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), "mv-server-"));
  const site = join(dir, "site");
  await mkdir(join(site, "a", "1.0.0-test"), { recursive: true });
  await writeFile(join(site, "index.html"), "<!doctype html><title>t</title>");
  await writeFile(join(site, "a", "1.0.0-test", "main.js"), "console.log(1)");
  await writeFile(join(site, "a", "1.0.0-test", "main.js.gz"), gzipSync("console.log(1)"));
  await writeFile(join(site, "a", "1.0.0-test", "web-ifc.wasm"), Buffer.from([0, 97, 115, 109]));
  const store = await openStore(join(dir, "data"), { reserve: 0, ...options });
  const server = createServer(createApp({ store, site, diag: join(dir, "data", "diag"), info: { version: "1.0.0-test" } }));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    dir,
    store,
    base,
    async close() {
      await new Promise((done) => server.close(done));
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/** A request with full control of the headers (fetch will not set Host or Origin). */
function call(base, path, { method = "GET", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(`${base}${path}`, { method, headers: { ...(body ? { "Content-Length": body.length } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        let json = null;
        try {
          json = JSON.parse(raw.toString("utf8"));
        } catch {
          // Not JSON: a slice or a file.
        }
        resolve({ status: res.statusCode, headers: res.headers, raw, json });
      });
    });
    req.on("error", reject);
    req.end(body ?? undefined);
  });
}

/** Uploads `bytes` in slices of `slice`, as web/site/src/api.js does. Returns the last answer. */
async function upload(base, bytes, { project = "Projekt", name = "A.ifc", slice = 3 * MiB, ifcSize = 1000, ifcModified = 1700000000000 } = {}) {
  let answer = null;
  let id = null;
  let token = null;
  for (let offset = 0; offset < bytes.length; offset += slice) {
    const part = bytes.subarray(offset, Math.min(offset + slice, bytes.length));
    const query = offset === 0
      ? new URLSearchParams({ project, name, ifcSize, ifcModified, format: "fragments-3.4.8+test", total: bytes.length, offset: 0 })
      : new URLSearchParams({ id, upload: token, offset });
    answer = await call(base, `/api/models/upload?${query}`, { method: "POST", body: part });
    if (answer.status >= 300) {
      return answer;
    }
    id = answer.json.id ?? answer.json.model?.id;
    token = answer.json.upload;
  }
  return answer;
}

test("an upload in slices is listed once complete, and read back in slices exactly", async () => {
  const server = await start();
  try {
    const bytes = bundle(7 * MiB + 123);
    const first = await call(server.base, `/api/models/upload?${new URLSearchParams({ project: "P", name: "A.ifc", ifcSize: 5, ifcModified: 6, format: "f", total: bytes.length, offset: 0 })}`, { method: "POST", body: bytes.subarray(0, 3 * MiB) });
    assert.equal(first.status, 200);
    assert.equal(first.json.received, 3 * MiB);
    assert.equal((await call(server.base, "/api/models")).json.models.length, 0, "not listed while on its way");

    let at = 3 * MiB;
    let last;
    while (at < bytes.length) {
      const part = bytes.subarray(at, Math.min(at + 3 * MiB, bytes.length));
      last = await call(server.base, `/api/models/upload?${new URLSearchParams({ id: first.json.id, upload: first.json.upload, offset: at })}`, { method: "POST", body: part });
      at += part.length;
    }
    assert.equal(last.status, 201);
    const { model } = last.json;
    assert.equal(model.id, modelId("P", "A.ifc"));
    assert.equal(model.bytes, bytes.length);
    assert.match(model.rev, /^[0-9a-f]{16}$/);
    assert.deepEqual([model.project, model.name, model.ifcSize, model.ifcModified, model.format], ["P", "A.ifc", 5, 6, "f"]);

    const list = (await call(server.base, "/api/models")).json;
    assert.equal(list.models.length, 1);
    assert.equal(list.store.bytes, bytes.length);

    const back = [];
    for (let offset = 0; offset < bytes.length; offset += 2 * MiB) {
      const slice = await call(server.base, `/api/models/${model.id}?offset=${offset}&length=${2 * MiB}&rev=${model.rev}`);
      assert.equal(slice.status, 200);
      assert.equal(slice.headers["cache-control"], "private, max-age=31536000, immutable");
      back.push(slice.raw);
    }
    assert.ok(Buffer.concat(back).equals(bytes), "the same bytes come back");
    const tail = await call(server.base, `/api/models/${model.id}?offset=${bytes.length - 10}&length=100`);
    assert.equal(tail.raw.length, 10, "a slice past the end is cut there");
    assert.equal(tail.headers["cache-control"], "no-store", "without a revision a slice is not kept");
    assert.equal((await call(server.base, `/api/models/${model.id}?offset=0&length=${33 * MiB}`)).status, 400, "at most 32 MiB a slice");
    assert.equal((await call(server.base, `/api/models/${model.id}?offset=0&length=10&rev=0000000000000000`)).status, 412);
  } finally {
    await server.close();
  }
});

test("slices must come in order, and a newer upload of the same model wins", async () => {
  const server = await start();
  try {
    const bytes = bundle(4 * MiB);
    const q = (extra) => `/api/models/upload?${new URLSearchParams(extra)}`;
    const meta = { project: "P", name: "B.ifc", ifcSize: 1, ifcModified: 2, format: "f", total: bytes.length, offset: 0 };
    const a = await call(server.base, q(meta), { method: "POST", body: bytes.subarray(0, MiB) });
    const skipped = await call(server.base, q({ id: a.json.id, upload: a.json.upload, offset: 2 * MiB }), { method: "POST", body: bytes.subarray(2 * MiB, 3 * MiB) });
    assert.equal(skipped.status, 409);
    assert.equal(skipped.json.error, "out-of-order");
    assert.equal(skipped.json.received, MiB);

    const b = await call(server.base, q(meta), { method: "POST", body: bytes.subarray(0, MiB) });
    const stale = await call(server.base, q({ id: a.json.id, upload: a.json.upload, offset: MiB }), { method: "POST", body: bytes.subarray(MiB, 2 * MiB) });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.error, "replaced");
    const rest = await call(server.base, q({ id: b.json.id, upload: b.json.upload, offset: MiB }), { method: "POST", body: bytes.subarray(MiB) });
    assert.equal(rest.status, 201);
  } finally {
    await server.close();
  }
});

test("a slice cut off on its way is taken back out, and the upload goes on from where it was", async () => {
  const server = await start();
  try {
    const bytes = bundle(3 * MiB);
    const meta = new URLSearchParams({ project: "P", name: "C.ifc", ifcSize: 1, ifcModified: 2, format: "f", total: bytes.length, offset: 0 });
    const first = await call(server.base, `/api/models/upload?${meta}`, { method: "POST", body: bytes.subarray(0, MiB) });
    // Say a whole MiB, send half of it, and hang up.
    await new Promise((resolve) => {
      const req = httpRequest(`${server.base}/api/models/upload?${new URLSearchParams({ id: first.json.id, upload: first.json.upload, offset: MiB })}`, { method: "POST", headers: { "Content-Length": MiB } });
      req.on("error", () => resolve());
      req.write(bytes.subarray(MiB, MiB + MiB / 2));
      setTimeout(() => {
        req.destroy();
        resolve();
      }, 200);
    });
    await new Promise((r) => setTimeout(r, 200));
    const again = await call(server.base, `/api/models/upload?${new URLSearchParams({ id: first.json.id, upload: first.json.upload, offset: MiB })}`, { method: "POST", body: bytes.subarray(MiB, 2 * MiB) });
    assert.equal(again.status, 200, JSON.stringify(again.json));
    const last = await call(server.base, `/api/models/upload?${new URLSearchParams({ id: first.json.id, upload: first.json.upload, offset: 2 * MiB })}`, { method: "POST", body: bytes.subarray(2 * MiB) });
    assert.equal(last.status, 201);
    const back = await call(server.base, `/api/models/${last.json.model.id}?offset=0&length=${3 * MiB}`);
    assert.ok(back.raw.equals(bytes));
  } finally {
    await server.close();
  }
});

test("an IFC, or anything not made by the viewer, is refused", async () => {
  const server = await start();
  try {
    const ifc = Buffer.from("ISO-10303-21;\nHEADER;\nENDSEC;\nEND-ISO-10303-21;\nMVANNOT1");
    const refused = await upload(server.base, ifc, { name: "raw.ifc" });
    assert.equal(refused.status, 400);
    assert.equal(refused.json.error, "not-a-bundle");
    const junk = await upload(server.base, Buffer.alloc(100, 1), { name: "junk.ifc" });
    assert.equal(junk.json.error, "not-a-bundle");
    assert.equal((await call(server.base, "/api/models")).json.models.length, 0);
    assert.deepEqual((await readdir(server.store.dir)).filter((n) => n.includes("part")), [], "nothing left behind");
  } finally {
    await server.close();
  }
});

test("too large a model, or a full store, is refused before a byte is written", async () => {
  const server = await start({ modelMax: 2 * MiB, storeMax: 3 * MiB });
  try {
    const big = await upload(server.base, bundle(2 * MiB + 1), { name: "big.ifc" });
    assert.equal(big.status, 413);
    assert.equal((await upload(server.base, bundle(2 * MiB), { name: "one.ifc" })).status, 201);
    const full = await upload(server.base, bundle(2 * MiB), { name: "two.ifc" });
    assert.equal(full.status, 507);
    assert.equal(full.json.error, "store-full");
    // Replacing the model that is there counts without its old bytes.
    assert.equal((await upload(server.base, bundle(2 * MiB, 2), { name: "one.ifc" })).status, 201);
  } finally {
    await server.close();
  }
});

test("a new upload replaces the model: one entry, a new revision, the old one refused by name", async () => {
  const server = await start();
  try {
    const one = (await upload(server.base, bundle(MiB, 1))).json.model;
    const two = (await upload(server.base, bundle(MiB, 2), { ifcModified: 1800000000000 })).json.model;
    assert.equal(one.id, two.id);
    assert.notEqual(one.rev, two.rev);
    const { models } = (await call(server.base, "/api/models")).json;
    assert.equal(models.length, 1);
    assert.equal(models[0].ifcModified, 1800000000000);
    assert.equal((await call(server.base, `/api/models/${one.id}?offset=0&length=10&rev=${one.rev}`)).status, 412);
    assert.equal((await call(server.base, `/api/models/${two.id}?offset=0&length=10&rev=${two.rev}`)).status, 200);
    // The old revision's bytes go at the sweep once old enough, never the current one's.
    assert.equal((await readdir(server.store.dir)).filter((n) => n.endsWith(".mvfrag")).length, 2);
    await server.store.sweep({ oldAge: -1 });
    assert.deepEqual((await readdir(server.store.dir)).filter((n) => n.endsWith(".mvfrag")), [`${two.id}.${two.rev}.mvfrag`]);
  } finally {
    await server.close();
  }
});

test("a deleted model is gone, and the store reads its entries back after a restart", async () => {
  const server = await start();
  try {
    const a = (await upload(server.base, bundle(MiB), { name: "A.ifc" })).json.model;
    const b = (await upload(server.base, bundle(MiB), { name: "B.ifc", project: "Q" })).json.model;
    const again = await openStore(join(server.dir, "data"));
    assert.deepEqual(again.list().map((m) => m.id).sort(), [a.id, b.id].sort());
    assert.deepEqual(again.list().map((m) => m.project), ["Projekt", "Q"]);
    assert.equal((await call(server.base, `/api/models/${a.id}`, { method: "DELETE" })).status, 204);
    assert.equal((await call(server.base, `/api/models/${a.id}`, { method: "DELETE" })).status, 404);
    assert.equal((await call(server.base, `/api/models/${a.id}?offset=0&length=1`)).status, 404);
    assert.deepEqual((await call(server.base, "/api/models")).json.models.map((m) => m.name), ["B.ifc"]);
  } finally {
    await server.close();
  }
});

test("an upload left unfinished is swept once old", async () => {
  const server = await start();
  try {
    const bytes = bundle(2 * MiB);
    await call(server.base, `/api/models/upload?${new URLSearchParams({ project: "P", name: "D.ifc", ifcSize: 1, ifcModified: 2, format: "f", total: bytes.length, offset: 0 })}`, { method: "POST", body: bytes.subarray(0, MiB) });
    assert.deepEqual(await server.store.sweep(), [], "a fresh one stays");
    const removed = await server.store.sweep({ partAge: -1 });
    assert.equal(removed.length, 1);
    assert.deepEqual((await readdir(server.store.dir)).filter((n) => n.includes("part")), []);
  } finally {
    await server.close();
  }
});

test("only this server's names, and only its own pages may write", async () => {
  assert.ok(hostAllowed("10.10.10.10:8080"));
  assert.ok(hostAllowed("localhost:8080"));
  assert.ok(hostAllowed("pve.example.ts.net:8444"));
  assert.ok(hostAllowed("[::1]:8080"));
  assert.ok(!hostAllowed("evil.example.com"));
  assert.ok(!hostAllowed("ts.net.evil.com"));
  assert.ok(writeAllowed({ host: "a.ts.net", origin: "https://a.ts.net", "sec-fetch-site": "same-origin" }));
  assert.ok(writeAllowed({ host: "10.10.10.10:8080" }), "no browser: the app, curl");
  assert.ok(!writeAllowed({ host: "a.ts.net", origin: "https://evil.example" }));
  assert.ok(!writeAllowed({ host: "a.ts.net", "sec-fetch-site": "cross-site" }));

  const server = await start();
  try {
    assert.equal((await call(server.base, "/api/health", { headers: { Host: "evil.example.com" } })).status, 421);
    const id = modelId("P", "A.ifc");
    assert.equal((await call(server.base, `/api/models/${id}`, { method: "DELETE", headers: { Origin: "https://evil.example" } })).status, 403);
    assert.equal((await call(server.base, "/app/status")).status, 404, "app/ is the app's");
  } finally {
    await server.close();
  }
});

test("the site: no-cache with a validator, versions kept a year, compressed when taken, nothing outside", async () => {
  const server = await start();
  try {
    const index = await call(server.base, "/");
    assert.equal(index.status, 200);
    assert.equal(index.headers["content-type"], "text/html; charset=utf-8");
    assert.equal(index.headers["cache-control"], "no-cache");
    assert.equal((await call(server.base, "/", { headers: { "If-None-Match": index.headers.etag } })).status, 304);
    const js = await call(server.base, "/a/1.0.0-test/main.js", { headers: { "Accept-Encoding": "gzip, deflate" } });
    assert.equal(js.headers["content-encoding"], "gzip");
    assert.equal(js.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.equal(js.headers["content-type"], "text/javascript; charset=utf-8");
    assert.equal((await call(server.base, "/a/1.0.0-test/main.js")).raw.toString(), "console.log(1)");
    assert.equal((await call(server.base, "/a/1.0.0-test/web-ifc.wasm")).headers["content-type"], "application/wasm");
    assert.equal((await call(server.base, "/../data/models")).status, 404);
    assert.equal((await call(server.base, "/%2e%2e/%2e%2e/etc/passwd")).status, 404);
    assert.equal((await call(server.base, "/nothing.js")).status, 404);
  } finally {
    await server.close();
  }
});

test("a device's report is kept on disk", async () => {
  const server = await start();
  try {
    const body = Buffer.from(JSON.stringify({ kind: "self-test", results: [{ name: "webgl2", ok: true }] }));
    const answer = await call(server.base, "/api/diag", { method: "POST", body, headers: { "Content-Type": "application/json", "User-Agent": "probe" } });
    assert.equal(answer.status, 201);
    const saved = JSON.parse(await readFile(join(server.dir, "data", "diag", `${answer.json.id}.json`), "utf8"));
    assert.equal(saved.kind, "self-test");
    assert.equal(saved.userAgent, "probe");
    assert.equal((await call(server.base, "/api/diag", { method: "POST", body: Buffer.from("{nope") })).status, 400);
  } finally {
    await server.close();
  }
});

