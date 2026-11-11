/**
 * A zip file, written by hand: as much of the format as an Excel workbook
 * needs (xlsx.js), and a few files handed over as one (the mall). And read
 * back (`unzip`): a mall opened in the table is a workbook.
 *
 * No library. The app is offline and its bundle is read at every release, and
 * this is some eighty lines: a header before each file, the same again in a
 * directory at the end, a CRC over each. The files are deflated by the
 * browser's own CompressionStream, and stored as they are where there is none.
 * No zip64 (4 GB, 65 535 files) and no data descriptors: sizes and CRC stand
 * in the header before the data, which is how Excel wants its workbooks.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 of `bytes`, continuing from `crc` (the value this returned for what came before). */
export function crc32(bytes, crc = 0) {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return ~c >>> 0;
}

async function deflate(chunks) {
  if (typeof CompressionStream !== "function") {
    return null;
  }
  try {
    const stream = new Blob(chunks).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    // No raw deflate here: the file goes in as it is.
    return null;
  }
}

/**
 * `files` as one zip: `[{ name, data }]`, in their order. `data` is text
 * (written as UTF-8), bytes, or a list of either - a large file is handed over
 * in pieces so it is never one string. Names are UTF-8 with `/` between
 * folders. Gives the zip's bytes.
 */
export async function zip(files, { date = new Date() } = {}) {
  if (files.length > 0xffff) {
    throw new Error("too many files for a zip");
  }
  const encoder = new TextEncoder();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = (Math.max(0, date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [];
  const directory = [];
  let offset = 0;

  for (const file of files) {
    const chunks = (Array.isArray(file.data) ? file.data : [file.data]).map((piece) => (typeof piece === "string" ? encoder.encode(piece) : piece));
    let crc = 0;
    let size = 0;
    for (const chunk of chunks) {
      crc = crc32(chunk, crc);
      size += chunk.length;
    }
    const packed = await deflate(chunks);
    const deflated = packed !== null && packed.length < size;
    const body = deflated ? [packed] : chunks;
    const stored = deflated ? packed.length : size;
    if (size > 0xffffffff || offset + stored > 0xffffffff) {
      throw new Error("too large for a zip");
    }
    const name = encoder.encode(file.name);
    // What the local header and the directory entry share, from "version needed" to the name's length.
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true);
    // Bit 11: the name is UTF-8.
    common.setUint16(2, 0x0800, true);
    common.setUint16(4, deflated ? 8 : 0, true);
    common.setUint16(6, time, true);
    common.setUint16(8, day, true);
    common.setUint32(10, crc, true);
    common.setUint32(14, stored, true);
    common.setUint32(18, size, true);
    common.setUint16(22, name.length, true);
    common.setUint16(24, 0, true);

    const local = new Uint8Array(30 + name.length);
    new DataView(local.buffer).setUint32(0, 0x04034b50, true);
    local.set(new Uint8Array(common.buffer), 4);
    local.set(name, 30);

    const entry = new Uint8Array(46 + name.length);
    const view = new DataView(entry.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    entry.set(new Uint8Array(common.buffer), 6);
    // The comment's length, the disk, the two attribute fields: all zero. Then where the file starts.
    view.setUint32(42, offset, true);
    entry.set(name, 46);

    parts.push(local, ...body);
    directory.push(entry);
    offset += local.length + stored;
  }

  const directorySize = directory.reduce((sum, entry) => sum + entry.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);

  const out = new Uint8Array(offset + directorySize + 22);
  let at = 0;
  for (const part of [...parts, ...directory, new Uint8Array(end.buffer)]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

async function inflate(bytes) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("this browser cannot read a packed zip (no DecompressionStream)");
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * The files of a zip: a Map, name -> bytes. Read the way a reader does: the
 * directory at the end says where each file is, and how it is packed (stored,
 * or deflated - unpacked by the browser's own DecompressionStream). What Excel,
 * openpyxl and this file write; no zip64 and no encryption. `wanted(name)`
 * says which files to unpack; the rest are not.
 */
export async function unzip(bytes, wanted = () => true) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // The end record, behind a comment of up to 65 535 bytes.
  let end = -1;
  for (let at = data.length - 22; at >= Math.max(0, data.length - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) {
    throw new Error("not a zip file (no directory at its end): is it an .xlsx?");
  }
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (at + 46 > data.length || view.getUint32(at, true) !== 0x02014b50) {
      throw new Error("the zip's directory is broken");
    }
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(data.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extraLength + commentLength;
    if (!wanted(name)) {
      continue;
    }
    if (flags & 1) {
      throw new Error(`${name} in the zip is encrypted`);
    }
    if (view.getUint32(local, true) !== 0x04034b50) {
      throw new Error(`${name}: the zip says it is where it is not`);
    }
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const stored = data.subarray(start, start + packed);
    if (method === 0) {
      files.set(name, stored);
    } else if (method === 8) {
      files.set(name, await inflate(stored));
    } else {
      throw new Error(`${name} in the zip is packed in a way not read here (${method})`);
    }
  }
  return files;
}
