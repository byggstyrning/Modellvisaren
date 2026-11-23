/**
 * The converted models the server keeps, on disk under `<data>/models/`.
 *
 * A model is a bundle the viewer made in the uploading browser: the .frag with the
 * annotations after it (viewer/src/annotations.js, packCache), never the IFC. It is
 * identified by its project and its file name: uploading the same name to the same
 * project again replaces it, so a project holds one revision of each model.
 *
 *   <id>.json            the entry; written last, so an entry is listed only when complete
 *   <id>.<rev>.mvfrag    its bytes; rev is the start of their SHA-256
 *   <id>.part            an upload on its way, written slice by slice, in order
 *   <id>.part.json       what that upload is, and how much of it has arrived
 *
 * The bytes of a revision are never changed in place: a new upload ends as a new file,
 * the entry is then switched to it, and the old file is removed later. A reader that
 * names the revision it wants (`rev`) is refused once another has replaced it, instead
 * of being handed bytes of two revisions. The same pattern as the app's FragCache.cs:
 * a .part renamed when complete, out-of-order slices refused.
 */

import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const MiB = 1024 * 1024;
export const GiB = 1024 * MiB;
/** The largest slice read or written in one request (the viewer's own slice limit). */
export const SLICE_MAX = 32 * MiB;
/** What every bundle ends with (annotations.js MAGIC): an upload that does not is no bundle. */
const BUNDLE_END = Buffer.from("MVANNOT1");
const IFC_START = Buffer.from("ISO-10303-21");

/** A store error with the HTTP status and the JSON body the API answers it with. */
export class StoreError extends Error {
  constructor(status, body) {
    super(body.message ?? body.error);
    this.status = status;
    this.body = body;
  }
}

const fail = (status, error, message, more = {}) => {
  throw new StoreError(status, { error, message, ...more });
};

/** The id of a model: stable across its revisions, safe in a file name and a URL. */
export function modelId(project, name) {
  return createHash("sha256").update(`mv-model/1\n${project}\n${name}`).digest("hex").slice(0, 32);
}

export const isId = (id) => typeof id === "string" && /^[0-9a-f]{32}$/.test(id);
const isRev = (rev) => typeof rev === "string" && /^[0-9a-f]{16}$/.test(rev);

/** A project or file name as typed: trimmed, no control characters, not too long. */
function text(value, what, max) {
  const clean = String(value ?? "").trim();
  if (!clean || clean.length > max || /[\u0000-\u001f\u007f]/.test(clean)) {
    fail(400, "bad-request", `${what}: 1 to ${max} characters, no control characters`);
  }
  return clean;
}

function whole(value, what, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    fail(400, "bad-request", `${what}: a whole number from ${min} to ${max}`);
  }
  return n;
}

/** Writes a file so that it is either the old one or the new one, never half of either. */
async function writeAtomic(file, content) {
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  const handle = await open(tmp, "w");
  try {
    await handle.writeFile(content);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmp, file);
}

async function syncDir(dir) {
  const handle = await open(dir, "r");
  try {
    await handle.sync();
  } catch {
    // Not every file system syncs a directory; the rename is still atomic.
  } finally {
    await handle.close();
  }
}

/**
 * Opens the store in `dir`. Limits in bytes: `modelMax` per model, `storeMax` for all
 * models together, `reserve` that must stay free on the disk after an upload.
 */
