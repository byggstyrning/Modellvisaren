/**
 * A model held as SLICES, and read back as one file.
 *
 * The app never serves a model whole (Views/ModelViewer.xaml.cs, SliceBytes):
 * a 1.3 GB IFC as one response killed the app. The page fetches it in slices,
 * keeps them as they arrive - no single allocation the size of the file - and
 * hands web-ifc a read callback over them (OpenModelFromCallback), which asks
 * for (offset, size) pieces that may straddle two slices.
 *
 * Pure apart from `slicedUrl`, which takes the fetch to use, so the
 * arithmetic is asserted on in test/slices.test.mjs without a network. The
 * slices come from any source (readSlices); the app's sliced URLs are one.
 */

/** The slices a file of `size` bytes is fetched as: [{offset, length}]. */
export function plan(size, slice) {
  const parts = [];
  for (let offset = 0; offset < size; offset += slice) {
    parts.push({ offset, length: Math.min(slice, size - offset) });
  }
  return parts;
}

/**
 * Reads every slice of `source` - `{ size, read(offset, length) }`, any source
 * a model can come from (src/sources.js) - a few at a time. `onProgress(share)`
 * is told how much has arrived. Returns the slices in file order. A slice that
 * comes back short is an error, not a corrupt model.
 */
export async function readSlices(source, slice, options = {}) {
  const slices = [];
  await eachSlice(source, slice, options, (index, offset, bytes) => {
    slices[index] = bytes;
  });
  return slices;
}

/**
 * Every slice of `source` copied into ONE array of its size as it arrives, each
 * slice dropped as soon as it is copied: the whole file plus the few slices in
 * flight, never the slices and the joined file both (for a .frag about to be
 * loaded, which wants it in one piece). Same errors as readSlices.
 */
export async function readWhole(source, slice, options = {}) {
  const whole = new Uint8Array(source.size);
  await eachSlice(source, slice, options, (index, offset, bytes) => {
    whole.set(bytes, offset);
  });
  return whole;
}

async function eachSlice(source, slice, { parallel = 4, onProgress } = {}, take) {
  const { size } = source;
  const parts = plan(size, slice);
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < parts.length) {
      const index = next++;
      const { offset, length } = parts[index];
      const bytes = await source.read(offset, length);
      if (bytes.byteLength !== length) {
        throw new Error(`slice at ${offset}: ${bytes.byteLength} bytes, expected ${length}`);
      }
      take(index, offset, bytes);
      done += length;
      onProgress?.(done / size);
    }
  }
  await Promise.all(Array.from({ length: Math.min(parallel, parts.length) }, worker));
}

/**
 * The app's way of serving a file (Views/ModelViewer.xaml.cs, SliceBytes):
 * `url?offset=N&length=M`, never whole. As a source for readSlices.
 */
export function slicedUrl(url, size, fetchImpl = fetch) {
  return {
    size,
    async read(offset, length) {
      const response = await fetchImpl(`${url}?offset=${offset}&length=${length}`);
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`);
      }
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}

/** Every slice of `url` as the app serves it (slicedUrl), a few at a time. */
export function fetchSlices(url, size, slice, { fetchImpl = fetch, parallel = 4, onProgress } = {}) {
  return readSlices(slicedUrl(url, size, fetchImpl), slice, { parallel, onProgress });
}

/**
 * web-ifc's read callback over the slices: (offset, size) -> the bytes there,
 * fewer at the end of the file, none past it. A piece inside one slice is a
 * view on it (no copy); one that straddles slices is assembled.
 */
export function reader(slices, slice) {
  const total = slices.reduce((sum, s) => sum + s.byteLength, 0);
  return (offset, size) => {
    const end = Math.min(offset + size, total);
    if (offset >= end) {
      return new Uint8Array(0);
    }
    const first = Math.floor(offset / slice);
    const last = Math.floor((end - 1) / slice);
    if (first === last) {
      const start = offset - first * slice;
      return slices[first].subarray(start, start + (end - offset));
    }
    const out = new Uint8Array(end - offset);
    let written = 0;
    for (let index = first; index <= last; index++) {
      const from = index === first ? offset - first * slice : 0;
      const to = index === last ? end - last * slice : slices[index].byteLength;
      out.set(slices[index].subarray(from, to), written);
      written += to - from;
    }
    return out;
  };
}
