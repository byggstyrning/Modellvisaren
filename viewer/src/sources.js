/**
 * Where a model comes from, made into one shape: `{ size, read(offset, length) }`,
 * which src/slices.js reads in slices.
 *
 * A source passed to `viewer.open` (or handed back by a cache's `get`) is one of
 *   { read(offset, length) -> Promise<Uint8Array>, size }   any reader: the app's sliced URLs are one
 *   { file: Blob }                                          a File from an <input> or a drop; read in slices, never whole
 *   { bytes: ArrayBuffer | Uint8Array }                     already in memory
 *   { url }                                                 fetched whole with a plain GET
 * A gigabyte IFC is best given as `read` or `file`: `url` and `bytes` hold the
 * whole file at once.
 */

export async function toReader(source, fetchImpl = fetch) {
  if (typeof source?.read === "function") {
    if (!Number.isFinite(source.size)) {
      throw new Error("a source with read() needs its size");
    }
    return { size: source.size, read: source.read };
  }
  if (source?.file) {
    const { file } = source;
    return {
      size: file.size,
      read: async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
    };
  }
  if (source?.bytes) {
    return fromBytes(source.bytes);
  }
  if (source?.url) {
    const response = await fetchImpl(source.url);
    if (!response.ok) {
      throw new Error(`${source.url}: ${response.status} ${response.statusText}`);
    }
    return fromBytes(await response.arrayBuffer());
  }
  throw new Error("a model source needs one of read, file, bytes or url");
}

function fromBytes(bytes) {
  const all = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength);
  // A COPY per slice: the slices are transferred to the conversion worker,
  // which would otherwise take the caller's buffer with them.
  return { size: all.byteLength, read: async (offset, length) => all.slice(offset, offset + length) };
}