export async function openStore(dir, { modelMax = 1 * GiB, storeMax = 10 * GiB, reserve = 3 * GiB, now = () => Date.now() } = {}) {
  const models = join(dir, "models");
  await mkdir(models, { recursive: true });

  /** The complete entries, by id. The store is the only writer of its folder. */
  const entries = new Map();
  for (const name of await readdir(models)) {
    if (!/^[0-9a-f]{32}\.json$/.test(name)) {
      continue;
    }
    try {
      const entry = JSON.parse(await readFile(join(models, name), "utf8"));
      const data = await stat(join(models, `${entry.id}.${entry.rev}.mvfrag`));
      if (data.size === entry.bytes) {
        entries.set(entry.id, entry);
      }
    } catch {
      // An entry without its bytes is not listed; the sweep clears what is left of it.
    }
  }

  /** Writes per id run one after another: two requests never write one file at once. */
  const lanes = new Map();
  function inLane(id, work) {
    const before = lanes.get(id) ?? Promise.resolve();
    const run = before.catch(() => {}).then(work);
    const tail = run.catch(() => {});
    lanes.set(id, tail);
    tail.then(() => {
      if (lanes.get(id) === tail) {
        lanes.delete(id);
      }
    });
    return run;
  }

  const dataFile = (entry) => join(models, `${entry.id}.${entry.rev}.mvfrag`);
  const partFile = (id) => join(models, `${id}.part`);
  const partInfo = (id) => join(models, `${id}.part.json`);

  async function readPart(id) {
    try {
      return JSON.parse(await readFile(partInfo(id), "utf8"));
    } catch {
      return null;
    }
  }

  function used(except = null) {
    let sum = 0;
    for (const entry of entries.values()) {
      if (entry.id !== except) {
        sum += entry.bytes;
      }
    }
    return sum;
  }

  async function free() {
    const fs = await statfs(models);
    return Number(fs.bavail) * Number(fs.bsize);
  }

  /** The entries, by project and then name. */
  function list() {
    return [...entries.values()].sort((a, b) => a.project.localeCompare(b.project, "sv") || a.name.localeCompare(b.name, "sv"));
  }

  function get(id) {
    return isId(id) ? entries.get(id) ?? null : null;
  }

  /**
   * Where to read `length` bytes at `offset` of a model: `{ file, start, length, entry }`,
   * the length cut at the end of the file. `rev`, when given, must be the model's own.
   */
  function slice(id, { offset, length, rev = null }) {
    const entry = get(id);
    if (!entry) {
      fail(404, "not-found", "no such model");
    }
    if (rev !== null && rev !== entry.rev) {
      fail(412, "replaced", "the model was replaced by a newer upload", { rev: entry.rev });
    }
    const start = whole(offset, "offset", { max: entry.bytes });
    const want = whole(length, "length", { min: 1, max: SLICE_MAX });
    return { file: dataFile(entry), start, length: Math.min(want, entry.bytes - start), entry };
  }

  /**
   * Takes one slice of an upload. The first (no `upload`, offset 0) says what the model is
   * and starts it; each next one names the upload and its offset, which must be where the
   * last one ended. `body` is an async iterable of Buffers, `length` its Content-Length.
   * Resolves to `{ upload, received, total }`, or `{ model }` once the last slice is in.
   */
  function receive(query, body, length) {
    const size = whole(length, "Content-Length", { min: 1, max: SLICE_MAX });
    if (!query.upload) {
      const project = text(query.project, "project", 100);
      const name = text(query.name, "name", 200);
      const id = modelId(project, name);
      return inLane(id, () => start(id, { project, name, query, body, size }));
    }
    const id = String(query.id ?? "");
    if (!isId(id)) {
      fail(400, "bad-request", "id: the upload's model id");
    }
    return inLane(id, () => more(id, { query, body, size }));
  }

  async function start(id, { project, name, query, body, size }) {
    if (whole(query.offset ?? 0, "offset") !== 0) {
      fail(400, "bad-request", "a new upload starts at offset 0");
    }
    const total = whole(query.total, "total", { min: 1, max: Number.MAX_SAFE_INTEGER });
    if (total > modelMax) {
      fail(413, "too-large", `a model may be at most ${Math.round(modelMax / MiB)} MB`, { limit: modelMax });
    }
    if (size > total) {
      fail(400, "bad-request", "the slice is longer than the model");
    }
    const usedNow = used(id);
    if (usedNow + total > storeMax) {
      fail(507, "store-full", "the server's model store is full: delete models first", { used: usedNow, limit: storeMax });
    }
    const freeNow = await free();
    if (freeNow - total < reserve) {
      fail(507, "disk-full", "the server's disk is nearly full", { free: freeNow, needed: total, reserve });
    }
    const info = {
      id,
      project,
      name,
      ifcSize: whole(query.ifcSize, "ifcSize"),
      ifcModified: whole(query.ifcModified, "ifcModified"),
      format: text(query.format, "format", 100),
      total,
      received: 0,
      upload: randomBytes(12).toString("hex"),
      started: now(),
      updated: now(),
    };
    // A new upload of the same model replaces one on its way: its next slice is refused.
    await writeFile(partFile(id), "");
    await writeAtomic(partInfo(id), JSON.stringify(info));
    return write(id, info, body, size);
  }

  async function more(id, { query, body, size }) {
    const info = await readPart(id);
    if (!info) {
      fail(410, "gone", "no such upload: start it again");
    }
    if (info.upload !== query.upload) {
      fail(409, "replaced", "another upload of this model started since");
    }
    const offset = whole(query.offset, "offset");
    if (offset !== info.received) {
      fail(409, "out-of-order", `expected the slice at ${info.received}`, { received: info.received });
    }
    if (offset + size > info.total) {
      fail(400, "bad-request", "the slice reaches past the model's end");
    }
    return write(id, info, body, size);
  }

  /** Writes the slice at `info.received`; on anything short of all of it, takes it back out. */
  async function write(id, info, body, size) {
    const handle = await open(partFile(id), "r+");
    let written = 0;
    try {
      await handle.truncate(info.received);
      for await (const chunk of body) {
        if (written + chunk.length > size) {
          fail(400, "bad-request", "more bytes than Content-Length");
        }
        await handle.write(chunk, 0, chunk.length, info.received + written);
        written += chunk.length;
      }
      if (written !== size) {
        fail(400, "incomplete", `the slice ended after ${written} of ${size} bytes`);
      }
      await handle.sync();
    } catch (error) {
      await handle.truncate(info.received).catch(() => {});
      throw error;
    } finally {
      await handle.close();
    }
    info.received += size;
    info.updated = now();
    await writeAtomic(partInfo(id), JSON.stringify(info));
    if (info.received < info.total) {
      return { id, upload: info.upload, received: info.received, total: info.total };
    }
    return { model: await finish(id, info) };
  }

  /** The last slice is in: checks the bundle, gives it its revision and lists it. */
  async function finish(id, info) {
    const part = partFile(id);
    const ends = Buffer.alloc(16);
    const handle = await open(part, "r");
    try {
      await handle.read(ends, 0, 12, 0);
      if (ends.subarray(0, 12).equals(IFC_START)) {
        await removePart(id);
        fail(400, "not-a-bundle", "this is an IFC: the browser converts it and uploads the result");
      }
      await handle.read(ends, 0, 8, info.total - 8);
      if (!ends.subarray(0, 8).equals(BUNDLE_END)) {
        await removePart(id);
        fail(400, "not-a-bundle", "not a converted model from the viewer");
      }
    } finally {
      await handle.close();
    }
    const sha256 = await hashFile(part);
    const entry = {
      id,
      project: info.project,
      name: info.name,
      bytes: info.total,
      rev: sha256.slice(0, 16),
      sha256,
      ifcSize: info.ifcSize,
      ifcModified: info.ifcModified,
      format: info.format,
      uploaded: now(),
    };
    await rename(part, dataFile(entry));
    await writeAtomic(join(models, `${id}.json`), JSON.stringify(entry));
    await syncDir(models);
    await rm(partInfo(id), { force: true });
    entries.set(id, entry);
    return entry;
  }

  async function removePart(id) {
    await rm(partFile(id), { force: true });
    await rm(partInfo(id), { force: true });
  }

  /** Deletes a model. False when there was none. */
  function remove(id) {
    if (!isId(id)) {
      return Promise.resolve(false);
    }
    return inLane(id, async () => {
      const entry = entries.get(id);
      await removePart(id);
      if (!entry) {
        return false;
      }
      // The entry first: a model without it is no longer listed, whatever happens next.
      await rm(join(models, `${id}.json`), { force: true });
      entries.delete(id);
      await rm(dataFile(entry), { force: true });
      return true;
    });
  }

  /**
   * Clears what nothing will finish or read: uploads untouched for `partAge`, bytes of
   * revisions replaced more than `oldAge` ago, temporary files. Returns what it removed.
   */
  async function sweep({ partAge = 24 * 3600e3, oldAge = 10 * 60e3 } = {}) {
    const removed = [];
    for (const name of await readdir(models)) {
      const file = join(models, name);
      let match;
      if (name.endsWith(".tmp")) {
        const info = await stat(file).catch(() => null);
        if (info && now() - info.mtimeMs > oldAge) {
          await rm(file, { force: true });
          removed.push(name);
        }
      } else if ((match = /^([0-9a-f]{32})\.part\.json$/.exec(name))) {
        const info = await readPart(match[1]);
        if (!info || now() - info.updated > partAge) {
          await inLane(match[1], () => removePart(match[1]));
          removed.push(name);
        }
      } else if ((match = /^([0-9a-f]{32})\.part$/.exec(name))) {
        if (!(await readPart(match[1]))) {
          await rm(file, { force: true });
          removed.push(name);
        }
      } else if ((match = /^([0-9a-f]{32})\.([0-9a-f]{16})\.mvfrag$/.exec(name))) {
        const [, id, rev] = match;
        const entry = entries.get(id);
        const info = await stat(file).catch(() => null);
        if (entry?.rev !== rev && info && now() - Math.max(info.mtimeMs, entry?.uploaded ?? 0) > oldAge) {
          await rm(file, { force: true });
          removed.push(name);
        }
      }
    }
    return removed;
  }

  return {
    dir: models,
    list,
    get,
    slice,
    receive,
    remove,
    sweep,
    used: () => used(),
    limits: { modelMax, storeMax, reserve },
    free,
  };
}

/** The SHA-256 of a file, read as a stream: a gigabyte never sits in memory. */
export function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

export { isRev };
